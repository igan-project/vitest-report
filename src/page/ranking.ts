// Who is faster, and how sure that is. The page and the banner rank benchmarks with this module.
import type { BenchmarkTask } from "../schema.js";

/**
 * A scenario's floor: the task that measures the harness's own cost (the `floor` option) and its
 * time per operation, in seconds.
 */
export interface Floor {
  baseline: BenchmarkTask;
  time: number;
}

/**
 * Whether a task has a usable rate and margin of error. A broken task (zero, null or non-finite
 * `hz` or `rme`: JSON writes the last as null) is shown, but never compared.
 */
export const usable = (task: BenchmarkTask): boolean =>
  task.hz > 0 && Number.isFinite(task.hz) && Number.isFinite(task.rme);

/**
 * A task's time per operation in seconds and its absolute error, its time times its margin of
 * error.
 */
const errorOf = (task: BenchmarkTask): number => (1 / task.hz) * (task.rme / 100);

/**
 * The net time below which a task is indistinguishable from the floor: the baseline's absolute
 * error plus the task's own (net time magnifies both), or 2% of the baseline's time if larger.
 */
const noiseOf = (task: BenchmarkTask, floor: Floor): number =>
  Math.max(errorOf(floor.baseline) + errorOf(task), floor.time * 0.02);

/**
 * The floor of a scenario's tasks, or null when `name` is unset or the scenario has no usable task
 * of that name (then nothing about the scenario changes). The named task is the floor only when it
 * is the fastest task or within noise of it. Otherwise the scenario has no floor and its tasks are
 * compared by `hz`, but the named task is still not one of them: the `floor` option names a task
 * that measures the harness, so it is never ranked as a contender, usable as the floor or not.
 */
const floorOf = (tasks: BenchmarkTask[], name: string | null | undefined): Floor | null => {
  if (!name) return null;
  const baseline = tasks.find((task) => task.name === name);
  if (!baseline || !usable(baseline)) return null;
  const floor = { baseline, time: 1 / baseline.hz };
  const fastest = tasks.every(
    (task) =>
      task === baseline || !usable(task) || 1 / task.hz - floor.time >= -noiseOf(task, floor)
  );
  return fastest ? floor : null;
};

/**
 * Whether a task's net time is at or below its noise, so it is clamped to it.
 */
export const clamped = (task: BenchmarkTask, floor: Floor): boolean =>
  1 / task.hz - floor.time <= noiseOf(task, floor);

/**
 * The net time per operation in seconds of each task, its time minus the baseline's. Clamped to the
 * task's noise so a task at or below the floor has a finite speed, and never reads faster than the
 * noise allows.
 *
 * NOTE: Each task has its own noise, so clamping alone could reorder two tasks: a noisy fast one
 * clamps to a larger net than a quiet slower one. The order of tasks always comes from the raw `1 /
 * hz`, so the clamp goes no higher than the net of the next slower task (the nets are then never
 * out of the raw order, and a task never reads slower than one it beats). A tie in net is then a
 * tie by noise, and the raw order breaks it.
 */
const netTimes = (tasks: BenchmarkTask[], floor: Floor): Map<BenchmarkTask, number> => {
  const nets = new Map<BenchmarkTask, number>();
  let slower = Number.POSITIVE_INFINITY;
  for (const task of tasks.toSorted((a, b) => a.hz - b.hz)) {
    slower = Math.min(Math.max(1 / task.hz - floor.time, noiseOf(task, floor)), slower);
    nets.set(task, slower);
  }
  return nets;
};

/**
 * Whether every task is within the noise of the baseline.
 */
const atFloor = (tasks: BenchmarkTask[], floor: Floor): boolean =>
  tasks.every((task) => task === floor.baseline || clamped(task, floor));

/**
 * Whether two tasks' net times differ by no more than their own errors added, or 2% of the floor's
 * time if that is more. The baseline's error is not counted: it moves both net times the same way,
 * so it cancels out of their difference.
 */
const tiedByNoise = (
  a: BenchmarkTask,
  b: BenchmarkTask,
  floor: Floor,
  nets: Map<BenchmarkTask, number>
): boolean => {
  return (
    Math.abs(nets.get(a)! - nets.get(b)!) <= Math.max(errorOf(a) + errorOf(b), floor.time * 0.02)
  );
};

const times = (factor: number): string =>
  `${factor >= 10 ? factor.toFixed(0) : factor.toFixed(1)}×`;

/**
 * How a factor between a faster and a slower task reads. A clamped task's net time is only an upper
 * bound (its true net is somewhere between 0 and the noise), so a clamped faster task makes the
 * factor a lower bound.
 *
 * NOTE: A clamped slower task with an unclamped faster one (an "at most" bound) cannot reach here:
 * the clamped net is its noise, the faster task's net is above its own noise, so the gap is under
 * the slower task's noise minus the faster one's, which is within the errors added (or the 2% of
 * the floor), so `tiedByNoise` already catches it. Both clamped is a tie for the same reason.
 */
const bounded = (factor: number, fast: BenchmarkTask, floor: Floor | null): string => {
  return floor && clamped(fast, floor) ? `at least ${times(factor)}` : times(factor);
};

/**
 * Whether two rates can't be told apart: their factor rounds to 1.0×, or their difference is within
 * their margins of error added.
 */
const tied = (
  a: BenchmarkTask,
  b: BenchmarkTask,
  floor: Floor | null,
  nets: Map<BenchmarkTask, number> | null
): boolean => {
  const factor = floor && nets ? nets.get(a)! / nets.get(b)! : a.hz / b.hz;
  if (times(Math.max(factor, 1 / factor)) === times(1)) return true;
  if (floor && nets) return tiedByNoise(a, b, floor, nets);
  return Math.abs(1 / a.hz - 1 / b.hz) <= errorOf(a) + errorOf(b);
};

/**
 * Whether a task is the subject again with a setting in brackets, e.g. `yugajs (fr)` for `yugajs`.
 * It is shown and ranked, but beating it is no win, so it is never the subject's rival.
 */
export const isVariant = (name: string, subject: string | null): boolean =>
  subject !== null && name.startsWith(`${subject} (`) && name.endsWith(")");

/**
 * How the subject did against another library.
 */
type Outcome = "ahead" | "tie" | "behind";

export interface Duel {
  name: string;
  outcome: Outcome;
  /**
   * The subject's speed divided by the other's, for the chart.
   */
  factor: number;
  /**
   * E.g. `"at least 3.1× faster"`, `"1.6× slower"` or `"too close to call"`.
   */
  text: string;
}

/**
 * One benchmark, ranked.
 */
export interface Ranking {
  /**
   * The task that measures the harness, usable as the floor or not. Never a contender.
   */
  named: BenchmarkTask | undefined;
  floor: Floor | null;
  /**
   * The compared tasks, fastest first.
   */
  contenders: BenchmarkTask[];
  /**
   * A contender's speed: net of the floor when there is one, otherwise its `hz`.
   */
  speed: (task: BenchmarkTask) => number;
  own: BenchmarkTask | undefined;
  /**
   * The subject against the fastest other library. Null when there is nothing to compare, or when
   * every task is at the harness floor.
   */
  best: Duel | null;
  /**
   * The subject against each other library, fastest first. Empty when `best` is null.
   */
  duels: Duel[];
  /**
   * Whether the subject is first: no other library has a higher rate, too close to call or not.
   */
  first: boolean;
  allAtFloor: boolean;
  /**
   * Whether two contenders are too close to call.
   */
  tied: (a: BenchmarkTask, b: BenchmarkTask) => boolean;
  /**
   * How much faster the first is than the second, e.g. `"at least 3.1×"`.
   */
  lead: (fast: BenchmarkTask, slow: BenchmarkTask) => string;
}

/**
 * Ranks the tasks of one benchmark.
 *
 * NOTE: Who is faster always comes from `hz`, which the clamped net times follow but never decide.
 * Factors come from `speed`.
 */
export const rank = (
  tasks: BenchmarkTask[],
  subject: string | null,
  floorName: string | null
): Ranking => {
  const named = floorName ? tasks.find((task) => task.name === floorName) : undefined;
  const floor = floorOf(tasks, floorName);
  const contenders = tasks
    .filter((task) => task !== named && usable(task))
    .toSorted((a, b) => b.hz - a.hz);
  const nets = floor ? netTimes(contenders, floor) : null;
  const speed = (task: BenchmarkTask): number => (nets ? 1 / nets.get(task)! : task.hz);
  const close = (a: BenchmarkTask, b: BenchmarkTask) => tied(a, b, floor, nets);
  const lead = (fast: BenchmarkTask, slow: BenchmarkTask) =>
    bounded(speed(fast) / speed(slow), fast, floor);
  const own = subject === null ? undefined : contenders.find((task) => task.name === subject);
  const allAtFloor = floor !== null && contenders.length > 0 && atFloor(contenders, floor);

  const duels: Duel[] =
    own && !allAtFloor
      ? contenders
          .filter((task) => task !== own && !isVariant(task.name, subject))
          .map((task) => {
            const ahead = own.hz >= task.hz;
            const outcome = close(own, task) ? "tie" : ahead ? "ahead" : "behind";
            return {
              name: task.name,
              outcome,
              factor: speed(own) / speed(task),
              text:
                outcome === "tie"
                  ? "too close to call"
                  : ahead
                    ? `${lead(own, task)} faster`
                    : `${lead(task, own)} slower`,
            };
          })
      : [];
  const rival = duels.length
    ? contenders.find((task) => task.name === duels[0]!.name && task !== own)
    : undefined;
  return {
    named,
    floor,
    contenders,
    speed,
    own,
    best: duels[0] ?? null,
    duels,
    first: own !== undefined && rival !== undefined && own.hz >= rival.hz,
    allAtFloor,
    tied: close,
    lead,
  };
};
