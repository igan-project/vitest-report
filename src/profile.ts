import { fileURLToPath } from "node:url";

/**
 * Options for {@link benchmarkProfiler}. Each can also be set through its environment variable.
 */
export interface ProfilerOptions {
  /**
   * Profile this run. Without it, the run profiles when `VITEST_REPORT_PROFILE` is set (and isn't
   * `0` or `false`).
   */
  enabled?: boolean;
  /**
   * The CPU profiling time per `bench()` function in milliseconds, allocations get half of it
   * (`VITEST_REPORT_PROFILE_TIME`).
   *
   * @default 100
   */
  time?: number;
  /**
   * Frames that weigh less than this share of a profile fold into their parent
   * (`VITEST_REPORT_PROFILE_THRESHOLD`).
   *
   * @default 0.005
   */
  threshold?: number;
  /**
   * Let V8 inline functions while profiling (`VITEST_REPORT_PROFILE_INLINING=1`). Inlined calls
   * don't show in profiles, so by default inlining is off and every call is a frame.
   *
   * @default false
   */
  inlining?: boolean;
  /**
   * Keep the benchmark's own frames (`VITEST_REPORT_PROFILE_HARNESS=1`): the bench file and the
   * files in its folder and below. By default they're stripped so graphs start at the measured
   * library, with their own time as `(benchmark overhead)`. Keep them when bench files sit next to
   * the library's source.
   *
   * @default false
   */
  harness?: boolean;
}

const PROFILER = new URL("./profiler.js", import.meta.url);

/**
 * Whether `VITEST_REPORT_PROFILE` turns profiling on: set, and not `0` or `false`.
 */
export const profilingEnv = (env: NodeJS.ProcessEnv = process.env): boolean => {
  const flag = env["VITEST_REPORT_PROFILE"];
  return !!flag && !/^(?:0|false|no)$/i.test(flag);
};

/**
 * The `benchmark.provider` that profiles benchmarks instead of measuring them, when profiling is on
 * (`VITEST_REPORT_PROFILE=1`, or `enabled`); otherwise `undefined`, so Vitest measures with its
 * built-in provider. The reporter writes the profiles to `profiles.json` and keeps the measured
 * `benchmarks.json`. Node.js only.
 *
 * @example
 *   ```ts
 *   import { defineConfig } from "vitest/config";
 *   import { benchmarkProfiler, vitestReport } from "@igan/vitest-report";
 *
 *   export default defineConfig({
 *     test: {
 *       reporters: ["default", vitestReport()],
 *       benchmark: { provider: benchmarkProfiler() },
 *     },
 *   });
 *   ```;
 */
export const benchmarkProfiler = (options: ProfilerOptions = {}): string | undefined => {
  const enabled = options.enabled ?? profilingEnv();
  if (!enabled) return undefined;
  // NOTE: The provider is a module path that runs in Vitest's workers, the environment is how the
  // options reach it, and how the reporter knows the run profiles even when it ran no benchmark.
  process.env["VITEST_REPORT_PROFILE"] = "1";
  if (options.time !== undefined) process.env["VITEST_REPORT_PROFILE_TIME"] = String(options.time);
  if (options.threshold !== undefined)
    process.env["VITEST_REPORT_PROFILE_THRESHOLD"] = String(options.threshold);
  if (options.inlining !== undefined)
    process.env["VITEST_REPORT_PROFILE_INLINING"] = options.inlining ? "1" : "0";
  if (options.harness !== undefined)
    process.env["VITEST_REPORT_PROFILE_HARNESS"] = options.harness ? "1" : "0";
  return fileURLToPath(PROFILER);
};
