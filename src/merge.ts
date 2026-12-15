import { frameTable } from "./fold.js";
import { mergeFiles } from "./map.js";
import {
  SCHEMA_VERSION,
  type BenchmarkProfile,
  type BenchmarkTest,
  type BenchmarksReport,
  type FileEntry,
  type Flame,
  type Meta,
  type ProfilesReport,
  type TestsReport,
} from "./schema.js";

const later = (a: string, b: string): string => (Date.parse(b) > Date.parse(a) ? b : a);

const latest = (dates: ReadonlyArray<string>): string => dates.reduce(later);

/**
 * Merges tests reports or benchmarks reports, in input order: a file of the same project and path
 * in a later report replaces the earlier one, files are sorted as the reporter sorts them, the
 * unhandled errors are united (duplicates dropped, order kept) and `date` is the latest.
 */
export const mergeRunReports = <Report extends TestsReport | BenchmarksReport>(
  reports: readonly [Report, ...Report[]]
): Report => {
  type Entry = FileEntry<BenchmarkTest>;
  const files = reports.reduce<Entry[]>(
    (merged, report) => mergeFiles(merged, report.files as Entry[]),
    []
  );
  const merged = {
    ...reports[reports.length - 1],
    date: latest(reports.map((report) => report.date)),
    files,
    unhandledErrors: [...new Set(reports.flatMap((report) => report.unhandledErrors))],
  } as Report;
  if (merged.schema === "vitest-report/tests") {
    const tests = merged.files.flatMap((file) => file.tests);
    const count = (...wanted: string[]) =>
      tests.filter((test) => wanted.includes(test.state)).length;
    merged.summary = {
      total: tests.length,
      passed: count("passed"),
      failed: count("failed"),
      skipped: count("skipped", "pending"),
    };
  }
  return merged;
};

/**
 * Merges profiles reports. Each has its own frame table, so every stack is renumbered into one new
 * table, built in the order a single run would build it. Files merge like {@link mergeRunReports};
 * `settings` come from the last report, `date` is the latest.
 */
export const mergeProfiles = (
  reports: readonly [ProfilesReport, ...ProfilesReport[]]
): ProfilesReport => {
  const { frames, intern } = frameTable();
  // NOTE: Files carry their own report's frame table while they are merged.
  const files = reports.reduce<
    {
      path: string;
      project: string;
      benchmarks: BenchmarkProfile[];
      table: ProfilesReport["frames"];
    }[]
  >(
    (merged, report) =>
      mergeFiles(
        merged,
        report.files.map((file) => ({ ...file, table: report.frames }))
      ),
    []
  );
  const flame = (source: Flame, table: ProfilesReport["frames"], where: string): Flame => {
    // NOTE: Only the frames the flame uses are interned, in the order they were in the old table.
    const used = [
      ...new Set(source.stacks.flatMap(([stack]) => stack.split(";").map((at) => Number(at)))),
    ].toSorted((a, b) => a - b);
    const renumbered = new Map<number, number>();
    for (const at of used) {
      const frame = table[at];
      if (!frame) throw new Error(`${where}: a stack uses frame ${at}, the frame table has none.`);
      renumbered.set(at, intern(frame));
    }
    return {
      calls: source.calls,
      stacks: source.stacks.map(([stack, weight]) => [
        stack
          .split(";")
          .map((at) => renumbered.get(Number(at)))
          .join(";"),
        weight,
      ]),
    };
  };
  return {
    schema: "vitest-report/profiles",
    version: SCHEMA_VERSION,
    date: latest(reports.map((report) => report.date)),
    settings: reports[reports.length - 1]!.settings,
    frames,
    files: files.map((file) => ({
      path: file.path,
      project: file.project,
      benchmarks: file.benchmarks.map((benchmark) => ({
        name: benchmark.name,
        tasks: benchmark.tasks.map(({ name, cpu, memory }) => {
          const where = `${file.project}:${file.path} > ${benchmark.name} > ${name}`;
          return {
            name,
            ...(cpu ? { cpu: flame(cpu, file.table, where) } : {}),
            ...(memory ? { memory: flame(memory, file.table, where) } : {}),
          };
        }),
      })),
    })),
  };
};

/**
 * Merges `meta.json` files: the first one's commit, branch, Node and Vitest, and the latest time of
 * every kind of run (and of `date`) any of them has.
 */
export const mergeMeta = (metas: readonly [Meta, ...Meta[]]): Meta => {
  const runs: Meta["runs"] = {};
  for (const meta of metas)
    for (const kind of ["tests", "benchmarks", "profiles"] as const) {
      const time = meta.runs?.[kind];
      if (time) runs[kind] = runs[kind] ? later(runs[kind], time) : time;
    }
  return { ...metas[0], date: latest(metas.map((meta) => meta.date)), runs };
};
