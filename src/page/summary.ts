// What a report says at its top, from the data files alone. The page draws it, and the banner draws
// it again as one picture, so the two can't disagree.
import type { PageConfig } from "../options.js";
import type { BenchmarksReport, FileEntry, SizesReport, TestsReport } from "../schema.js";
import { rank } from "./ranking.js";
import { sizeOf } from "./showcase.js";

export const escape = (value: unknown): string =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export const count = (value: number): string => value.toLocaleString("en");

export const plural = (value: number, word: string): string =>
  `${count(value)} ${word}${value === 1 ? "" : "s"}`;

/**
 * The data files a summary is made of.
 */
export interface SummaryData {
  config: PageConfig;
  tests: TestsReport | null;
  benchmarks: BenchmarksReport | null;
  sizes: SizesReport | null;
}

/**
 * Something to fix: a failed test or benchmark, or an error outside them.
 */
export interface Failure {
  title: string;
  /**
   * What happened and where, e.g. `"Test failed, tests/a.test.ts"`.
   */
  where: string;
  text: string;
  from: "tests" | "benchmarks";
}

export interface Summary {
  /**
   * The two numbers of the score, or null when there is nothing to count.
   */
  score: { first: number; of: number; counts: "benchmarks" | "tests" } | null;
  /**
   * The minified and brotlied size in bytes.
   */
  size: number | null;
  tests: { passed: number; failed: number; skipped: number; total: number; unloaded: number };
  benchmarks: {
    total: number;
    compared: number;
    first: number;
    close: number;
    tie: number;
    behind: number;
  };
  failures: Failure[];
  /**
   * What failed, counted by kind, e.g. `["3 tests failed", "1 file didn't load"]`.
   */
  broken: string[];
  /**
   * The whole top in one sentence, e.g. for the banner's alternative text.
   */
  sentence: string;
}

/**
 * A file's display name: the project in brackets when the run had several.
 */
export const fileLabel = (file: FileEntry, projects: boolean): string =>
  projects && file.project ? `[${file.project}] ${file.path}` : file.path;

export const fullName = (test: { suites: string[]; name: string }): string =>
  [...test.suites, test.name].join(" › ");

/**
 * Whether a run had several projects, so files are labeled with theirs.
 */
export const hasProjects = (files: FileEntry[]): boolean =>
  new Set(files.map((file) => file.project)).size > 1;

const failuresOf = (
  report: TestsReport | BenchmarksReport | null,
  kind: "test" | "benchmark"
): { failures: Failure[]; broken: string[] } => {
  const failures: Failure[] = [];
  if (!report) return { failures, broken: [] };
  const from = `${kind}s` as const;
  const projects = hasProjects(report.files);
  let failed = 0;
  let unloaded = 0;
  let outside = report.unhandledErrors.length;
  for (const file of report.files) {
    const label = fileLabel(file, projects);
    for (const test of file.tests as TestsReport["files"][number]["tests"]) {
      if (test.state !== "failed") continue;
      failed += 1;
      failures.push({
        title: fullName(test),
        where: `${kind === "test" ? "Test" : "Benchmark"} failed, ${label}`,
        text: test.errors.join("\n\n") || "Failed without an error message.",
        from,
      });
    }
    // NOTE: A file that fails to load (e.g. a syntax error) has no tests, only errors. Errors in a
    // file with tests come from a hook such as `afterAll`, and fail the run even if every test passes.
    const loaded = file.tests.length > 0;
    if (loaded) outside += file.errors.length;
    else if (file.errors.length) unloaded += 1;
    for (const text of file.errors)
      failures.push({
        title: label,
        where: loaded ? `Error outside any ${kind}` : "File didn't load",
        text,
        from,
      });
  }
  for (const text of report.unhandledErrors)
    failures.push({ title: "Unhandled error", where: `Outside every ${kind}`, text, from });
  return {
    failures,
    broken: [
      ...(failed ? [`${plural(failed, kind)} failed`] : []),
      ...(unloaded
        ? [`${plural(unloaded, kind === "test" ? "file" : "benchmark file")} didn't load`]
        : []),
      ...(outside ? [`${plural(outside, "error")} outside ${kind}s`] : []),
    ],
  };
};

export const summarize = (data: SummaryData): Summary => {
  const { config, tests, benchmarks, sizes } = data;
  const all = tests?.files.flatMap((file) => file.tests) ?? [];
  const inState = (state: string) => all.filter((test) => test.state === state).length;
  const counts = {
    passed: inState("passed"),
    failed: inState("failed"),
    skipped: inState("skipped") + inState("pending"),
    total: all.length,
    unloaded: tests?.files.filter((file) => file.errors.length && !file.tests.length).length ?? 0,
  };

  const races = { total: 0, compared: 0, first: 0, close: 0, tie: 0, behind: 0 };
  for (const file of benchmarks?.files ?? [])
    for (const test of file.tests)
      for (const benchmark of test.benchmarks) {
        races.total += 1;
        const { best, first } = rank(benchmark.tasks, config.subject, config.floor);
        if (!best) continue;
        races.compared += 1;
        if (first) races.first += 1;
        if (best.outcome !== "ahead") races[best.outcome] += 1;
        if (first && best.outcome === "tie") races.close += 1;
      }

  const [inTests, inBenchmarks] = [
    failuresOf(tests, "test"),
    failuresOf(benchmarks, "benchmark"),
  ] as const;
  const failures = [...inTests.failures, ...inBenchmarks.failures];
  const broken = [...inTests.broken, ...inBenchmarks.broken];
  const size = sizes ? sizes.brotli : null;

  const facts = [
    ...(races.compared
      ? [
          `first in ${count(races.first)} of ${plural(races.compared, "benchmark")}`,
          ...(races.close ? [`${count(races.close)} too close to call`] : []),
        ]
      : []),
    ...(races.total && !races.compared ? [plural(races.total, "benchmark")] : []),
    ...(counts.total ? [`${plural(counts.passed, "test")} passed`] : []),
    ...(size === null ? [] : [`${sizeOf(size).text} brotlied`]),
  ];
  return {
    score: races.compared
      ? { first: races.first, of: races.compared, counts: "benchmarks" }
      : counts.total
        ? { first: counts.passed, of: counts.total, counts: "tests" }
        : null,
    size,
    tests: counts,
    benchmarks: races,
    failures,
    broken,
    sentence: failures.length
      ? `${config.title}: ${count(failures.length)} to fix, ${broken.join(", ")}`
      : `${config.title}: ${facts.join(", ") || "no results"}`,
  };
};
