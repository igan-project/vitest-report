/**
 * A Vitest benchmark provider (`benchmark.provider`) that profiles every `bench()` function instead
 * of measuring it: a CPU profile and an allocation profile of a fixed number of calls each, folded
 * into small flame graphs and handed to the reporter through the test's `meta`. Use it through
 * `benchmarkProfiler()`, in a run of its own: profiling skews timings, so this pass doesn't
 * measure, and the reporter keeps the measured `benchmarks.json`.
 *
 * Node.js only. In a browser it measures like Vitest's built-in provider and profiles nothing.
 *
 * @module
 */
import type * as InspectorModule from "node:inspector/promises";
import { fileURLToPath } from "node:url";
import type * as V8Module from "node:v8";
import { Bench } from "tinybench";
import type { BenchmarkGroup, BenchmarkProvider, BenchResult } from "vitest";
import { cpuSamples, foldSamples, heapSamples, type CpuProfile, type HeapProfile } from "./fold.js";
import type { BenchmarkMeta, TestProfiles } from "./profile-meta.js";
import type { ProfileSettings } from "./schema.js";
import { createSymbolizer, harnessOf } from "./symbols.js";

type Inspector = typeof InspectorModule;
type V8 = typeof V8Module;

const env = (globalThis as { process?: NodeJS.Process }).process?.env ?? {};
const number = (value: string | undefined, fallback: number): number =>
  value && Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;

/**
 * The settings, from the environment `benchmarkProfiler()` sets up.
 */
export const settings: ProfileSettings = {
  time: number(env["VITEST_REPORT_PROFILE_TIME"], 100),
  interval: 100,
  heapInterval: 4096,
  threshold: number(env["VITEST_REPORT_PROFILE_THRESHOLD"], 0.005),
  inlining: /^(?:1|true|yes)$/i.test(env["VITEST_REPORT_PROFILE_INLINING"] ?? ""),
  harness: /^(?:1|true|yes)$/i.test(env["VITEST_REPORT_PROFILE_HARNESS"] ?? ""),
};

const builtin = <T>(name: string): T | undefined => {
  try {
    return (
      globalThis as { process?: { getBuiltinModule?: (name: string) => unknown } }
    ).process?.getBuiltinModule?.(name) as T | undefined;
  } catch {
    return undefined;
  }
};

const inspector = builtin<Inspector>("node:inspector/promises");

// NOTE: V8 doesn't show inlined functions in profiles, and small functions (a getter, a helper) are
// almost always inlined, so the whole benchmark would show as one frame. Turning inlining off for
// the profiling pass keeps every call a frame of its own, at the cost of the call overhead.
if (inspector && !settings.inlining)
  builtin<V8>("node:v8")?.setFlagsFromString("--no-turbo-inlining --no-maglev-inlining");

const self = (() => {
  try {
    return fileURLToPath(import.meta.url);
  } catch {
    return "";
  }
})();

// NOTE: Calls are awaited one after another on purpose, profiling never runs anything in parallel.
/* oxlint-disable no-await-in-loop */

type Fn = () => unknown;
type Hook = ((this: unknown, mode?: "run" | "warmup") => unknown) | undefined;

/**
 * Calls `fn` `calls` times, awaiting it only when it returns a promise.
 */
async function vitestReportProfiledCalls(
  fn: Fn,
  calls: number,
  beforeEach: Hook,
  afterEach: Hook,
  context: unknown
): Promise<void> {
  for (let index = 0; index < calls; index++) {
    if (beforeEach) await beforeEach.call(context, "run");
    const result = fn() as { then?: unknown } | undefined;
    if (result && typeof result.then === "function") await result;
    if (afterEach) await afterEach.call(context, "run");
  }
}

const now = () => performance.now();

/**
 * Vitest's state in this worker: the project root and the modules it ran.
 */
const workerState = () =>
  (
    globalThis as {
      __vitest_worker__?: {
        config?: { root?: string };
        evaluatedModules?: {
          fileToModulesMap?: Map<
            string,
            Iterable<{ meta?: { code?: string; sourceMap?: string | object | null } }>
          >;
        };
      };
    }
  )
    // oxlint-disable-next-line no-underscore-dangle
    .__vitest_worker__;

const rootOf = (): string => workerState()?.config?.root ?? process.cwd();

/**
 * The source map of a module Vitest transformed, as JSON or a `data:` URL: Vitest runs the code
 * without its source map comment, so V8 doesn't know it, but its module graph keeps it (in `meta`
 * since Vitest 5.1, inline in the code before).
 */
const sourceMapOf = (path: string): string | undefined => {
  for (const module of workerState()?.evaluatedModules?.fileToModulesMap?.get(path) ?? []) {
    const { sourceMap, code } = module.meta ?? {};
    if (typeof sourceMap === "string") return sourceMap;
    if (sourceMap && typeof sourceMap === "object") return JSON.stringify(sourceMap);
    const url = [...(code?.matchAll(/\/\/# sourceMappingURL=(data:\S+)/g) ?? [])].at(-1)?.[1];
    if (url) return url;
  }
  return undefined;
};

/**
 * Measures like Vitest's built-in provider, for runs that can't profile.
 */
const measure = async ({ test, options, registrations }: BenchmarkGroup, quick: boolean) => {
  const bench = new Bench({
    signal: test.context.signal,
    name: test.fullTestName,
    ...options,
    // NOTE: The profiling pass doesn't publish timings, only enough runs to report a result.
    ...(quick ? { time: 0, iterations: 2, warmup: false } : {}),
    now,
  });
  for (const { name, fn, fnOpts } of registrations) bench.add(name, fn, fnOpts);
  await bench.run();
  const errors = bench.tasks
    .filter((task) => task.result.state === "errored")
    .map((task) => (task.result as { error: unknown }).error);
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, "Some benchmarks failed");
  return bench.tasks.map((task) => {
    if (task.result.state !== "completed")
      throw new Error(`task "${task.name}" did not complete: received "${task.result.state}"`);
    return Object.assign({}, task.result, { name: task.name }) as unknown as BenchResult;
  });
};

const provider: BenchmarkProvider = {
  async run(group) {
    if (!inspector) return measure(group, false);
    const { test, options, registrations } = group;
    // NOTE: Marks the test as profiled before anything can throw, so the reporter never takes a
    // failed profiling run for a measured one.
    const meta = test.meta as { vitestReport?: TestProfiles };
    meta.vitestReport ??= { settings, benchmarks: [] };
    const results = await measure(group, true);
    const session = new inspector.Session();
    const tasks: BenchmarkMeta["tasks"] = [];
    const raw: {
      name: string;
      cpuCalls: number;
      heapCalls: number;
      cpu: CpuProfile;
      heap: HeapProfile;
    }[] = [];
    try {
      session.connect();
      await session.post("Profiler.enable");
      await session.post("Profiler.setSamplingInterval", { interval: settings.interval });
      await session.post("HeapProfiler.enable");
      for (const { name, fn, fnOpts } of registrations) {
        const context = { name };
        const hooks = fnOpts as
          | { beforeAll?: Hook; afterAll?: Hook; beforeEach?: Hook; afterEach?: Hook }
          | undefined;
        try {
          await hooks?.beforeAll?.call(context, "run");
          const loop = (calls: number) =>
            vitestReportProfiledCalls(fn, calls, hooks?.beforeEach, hooks?.afterEach, context);
          // NOTE: Warms up and finds how many calls fill the profiling time.
          let calls = 1;
          let done = 0;
          let spent = 0;
          while (spent < Math.min(settings.time / 4, 50) && calls < 2 ** 30) {
            const start = now();
            await loop(calls);
            spent += now() - start;
            done += calls;
            calls *= 2;
          }
          const rate = done / Math.max(spent, 0.001);
          const cpuCalls = Math.max(1, Math.round(rate * settings.time));
          const heapCalls = Math.max(1, Math.round((rate * settings.time) / 2));

          await session.post("Profiler.start");
          let cpu: CpuProfile;
          try {
            await loop(cpuCalls);
          } finally {
            cpu = (await session.post("Profiler.stop")).profile as CpuProfile;
          }
          await session.post("HeapProfiler.collectGarbage");
          await session.post("HeapProfiler.startSampling", {
            samplingInterval: settings.heapInterval,
            includeObjectsCollectedByMajorGC: true,
            includeObjectsCollectedByMinorGC: true,
          });
          let heap: HeapProfile;
          try {
            await loop(heapCalls);
          } finally {
            heap = (await session.post("HeapProfiler.stopSampling")).profile as HeapProfile;
          }
          await hooks?.afterAll?.call(context, "run");
          raw.push({ name, cpuCalls, heapCalls, cpu, heap });
        } catch {
          // NOTE: A function that fails while profiled has no profile, it never fails the run.
        }
      }
    } catch {
      // NOTE: Without an inspector session (another tool holds the profiler) there are no profiles.
    } finally {
      try {
        session.disconnect();
      } catch {}
    }

    const root = rootOf();
    const describe = createSymbolizer({
      root,
      sourceMapOf,
      runner: [self],
      ...(settings.harness ? {} : { harness: harnessOf(root, test.file.filepath) }),
    });
    for (const { name, cpuCalls, heapCalls, cpu, heap } of raw)
      tasks.push({
        name,
        cpu: { calls: cpuCalls, ...foldSamples(cpuSamples(cpu), describe, settings.threshold) },
        memory: {
          calls: heapCalls,
          ...foldSamples(heapSamples(heap), describe, settings.threshold),
        },
      });

    meta.vitestReport.benchmarks.push({ name: options?.name ?? test.fullTestName, tasks });
    return results;
  },
};

/* oxlint-enable no-await-in-loop */

export default provider;
