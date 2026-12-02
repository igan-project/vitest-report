import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Reporter, SerializedError, TestModule, Vitest } from "vitest/node";
import {
  isBenchmarkModule,
  isProfiledModule,
  profiledFiles,
  toBenchmarksReport,
  toProfilesReport,
  toTestsReport,
  type ProfiledFile,
} from "./map.js";
import { collectMeta } from "./meta.js";
import { profilingEnv } from "./profile.js";
import { resolveOptions, type VitestReportOptions } from "./options.js";
import type { BenchmarkTest, FileEntry, Meta } from "./schema.js";
import { writeSite } from "./site.js";

const readJson = async <T>(path: string): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
};

/**
 * The reporter {@link vitestReport} returns.
 */
export class VitestReportReporter implements Reporter {
  readonly options: VitestReportOptions;
  private vitest?: Vitest;
  /**
   * The files of every run so far in this process. In watch mode a rerun only reports the files it
   * reran, so the others come from here.
   */
  private known: {
    tests: FileEntry[];
    benchmarks: FileEntry<BenchmarkTest>[];
    profiles: ProfiledFile[];
  } = {
    tests: [],
    benchmarks: [],
    profiles: [],
  };

  constructor(options: VitestReportOptions = {}) {
    this.options = options;
  }

  onInit(vitest: Vitest): void {
    this.vitest = vitest;
  }

  async onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>
  ): Promise<void> {
    try {
      await this.write(testModules, unhandledErrors);
    } catch (error) {
      // NOTE: A report that can't be written mustn't crash the run (or a watch session).
      const message = `vitest-report: couldn't write the report: ${
        error instanceof Error ? error.message : String(error)
      }`;
      if (this.vitest) this.vitest.logger.error(message);
      else console.error(message);
    }
  }

  private async write(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>
  ): Promise<void> {
    const root = this.vitest?.config.root ?? process.cwd();
    const resolved = resolveOptions(this.options, root);
    const date = new Date();
    const exists = (file: { path: string }) => existsSync(resolve(root, file.path));

    // NOTE: A run can hold both kinds: `vitest run` also runs benchmark projects when
    // `benchmark.enabled` is set. Each kind only writes its file when the run had modules of it,
    // so a test run and a bench run into the same folder build one page. The data files go first,
    // so nothing that goes wrong with the page's own files can lose them.
    // NOTE: A profiling pass (the `benchmarkProfiler()` provider) doesn't measure: it only writes
    // `profiles.json` and the measured `benchmarks.json` stays as it is, even for its benchmark files
    // that failed to load.
    const kinds: ("tests" | "benchmarks" | "profiles")[] = [];
    const profiling = profilingEnv() || testModules.some(isProfiledModule);
    const measured = profiling
      ? testModules.filter((module) => !isBenchmarkModule(module))
      : testModules;
    await mkdir(resolved.outDir, { recursive: true });
    if (testModules.some((module) => !isBenchmarkModule(module))) {
      kinds.push("tests");
      const earlier = this.known.tests.filter(exists);
      const report = toTestsReport(testModules, root, unhandledErrors, date, earlier);
      this.known.tests = report.files;
      await writeFile(join(resolved.outDir, "tests.json"), JSON.stringify(report));
    }
    if (measured.some(isBenchmarkModule)) {
      kinds.push("benchmarks");
      const earlier = this.known.benchmarks.filter(exists);
      const report = toBenchmarksReport(measured, root, unhandledErrors, date, earlier);
      this.known.benchmarks = report.files;
      await writeFile(join(resolved.outDir, "benchmarks.json"), JSON.stringify(report));
    }
    if (testModules.some(isProfiledModule)) {
      kinds.push("profiles");
      const earlier = this.known.profiles.filter(exists);
      this.known.profiles = profiledFiles(testModules, root, earlier);
      await writeFile(
        join(resolved.outDir, "profiles.json"),
        JSON.stringify(toProfilesReport(this.known.profiles, date))
      );
    }

    const metaPath = join(resolved.outDir, "meta.json");
    const meta = collectMeta({
      root,
      vitest: this.vitest?.version ?? "unknown",
      kinds,
      previous: await readJson<Meta>(metaPath),
      date,
    });
    await writeFile(metaPath, JSON.stringify(meta));

    await writeSite(resolved, (message) => {
      if (this.vitest) this.vitest.logger.warn(message);
      else console.warn(message);
    });

    const page = join(resolved.outDir, "index.html");
    const shown = relative(process.cwd(), page);
    this.vitest?.logger.log(`  Report written to ${shown.startsWith("..") ? page : shown}`);
  }
}

/**
 * A Vitest reporter that writes a static report page with tests, benchmarks and bundle size.
 *
 * @example
 *   ```ts
 *   import { defineConfig } from "vitest/config";
 *   import { vitestReport } from "@igan/vitest-report";
 *
 *   export default defineConfig({
 *     test: {
 *       reporters: ["default", vitestReport({ outDir: "site", subject: "yugajs" })],
 *     },
 *   });
 *   ```;
 */
export const vitestReport = (options: VitestReportOptions = {}): VitestReportReporter =>
  new VitestReportReporter(options);
