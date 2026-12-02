import { relative, sep } from "node:path";
import type { TestBenchmark } from "vitest";
import { frameTable, internFlame } from "./fold.js";
import type { BenchmarkMeta, TestProfiles } from "./profile-meta.js";
import {
  SCHEMA_VERSION,
  type Benchmark,
  type BenchmarkTest,
  type BenchmarksReport,
  type FileEntry,
  type ProfilesReport,
  type State,
  type TestEntry,
  type TestsReport,
} from "./schema.js";

// NOTE: The shapes below are the parts of Vitest's reported tasks (`TestModule`, `TestCase`) the
// mappers read, so tests can pass plain objects. Vitest's own classes satisfy them.

/**
 * An error as Vitest serializes it.
 */
export interface ErrorLike {
  message?: string;
  name?: string;
  stack?: string;
  diff?: string;
}

interface ParentLike {
  readonly type: string;
  readonly name?: string;
  readonly parent?: ParentLike;
}

/**
 * The parts of a Vitest `TestCase` the mappers read.
 */
export interface CaseLike {
  readonly name: string;
  readonly parent: ParentLike;
  result(): { readonly state: string; readonly errors?: ReadonlyArray<ErrorLike> | undefined };
  diagnostic(): { readonly duration: number } | undefined;
  benchmarks(): ReadonlyArray<TestBenchmark>;
  /**
   * The test's custom meta, where the profiler leaves its profiles.
   */
  meta?(): object;
}

/**
 * The parts of a Vitest `TestSuite` the mappers read.
 */
interface SuiteLike {
  readonly name: string;
  readonly parent: ParentLike;
  errors(): ReadonlyArray<ErrorLike>;
}

/**
 * The parts of a Vitest `TestModule` the mappers read.
 */
export interface ModuleLike {
  readonly moduleId: string;
  readonly project: {
    readonly name: string;
    readonly config: { readonly benchmark: { readonly enabled: boolean } };
  };
  state(): string;
  errors(): ReadonlyArray<ErrorLike>;
  diagnostic(): { readonly duration: number };
  readonly children: { allTests(): Iterable<CaseLike>; allSuites(): Iterable<SuiteLike> };
}

// oxlint-disable-next-line no-control-regex
const ANSI = /\u001B\[[0-9;]*m/g;

/**
 * An error as plain text: its stack (or name and message) and its diff, without colors, without
 * frames from node_modules and Node's internals, and with paths relative to `root`.
 */
export const errorText = (error: ErrorLike, root?: string): string => {
  const head = error.stack?.includes(error.message ?? "")
    ? error.stack
    : [
        `${error.name ?? "Error"}: ${error.message ?? ""}`,
        error.stack?.split("\n").slice(1).join("\n"),
      ]
        .filter(Boolean)
        .join("\n");
  const text = [head, error.diff]
    .filter(Boolean)
    .join("\n\n")
    .replace(ANSI, "")
    .split("\n")
    .filter(
      (line) => !/^\s+at .*(?:node_modules[\\/]|node:internal|\(node:|\(<anonymous>\))/.test(line)
    )
    .join("\n");
  return root ? text.replaceAll(`file://${root}/`, "").replaceAll(`${root}/`, "") : text;
};

const state = (value: string): State =>
  value === "passed" || value === "failed" || value === "skipped" ? value : "pending";

/**
 * Whether a module ran in a benchmark project (`vitest bench`, or `benchmark.enabled`).
 */
export const isBenchmarkModule = (module: ModuleLike): boolean =>
  module.project.config.benchmark.enabled;

const suitesOf = (task: { readonly parent: ParentLike }): string[] => {
  const suites: string[] = [];
  for (
    let parent: ParentLike | undefined = task.parent;
    parent?.type === "suite";
    parent = parent.parent
  )
    suites.unshift(parent.name ?? "");
  return suites;
};

const testEntry = (test: CaseLike, root: string): TestEntry => {
  const result = test.result();
  const duration = test.diagnostic()?.duration;
  return {
    name: test.name,
    suites: suitesOf(test),
    state: state(result.state),
    ...(duration === undefined ? {} : { duration }),
    errors: (result.errors ?? []).map((error) => errorText(error, root)),
  };
};

const fileEntry = <Test extends TestEntry>(
  module: ModuleLike,
  root: string,
  test: (test: CaseLike, root: string) => Test
): FileEntry<Test> => ({
  path: relative(root, module.moduleId).split(sep).join("/"),
  project: module.project.name,
  state: state(module.state()),
  duration: module.diagnostic().duration,
  // NOTE: Errors outside any test: the file's own (it failed to load, a top-level hook threw) and
  // its describe blocks' (one of their hooks threw), which name the block.
  errors: [
    ...module.errors().map((error) => errorText(error, root)),
    ...[...module.children.allSuites()].flatMap((suite) =>
      suite
        .errors()
        .map(
          (error) => `${[...suitesOf(suite), suite.name].join(" › ")}: ${errorText(error, root)}`
        )
    ),
  ],
  tests: [...module.children.allTests()].map((entry) => test(entry, root)),
});

const byPath = (a: FileEntry, b: FileEntry): number =>
  a.path.localeCompare(b.path) || a.project.localeCompare(b.project);
const fileKey = (file: FileEntry): string => `${file.project}\0${file.path}`;

/**
 * A run's files merged into the files of earlier runs: in watch mode a rerun only has the files it
 * reran, so the earlier entries of every other file are kept. Files are matched by path and
 * project; the caller leaves out earlier files that no longer exist.
 */
const mergeFiles = <Entry extends FileEntry>(
  earlier: ReadonlyArray<Entry>,
  run: Entry[]
): Entry[] => {
  const ran = new Set(run.map(fileKey));
  return [...earlier.filter((file) => !ran.has(fileKey(file))), ...run].toSorted(byPath);
};

/**
 * Maps Vitest's benchmark results to the report's {@link Benchmark}.
 */
export const benchmarkEntry = (benchmark: TestBenchmark): Benchmark => ({
  name: benchmark.name,
  tasks: benchmark.tasks.map((task) => ({
    name: task.name,
    hz: task.throughput.mean,
    rme: task.throughput.rme,
    mean: task.latency.mean,
    p99: task.latency.p99,
    samples: task.latency.samplesCount,
    rank: task.rank,
  })),
});

/**
 * Maps the test modules of a run (benchmark modules excluded) to `tests.json`. `earlier` are the
 * files of earlier runs in the same process (watch mode); the ones this run didn't rerun are kept.
 */
export const toTestsReport = (
  modules: ReadonlyArray<ModuleLike>,
  root: string,
  unhandledErrors: ReadonlyArray<ErrorLike> = [],
  date: Date = new Date(),
  earlier: ReadonlyArray<FileEntry> = []
): TestsReport => {
  const files = mergeFiles(
    earlier,
    modules
      .filter((module) => !isBenchmarkModule(module))
      .map((module) => fileEntry(module, root, testEntry))
  );
  const tests = files.flatMap((file) => file.tests);
  const count = (wanted: State) => tests.filter((test) => test.state === wanted).length;
  return {
    schema: "vitest-report/tests",
    version: SCHEMA_VERSION,
    date: date.toISOString(),
    summary: {
      total: tests.length,
      passed: count("passed"),
      failed: count("failed"),
      skipped: count("skipped") + count("pending"),
    },
    files,
    unhandledErrors: unhandledErrors.map((error) => errorText(error, root)),
  };
};

/**
 * Maps the benchmark modules of a run to `benchmarks.json`, merged into `earlier` like
 * {@link toTestsReport}.
 */
export const toBenchmarksReport = (
  modules: ReadonlyArray<ModuleLike>,
  root: string,
  unhandledErrors: ReadonlyArray<ErrorLike> = [],
  date: Date = new Date(),
  earlier: ReadonlyArray<FileEntry<BenchmarkTest>> = []
): BenchmarksReport => ({
  schema: "vitest-report/benchmarks",
  version: SCHEMA_VERSION,
  date: date.toISOString(),
  files: mergeFiles(
    earlier,
    modules.filter(isBenchmarkModule).map((module) =>
      fileEntry(module, root, (test, base): BenchmarkTest => ({
        ...testEntry(test, base),
        benchmarks: test.benchmarks().map(benchmarkEntry),
      }))
    )
  ),
  unhandledErrors: unhandledErrors.map((error) => errorText(error, root)),
});

/**
 * The profiles the profiler left on a test, if it ran the test.
 */
const profilesOf = (test: CaseLike): TestProfiles | undefined =>
  (test.meta?.() as { vitestReport?: TestProfiles } | undefined)?.vitestReport;

/**
 * Whether a benchmark module ran in a profiling pass: its results are profiles, not timings.
 */
export const isProfiledModule = (module: ModuleLike): boolean =>
  isBenchmarkModule(module) && [...module.children.allTests()].some((test) => !!profilesOf(test));

/**
 * A file's profiles, each benchmark with its own frame tables, as the reporter keeps them between
 * runs in watch mode.
 */
export interface ProfiledFile {
  path: string;
  project: string;
  settings: TestProfiles["settings"];
  benchmarks: BenchmarkMeta[];
}

/**
 * The profiled files of a run, merged into `earlier` like {@link toTestsReport}.
 */
export const profiledFiles = (
  modules: ReadonlyArray<ModuleLike>,
  root: string,
  earlier: ReadonlyArray<ProfiledFile> = []
): ProfiledFile[] => {
  const run = modules.filter(isProfiledModule).flatMap((module): ProfiledFile[] => {
    const tests = [...module.children.allTests()].map(profilesOf).filter((entry) => !!entry);
    if (!tests[0]) return [];
    return [
      {
        path: relative(root, module.moduleId).split(sep).join("/"),
        project: module.project.name,
        settings: tests[0].settings,
        benchmarks: tests.flatMap((entry) => entry.benchmarks),
      },
    ];
  });
  const ran = new Set(run.map((file) => `${file.project}\0${file.path}`));
  return [...earlier.filter((file) => !ran.has(`${file.project}\0${file.path}`)), ...run].toSorted(
    (a, b) => a.path.localeCompare(b.path) || a.project.localeCompare(b.project)
  );
};

/**
 * Builds `profiles.json` from profiled files: one frame table for every flame graph.
 */
export const toProfilesReport = (
  files: ReadonlyArray<ProfiledFile>,
  date: Date = new Date()
): ProfilesReport => {
  const { frames, intern } = frameTable();
  return {
    schema: "vitest-report/profiles",
    version: SCHEMA_VERSION,
    date: date.toISOString(),
    settings: files.at(-1)?.settings ?? {
      time: 0,
      interval: 0,
      heapInterval: 0,
      threshold: 0,
      inlining: false,
    },
    frames,
    files: files.map((file) => ({
      path: file.path,
      project: file.project,
      benchmarks: file.benchmarks.map((benchmark) => ({
        name: benchmark.name,
        tasks: benchmark.tasks.map(({ name, cpu, memory }) => ({
          name,
          ...(cpu ? { cpu: internFlame(cpu, cpu.calls, intern) } : {}),
          ...(memory ? { memory: internFlame(memory, memory.calls, intern) } : {}),
        })),
      })),
    })),
  };
};
