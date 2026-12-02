/**
 * Folds V8 CPU and sampling heap profiles into small flame graphs: stacks of labeled frames with a
 * weight, without the runner's frames above the benchmarked function and without frames too small
 * to see.
 *
 * @module
 */
import type { Flame, FrameGroup } from "./schema.js";

/**
 * A frame as V8's profilers report it (`Runtime.CallFrame`).
 */
export interface CallFrame {
  functionName: string;
  scriptId?: string;
  url: string;
  lineNumber: number;
  columnNumber: number;
}

/**
 * A frame's label and where its code comes from, see {@link FrameGroup}. `harness` is the
 * benchmark's own code (the bench file and its helpers), which the folder strips.
 */
export interface FrameInfo {
  label: string;
  group: FrameGroup | "harness";
}

/**
 * The frame that stands for the benchmark's own time once its frames are stripped: the bench
 * function's closure and anything else of the harness that calls nothing measured.
 */
const OVERHEAD = "(benchmark overhead)";

/**
 * A `.cpuprofile` (`Profiler.Profile`), the fields the folder reads.
 */
export interface CpuProfile {
  nodes: { id: number; callFrame: CallFrame; children?: number[] }[];
  samples?: number[];
  timeDeltas?: number[];
  startTime: number;
  endTime: number;
}

/**
 * A `.heapprofile` (`HeapProfiler.SamplingHeapProfile`), the fields the folder reads.
 */
export interface HeapProfile {
  head: HeapNode;
}

interface HeapNode {
  callFrame: CallFrame;
  selfSize: number;
  children: HeapNode[];
}

/**
 * One stack of a profile, root first, with the weight of its leaf.
 */
export interface Sample {
  stack: CallFrame[];
  weight: number;
}

/**
 * A folded profile with its own frame table, see {@link Flame}.
 */
export interface FoldedProfile {
  frames: [label: string, group: FrameGroup][];
  stacks: [stack: string, weight: number][];
}

/**
 * V8's pseudo-frames that stand for time outside JavaScript. The collector and `(program)` (the VM
 * itself) are kept as stacks of their own, `(root)` and `(idle)` are not frames.
 */
const KEPT = new Set(["(garbage collector)", "(program)"]);
const SKIPPED = new Set(["(root)", "(idle)"]);

/**
 * The stacks of a CPU profile, one per node that was sampled, weighted by the time of its samples
 * in microseconds. Each sample's time is the gap to the next one, as Chrome counts it.
 */
export const cpuSamples = (profile: CpuProfile): Sample[] => {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map<number, number>();
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parents.set(child, node.id);
  const weights = new Map<number, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  const average = samples.length ? (profile.endTime - profile.startTime) / samples.length : 0;
  samples.forEach((id, index) => {
    const time = deltas[index + 1] ?? average;
    weights.set(id, (weights.get(id) ?? 0) + Math.max(time, 0));
  });
  return [...weights].map(([id, weight]) => {
    const stack: CallFrame[] = [];
    for (let at: number | undefined = id; at !== undefined; at = parents.get(at)) {
      const node = byId.get(at);
      if (node) stack.unshift(node.callFrame);
    }
    return { stack, weight };
  });
};

/**
 * The stacks of a sampling heap profile, weighted by the bytes allocated at their leaf.
 */
export const heapSamples = (profile: HeapProfile): Sample[] => {
  const out: Sample[] = [];
  const walk = (node: HeapNode, stack: CallFrame[]) => {
    const here = [...stack, node.callFrame];
    if (node.selfSize > 0) out.push({ stack: here, weight: node.selfSize });
    for (const child of node.children) walk(child, here);
  };
  walk(profile.head, []);
  return out;
};

interface Trie {
  label: string;
  group: FrameGroup;
  self: number;
  total: number;
  children: Map<string, Trie>;
}

const node = (label: string, group: FrameGroup): Trie => ({
  label,
  group,
  self: 0,
  total: 0,
  children: new Map(),
});

/**
 * Folds stacks into a flame graph:
 *
 * - Every frame gets its label and group from `describe`.
 * - The frames above the benchmarked function (the runner's and Node's) are cut. A stack with nothing
 *   else is the runner's own overhead and is dropped; the collector and `(program)` are kept as
 *   their own stacks.
 * - The harness's frames (group `harness`: the bench function and its helpers) are stripped wherever
 *   they are, so stacks start at the measured library's functions. Stacks that become the same
 *   merge. Time or bytes of the harness itself, with nothing measured below, go to one
 *   {@link OVERHEAD} frame at the top, so the shares still add up to the whole.
 * - A frame repeated right below itself (a function and its inner arrow function, through a source
 *   map) shows once.
 * - Frames that weigh less than `threshold` of the total fold into their parent; at the top they go
 *   to `(other)`.
 */
export const foldSamples = (
  samples: Iterable<Sample>,
  describe: (frame: CallFrame) => FrameInfo,
  threshold = 0.005
): FoldedProfile => {
  const root = node("", "own");
  for (const { stack, weight } of samples) {
    if (!(weight > 0)) continue;
    const named = stack.filter((frame) => !SKIPPED.has(frame.functionName) || frame.url);
    if (stack.some((frame) => frame.functionName === "(idle)" && !frame.url)) continue;
    const leaf = named.at(-1);
    if (!leaf) continue;
    let frames: FrameInfo[];
    if (KEPT.has(leaf.functionName) && !leaf.url)
      frames = [{ label: leaf.functionName, group: "node" }];
    else {
      const infos = named.map(describe);
      const start = infos.findIndex(
        (info) => info.group === "own" || info.group === "dependency" || info.group === "harness"
      );
      if (start < 0) continue;
      frames = infos.slice(start).filter((info) => info.group !== "harness");
      if (!frames.length) frames = [{ label: OVERHEAD, group: "runner" }];
    }
    let at = root;
    at.total += weight;
    let previous = "";
    for (const { label, group } of frames) {
      if (`${group}\0${label}` === previous) continue;
      previous = `${group}\0${label}`;
      // NOTE: The same label in two groups (`format` of the library and of a dependency) stays apart.
      const key = `${group}\0${label}`;
      let next = at.children.get(key);
      if (!next) at.children.set(key, (next = node(label, group as FrameGroup)));
      next.total += weight;
      at = next;
    }
    at.self += weight;
  }

  // NOTE: Pruning keeps every weight: a small frame's whole subtree becomes its parent's own weight.
  const min = root.total * threshold;
  let other = 0;
  const prune = (parent: Trie) => {
    for (const [key, child] of parent.children) {
      if (child.total >= min) prune(child);
      else {
        parent.children.delete(key);
        if (parent === root) other += child.total;
        else parent.self += child.total;
      }
    }
  };
  prune(root);
  if (other > 0) {
    const key = "node\0(other)";
    const rest = root.children.get(key) ?? node("(other)", "node");
    rest.self += other;
    rest.total += other;
    root.children.set(key, rest);
  }

  const frames: [string, FrameGroup][] = [];
  const index = new Map<string, number>();
  const stacks: [string, number][] = [];
  const emit = (trie: Trie, path: number[]) => {
    for (const child of trie.children.values()) {
      const key = `${child.group}\0${child.label}`;
      let at = index.get(key);
      if (at === undefined) {
        at = frames.push([child.label, child.group]) - 1;
        index.set(key, at);
      }
      const here = [...path, at];
      const self = Math.round(child.self);
      if (self > 0) stacks.push([here.join(";"), self]);
      emit(child, here);
    }
  };
  emit(root, []);
  return { frames, stacks };
};

/**
 * Moves a folded profile's frames into a shared table, returning the {@link Flame} with the stacks
 * renumbered. `intern` returns a frame's index in the shared table.
 */
export const internFlame = (
  folded: FoldedProfile,
  calls: number,
  intern: (frame: [string, FrameGroup]) => number
): Flame => {
  const map = folded.frames.map(intern);
  return {
    calls,
    stacks: folded.stacks.map(([stack, weight]) => [
      stack
        .split(";")
        .map((at) => map[Number(at)])
        .join(";"),
      weight,
    ]),
  };
};

/**
 * A shared frame table: `intern` adds a frame once and returns its index.
 */
export const frameTable = (): {
  frames: [string, FrameGroup][];
  intern: (frame: [string, FrameGroup]) => number;
} => {
  const frames: [string, FrameGroup][] = [];
  const index = new Map<string, number>();
  return {
    frames,
    intern: ([label, group]) => {
      const key = `${group}\0${label}`;
      let at = index.get(key);
      if (at === undefined) {
        at = frames.push([label, group]) - 1;
        index.set(key, at);
      }
      return at;
    },
  };
};
