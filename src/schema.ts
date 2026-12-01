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
   * The name given to `bench()`, e.g. a library name.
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
  runs: { tests?: string; benchmarks?: string };
  /**
   * `process.version`, e.g. `"v26.13.0"`.
   */
  node: string;
  vitest: string;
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
