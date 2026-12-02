/**
 * What the profiler hands the reporter through a test's `meta`, under `vitestReport`.
 *
 * @module
 */
import type { FoldedProfile } from "./fold.js";
import type { ProfileSettings } from "./schema.js";

/**
 * A folded flame graph with its own frame table and the number of calls profiled.
 */
type MetaFlame = FoldedProfile & { calls: number };

/**
 * The profiles of one `bench.compare()` or `bench().run()`.
 */
export interface BenchmarkMeta {
  name: string;
  tasks: { name: string; cpu?: MetaFlame; memory?: MetaFlame }[];
}

/**
 * A test's `meta.vitestReport`: set on every test the profiler ran, so the reporter knows the test
 * was profiled, not measured.
 */
export interface TestProfiles {
  settings: ProfileSettings;
  benchmarks: BenchmarkMeta[];
}
