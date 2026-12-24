/**
 * The data files `@igan/vitest-report` writes next to the report page. Each file carries a `schema`
 * name and a `version`; a version only changes when a field is removed or changes meaning, new
 * optional fields can appear in any version.
 *
 * @module
 */

/**
 * The version of every data file this release writes.
 */
export const SCHEMA_VERSION = 1;

/**
 * The outcome of a test, a benchmark or a file.
 */
export type State = "passed" | "failed" | "skipped" | "pending";

/**
 * One test, or one benchmark test (a test that ran `bench()`).
 */
export interface TestEntry {
  /**
   * The test's own name.
   */
  name: string;
  /**
   * The names of the `describe` blocks around it, outermost first.
   */
  suites: string[];
  state: State;
  /**
   * How long it ran, in milliseconds.
   */
  duration?: number;
  /**
   * Errors thrown by the test, as text (message and stack, without colors).
   */
  errors: string[];
}

/**
 * One test file.
 */
export interface FileEntry<Test extends TestEntry = TestEntry> {
  /**
   * The file's path relative to the Vitest root, with forward slashes.
   */
  path: string;
  /**
   * The Vitest project the file ran in, empty without projects.
   */
  project: string;
  state: State;
  /**
   * How long the file's tests and hooks ran, in milliseconds.
   */
  duration?: number;
  /**
   * Errors outside any test: the file failed to load, or a hook threw. A `describe` block's errors
   * start with its name, e.g. `"Parsing › ISO: Error: …"`.
   */
  errors: string[];
  tests: Test[];
}

/**
 * `tests.json`: the results of `vitest run`. In watch mode, of every file the session has run.
 */
export interface TestsReport {
  schema: "vitest-report/tests";
  version: typeof SCHEMA_VERSION;
  /**
   * When the run ended, as an ISO 8601 string.
   */
  date: string;
  summary: { total: number; passed: number; failed: number; skipped: number };
  files: FileEntry[];
  /**
   * Errors Vitest caught outside every test file, in the latest run.
   */
  unhandledErrors: string[];
}

/**
 * One measured function inside a benchmark.
 */
export interface BenchmarkTask {
  /**
   * The name given to `bench()`, e.g. a library name. With the reporter's `floor` option set to
   * this name, the task measures the harness itself (an empty function run like the others): the
   * report then compares the other tasks of its scenario by net time per operation (`1 / hz` minus
   * this task's), and calls a scenario whose tasks are all within noise of it "at the harness
   * floor". Noise is this task's absolute error plus the other task's own, or 2% of this task's
   * time if larger. A floor task slower than the other tasks is an ordinary task. Without the
   * option, no name is special.
   */
  name: string;
  /**
   * Mean operations per second.
   */
  hz: number;
  /**
   * Relative margin of error of `hz`, in percent.
   */
  rme: number;
  /**
   * Mean time per operation, in milliseconds.
   */
  mean: number;
  /**
   * 99th percentile time per operation, in milliseconds.
   */
  p99: number;
  samples: number;
  /**
   * 1 for the fastest task in its benchmark.
   */
  rank: number;
}

/**
 * One `bench.compare()` (or single `bench().run()`) inside a test.
 */
export interface Benchmark {
  /**
   * The scenario name, the test's name and its suites joined with " > ".
   */
  name: string;
  tasks: BenchmarkTask[];
}

/**
 * A test from a benchmark project, with the benchmarks it ran.
 */
export interface BenchmarkTest extends TestEntry {
  benchmarks: Benchmark[];
}

/**
 * `benchmarks.json`: the results of `vitest bench`.
 */
export interface BenchmarksReport {
  schema: "vitest-report/benchmarks";
  version: typeof SCHEMA_VERSION;
  /**
   * When the run ended, as an ISO 8601 string.
   */
  date: string;
  files: FileEntry<BenchmarkTest>[];
  /**
   * Errors Vitest caught outside every benchmark file, in the latest run.
   */
  unhandledErrors: string[];
}

/**
 * `meta.json`: where and when the report was made.
 */
export interface Meta {
  schema: "vitest-report/meta";
  version: typeof SCHEMA_VERSION;
  /**
   * The commit, from CI environment variables or git.
   */
  sha?: string;
  branch?: string;
  /**
   * When the last run ended, as an ISO 8601 string.
   */
  date: string;
  /**
   * When each kind of run last wrote its data file, as ISO 8601 strings.
   */
  runs: { tests?: string; benchmarks?: string; profiles?: string };
  /**
   * `process.version`, e.g. `"v26.13.0"`.
   */
  node: string;
  vitest: string;
  /**
   * The report's top in one sentence, e.g. `"yugajs: first in 192 of 230 benchmarks, 9,151 tests
   * passed, 6.09 kB brotlied"` or `"yugajs: 4 to fix, 3 tests failed, 1 file didn't load"`. The
   * alternative text for `banner.svg`.
   */
  summary?: string;
}

/**
 * `sizes.json`: every byte of a minified bundle, by source file and declaration.
 */
export interface SizesReport {
  schema: "vitest-report/sizes";
  version: typeof SCHEMA_VERSION;
  /**
   * The bundle's file name.
   */
  bundle: string;
  /**
   * Minified bytes, without the source map comment.
   */
  total: number;
  /**
   * Bytes after brotli at maximum quality.
   */
  brotli: number;
  /**
   * Source files, largest first, each with its declarations, largest first, as `[label, bytes]`.
   * All bytes add up to `total`.
   */
  files: [file: string, items: [label: string, bytes: number][]][];
}

/**
 * Where a profiled frame's code comes from: the project's own code (or the subject package),
 * another package in node_modules, the test runner (Vitest, tinybench, this reporter), or Node.js
 * and V8 (`node:` modules, builtins, the garbage collector).
 */
export type FrameGroup = "own" | "dependency" | "runner" | "node";

/**
 * How a profiling pass ran.
 */
export interface ProfileSettings {
  /**
   * The target CPU profiling time per function, in milliseconds; allocations get half of it.
   */
  time: number;
  /**
   * The CPU sampling interval, in microseconds.
   */
  interval: number;
  /**
   * The average bytes between allocation samples.
   */
  heapInterval: number;
  /**
   * Frames that weigh less than this share of a profile fold into their parent.
   */
  threshold: number;
  /**
   * Whether V8 could inline functions. Off by default, so every call shows as its own frame.
   */
  inlining: boolean;
  /**
   * Whether the benchmark's own frames (the bench file and its helpers) were kept. Off by default:
   * they're stripped, and their own time or bytes show as `(benchmark overhead)`.
   */
  harness?: boolean;
}

/**
 * A flame graph of one benchmark function, folded into stacks.
 */
export interface Flame {
  /**
   * How many times the function was called while it was profiled; divide a weight by it for the
   * weight per call.
   */
  calls: number;
  /**
   * Folded stacks, root first, as `[stack, weight]`. `stack` is `;`-separated indexes into
   * {@link ProfilesReport.frames}; `weight` is the frame's own (self) weight in that stack, in
   * microseconds of CPU time or bytes allocated, summed over all calls. Frames below the report's
   * `threshold` are folded into their parent, the frames of the runner above the function are cut.
   */
  stacks: [stack: string, weight: number][];
}

/**
 * The profiles of one `bench()` function.
 */
export interface TaskProfile {
  /**
   * The name given to `bench()`, as in `benchmarks.json`.
   */
  name: string;
  /**
   * Sampled CPU time.
   */
  cpu?: Flame;
  /**
   * Sampled allocations, including objects already collected.
   */
  memory?: Flame;
}

/**
 * The profiles of one benchmark, matched to `benchmarks.json` by file, project and name.
 */
export interface BenchmarkProfile {
  /**
   * The scenario name, as in `benchmarks.json`.
   */
  name: string;
  tasks: TaskProfile[];
}

/**
 * `profiles.json`: per-benchmark CPU and allocation profiles, from a profiling pass
 * (`VITEST_REPORT_PROFILE=1 vitest bench` with the `benchmarkProfiler()` provider).
 */
export interface ProfilesReport {
  schema: "vitest-report/profiles";
  version: typeof SCHEMA_VERSION;
  /**
   * When the profiling run ended, as an ISO 8601 string.
   */
  date: string;
  settings: ProfileSettings;
  /**
   * Every frame of every stack, as `[label, group]`. A label is `file:function`: a path relative to
   * the project for its own code (through source maps when there are any), `package/file:function`
   * for dependencies, `node:module:function` for Node.js and `function (native)` for builtins.
   */
  frames: [label: string, group: FrameGroup][];
  files: {
    /**
     * The file's path relative to the Vitest root, with forward slashes.
     */
    path: string;
    project: string;
    benchmarks: BenchmarkProfile[];
  }[];
}
