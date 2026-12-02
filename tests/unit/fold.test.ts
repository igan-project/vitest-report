import { describe, expect, test } from "vitest";
import {
  cpuSamples,
  foldSamples,
  frameTable,
  heapSamples,
  internFlame,
  type CallFrame,
  type CpuProfile,
  type FrameInfo,
  type HeapProfile,
} from "../../src/fold.js";

const frame = (functionName: string, url = "file:///repo/src/a.js"): CallFrame => ({
  functionName,
  url,
  lineNumber: 0,
  columnNumber: 0,
});
const ROOT = frame("(root)", "");
const RUNNER = frame("runTest", "file:///repo/node_modules/vitest/dist/x.js");
const LOOP = frame(
  "vitestReportProfiledCalls",
  "file:///repo/node_modules/@igan/vitest-report/p.js"
);

// NOTE: Labels are the function names, the group comes from the URL like the real symbolizer's.
const describeFrame = (call: CallFrame): FrameInfo => ({
  label: call.functionName,
  group: !call.url
    ? "node"
    : call.url.includes("/bench/")
      ? "harness"
      : /node_modules\/(vitest|@igan)/.test(call.url)
        ? "runner"
        : call.url.includes("node_modules")
          ? "dependency"
          : "own",
});

/**
 * A stack of the runner, the profiler's loop, then `frames`.
 */
const run = (...frames: CallFrame[]) => [ROOT, RUNNER, LOOP, ...frames];

describe("cpuSamples", () => {
  test("weights every sampled node by the time to the next sample, with its whole stack", () => {
    const profile: CpuProfile = {
      nodes: [
        { id: 1, callFrame: ROOT, children: [2, 4] },
        { id: 2, callFrame: frame("bench"), children: [3] },
        { id: 3, callFrame: frame("format") },
        { id: 4, callFrame: frame("(garbage collector)", "") },
      ],
      samples: [3, 3, 2, 4],
      timeDeltas: [0, 100, 100, 50],
      startTime: 0,
      endTime: 400,
    };
    const samples = cpuSamples(profile);
    expect(
      samples.map(({ stack, weight }) => [stack.map((item) => item.functionName), weight])
    ).toEqual([
      [["(root)", "bench", "format"], 200],
      [["(root)", "bench"], 50],
      // NOTE: The last sample has no next one, it gets the average.
      [["(root)", "(garbage collector)"], 100],
    ]);
  });
});

describe("heapSamples", () => {
  test("weights every node by its own allocations", () => {
    const profile: HeapProfile = {
      head: {
        callFrame: ROOT,
        selfSize: 0,
        children: [
          {
            callFrame: frame("bench"),
            selfSize: 64,
            children: [{ callFrame: frame("clone"), selfSize: 128, children: [] }],
          },
        ],
      },
    };
    expect(
      heapSamples(profile).map(({ stack, weight }) => [
        stack.map((item) => item.functionName),
        weight,
      ])
    ).toEqual([
      [["(root)", "bench"], 64],
      [["(root)", "bench", "clone"], 128],
    ]);
  });
});

describe("foldSamples", () => {
  test("cuts the runner's frames above the benchmark function", () => {
    const folded = foldSamples(
      [
        { stack: run(frame("bench"), frame("format")), weight: 300 },
        { stack: run(frame("bench")), weight: 100 },
      ],
      describeFrame
    );
    expect(folded.frames).toEqual([
      ["bench", "own"],
      ["format", "own"],
    ]);
    expect(folded.stacks).toEqual([
      ["0", 100],
      ["0;1", 300],
    ]);
  });

  test("keeps the collector and (program), drops idle time and the runner's own overhead", () => {
    const folded = foldSamples(
      [
        { stack: run(frame("bench")), weight: 100 },
        { stack: [ROOT, frame("(garbage collector)", "")], weight: 40 },
        { stack: [ROOT, frame("(program)", "")], weight: 10 },
        { stack: [ROOT, frame("(idle)", "")], weight: 1000 },
        { stack: [ROOT, RUNNER, LOOP], weight: 500 },
      ],
      describeFrame
    );
    expect(folded.frames.map(([label]) => label)).toEqual([
      "bench",
      "(garbage collector)",
      "(program)",
    ]);
    expect(folded.stacks.reduce((sum, [, weight]) => sum + weight, 0)).toBe(150);
  });

  test("keeps builtins and dependencies below the function, with their groups", () => {
    const folded = foldSamples(
      [
        {
          stack: run(
            frame("bench"),
            frame("format", "file:///repo/node_modules/dayjs/a.js"),
            frame("map", "")
          ),
          weight: 10,
        },
      ],
      describeFrame
    );
    expect(folded.frames).toEqual([
      ["bench", "own"],
      ["format", "dependency"],
      ["map", "node"],
    ]);
    expect(folded.stacks).toEqual([["0;1;2", 10]]);
  });

  test("shows a frame repeated right below itself once", () => {
    const folded = foldSamples(
      [{ stack: run(frame("format"), frame("format")), weight: 5 }],
      describeFrame
    );
    expect(folded.stacks).toEqual([["0", 5]]);
  });

  test("folds frames below the threshold into their parent, at the top into (other)", () => {
    const folded = foldSamples(
      [
        { stack: run(frame("bench"), frame("big")), weight: 900 },
        { stack: run(frame("bench"), frame("tiny")), weight: 4 },
        { stack: run(frame("bench"), frame("big"), frame("tinier")), weight: 2 },
        { stack: run(frame("stray")), weight: 3 },
        { stack: run(frame("bench")), weight: 91 },
      ],
      describeFrame,
      0.005
    );
    expect(folded.frames.map(([label]) => label)).toEqual(["bench", "big", "(other)"]);
    expect(folded.stacks).toEqual([
      ["0", 95],
      ["0;1", 902],
      ["2", 3],
    ]);
    // NOTE: Pruning moves weight, it never loses any.
    expect(folded.stacks.reduce((sum, [, weight]) => sum + weight, 0)).toBe(1000);
  });

  test("strips the benchmark's own frames, so stacks start at the measured code", () => {
    const bench = frame("(anonymous)", "file:///repo/bench/a.bench.ts");
    const helper = frame("compile", "file:///repo/bench/libraries.ts");
    const folded = foldSamples(
      [
        { stack: run(bench, frame("format"), frame("pad")), weight: 60 },
        // NOTE: The same library stack through a helper merges with the one above.
        { stack: run(bench, helper, frame("format"), frame("pad")), weight: 40 },
        { stack: run(bench, frame("format")), weight: 30 },
        { stack: run(bench, frame("format", "file:///repo/node_modules/dayjs/a.js")), weight: 20 },
      ],
      describeFrame
    );
    expect(folded.frames).toEqual([
      ["format", "own"],
      ["pad", "own"],
      ["format", "dependency"],
    ]);
    expect(folded.stacks).toEqual([
      ["0", 30],
      ["0;1", 100],
      ["2", 20],
    ]);
  });

  test("the benchmark's own time becomes one (benchmark overhead) frame at the top", () => {
    const bench = frame("(anonymous)", "file:///repo/bench/a.bench.ts");
    const folded = foldSamples(
      [
        { stack: run(bench), weight: 25 },
        { stack: run(bench, frame("(anonymous)", "file:///repo/bench/libraries.ts")), weight: 5 },
        { stack: run(bench, frame("format")), weight: 70 },
      ],
      describeFrame
    );
    expect(folded.frames).toEqual([
      ["(benchmark overhead)", "runner"],
      ["format", "own"],
    ]);
    // NOTE: The shares still add up to the whole.
    expect(folded.stacks).toEqual([
      ["0", 30],
      ["1", 70],
    ]);
  });

  test("allocations made by the benchmark itself go to builtins or the overhead frame", () => {
    const bench = frame("(anonymous)", "file:///repo/bench/a.bench.ts");
    const folded = foldSamples(
      heapSamples({
        head: {
          callFrame: ROOT,
          selfSize: 0,
          children: [
            {
              callFrame: RUNNER,
              selfSize: 0,
              children: [
                {
                  callFrame: bench,
                  selfSize: 32,
                  children: [{ callFrame: frame("slice", ""), selfSize: 800, children: [] }],
                },
              ],
            },
          ],
        },
      }),
      describeFrame
    );
    expect(folded.frames).toEqual([
      ["(benchmark overhead)", "runner"],
      ["slice", "node"],
    ]);
    expect(folded.stacks).toEqual([
      ["0", 32],
      ["1", 800],
    ]);
  });

  test("an empty profile folds to nothing", () => {
    expect(foldSamples([], describeFrame)).toEqual({ frames: [], stacks: [] });
  });
});

describe("internFlame", () => {
  test("renumbers stacks into a shared frame table, each frame once", () => {
    const table = frameTable();
    const a = internFlame(
      {
        frames: [
          ["bench", "own"],
          ["format", "own"],
        ],
        stacks: [["0;1", 5]],
      },
      10,
      table.intern
    );
    const b = internFlame(
      {
        frames: [
          ["format", "own"],
          ["bench", "own"],
        ],
        stacks: [["1;0", 7]],
      },
      20,
      table.intern
    );
    expect(table.frames).toEqual([
      ["bench", "own"],
      ["format", "own"],
    ]);
    expect(a).toEqual({ calls: 10, stacks: [["0;1", 5]] });
    expect(b).toEqual({ calls: 20, stacks: [["0;1", 7]] });
  });

  test("keeps the same label in two groups apart", () => {
    const table = frameTable();
    expect(table.intern(["format", "own"])).toBe(0);
    expect(table.intern(["format", "dependency"])).toBe(1);
    expect(table.intern(["format", "own"])).toBe(0);
  });
});
