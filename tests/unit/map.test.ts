import { describe, expect, test } from "vitest";
import type { TestBenchmark } from "vitest";
import {
  benchmarkEntry,
  errorText,
  isProfiledModule,
  profiledFiles,
  toProfilesReport,
  toBenchmarksReport,
  toTestsReport,
  type CaseLike,
  type ErrorLike,
  type ModuleLike,
} from "../../src/map.js";

const ROOT = "/repo";

const stats = (mean: number) =>
  ({
    mean,
    rme: 1.25,
    p99: mean * 2,
    samplesCount: 100,
  }) as TestBenchmark["tasks"][number]["latency"];

const task = (name: string, hz: number, rank: number) => ({
  name,
  rank,
  period: 1,
  totalTime: 1,
  throughput: stats(hz),
  latency: stats(1000 / hz),
});

const suite = (
  name: string,
  parent: CaseLike["parent"] = { type: "module" },
  errors: ErrorLike[] = []
) => ({
  type: "suite",
  name,
  parent,
  errors: () => errors,
});

const testCase = (
  name: string,
  state: string,
  parent: CaseLike["parent"],
  extra: { errors?: ErrorLike[]; benchmarks?: TestBenchmark[] } = {}
): CaseLike => ({
  name,
  parent,
  result: () => ({ state, errors: extra.errors }),
  diagnostic: () => (state === "skipped" ? undefined : { duration: 2.5 }),
  benchmarks: () => extra.benchmarks ?? [],
});

const testModule = (
  path: string,
  tests: CaseLike[],
  { bench = false, state = "passed", errors = [] as ErrorLike[], project = "" } = {}
): ModuleLike => ({
  moduleId: `${ROOT}/${path}`,
  project: { name: project, config: { benchmark: { enabled: bench } } },
  state: () => state,
  errors: () => errors,
  diagnostic: () => ({ duration: 10 }),
  children: {
    allTests: () => tests,
    // NOTE: Like Vitest, every suite a test is in, outermost first, each once.
    allSuites: () => {
      const suites = new Set<ReturnType<typeof suite>>();
      for (const entry of tests) {
        const chain = [];
        for (let parent = entry.parent; parent.type === "suite"; parent = parent.parent!)
          chain.unshift(parent as ReturnType<typeof suite>);
        for (const item of chain) suites.add(item);
      }
      return suites;
    },
  },
});

describe("errorText", () => {
  test("keeps the stack, drops node_modules and internal frames, relativizes paths", () => {
    const text = errorText(
      {
        name: "AssertionError",
        message: "expected 1 to be 2",
        stack: [
          "AssertionError: expected 1 to be 2",
          "    at /repo/tests/a.test.ts:3:7",
          "    at file:///repo/node_modules/vitest/dist/x.js:1:1",
          "    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)",
        ].join("\n"),
        diff: "\u001B[32m- Expected\u001B[39m\n+ Received",
      },
      ROOT
    );
    expect(text).toBe(
      "AssertionError: expected 1 to be 2\n    at tests/a.test.ts:3:7\n\n- Expected\n+ Received"
    );
  });

  test("falls back to the name and message without a stack", () => {
    expect(errorText({ message: "boom" })).toBe("Error: boom");
  });
});

describe("toTestsReport", () => {
  const math = suite("Math");
  const edge = suite("Edge", math);
  const modules = [
    testModule(
      "tests/math.test.ts",
      [
        testCase("adds", "passed", math),
        testCase("fails", "failed", edge, { errors: [{ name: "Error", message: "nope" }] }),
        testCase("skips", "skipped", edge),
        testCase("top", "passed", { type: "module" }),
      ],
      { state: "failed" }
    ),
    testModule("tests/broken.test.ts", [], {
      state: "failed",
      errors: [{ message: "Cannot load" }],
    }),
    testModule("bench/a.bench.ts", [testCase("bench", "passed", math)], { bench: true }),
  ];
  const report = toTestsReport(
    modules,
    ROOT,
    [{ message: "Unhandled" }],
    new Date("2026-01-02T03:04:05Z")
  );

  test("has the schema, the date and a summary", () => {
    expect(report.schema).toBe("vitest-report/tests");
    expect(report.version).toBe(1);
    expect(report.date).toBe("2026-01-02T03:04:05.000Z");
    expect(report.summary).toEqual({ total: 4, passed: 2, failed: 1, skipped: 1 });
    expect(report.unhandledErrors).toEqual(["Error: Unhandled"]);
  });

  test("leaves benchmark modules out and sorts files by path", () => {
    expect(report.files.map((file) => file.path)).toEqual([
      "tests/broken.test.ts",
      "tests/math.test.ts",
    ]);
  });

  test("keeps files that fail to load, with their errors", () => {
    expect(report.files[0]).toMatchObject({
      state: "failed",
      errors: ["Error: Cannot load"],
      tests: [],
    });
  });

  test("maps every test with its suites, state, duration and errors", () => {
    expect(report.files[1]?.tests).toEqual([
      { name: "adds", suites: ["Math"], state: "passed", duration: 2.5, errors: [] },
      {
        name: "fails",
        suites: ["Math", "Edge"],
        state: "failed",
        duration: 2.5,
        errors: ["Error: nope"],
      },
      { name: "skips", suites: ["Math", "Edge"], state: "skipped", errors: [] },
      { name: "top", suites: [], state: "passed", duration: 2.5, errors: [] },
    ]);
  });
});

describe("errors outside tests", () => {
  test("a file's errors include its describe blocks' errors, e.g. a throwing afterAll", () => {
    const outer = suite("Hooks", undefined, [{ message: "afterAll broke" }]);
    const inner = suite("Inner", outer, [{ message: "beforeAll broke" }]);
    const report = toTestsReport(
      [
        testModule("tests/hooks.test.ts", [testCase("passes", "passed", inner)], {
          state: "failed",
          errors: [{ message: "file afterAll broke" }],
        }),
      ],
      ROOT
    );
    expect(report.files[0]?.errors).toEqual([
      "Error: file afterAll broke",
      "Hooks: Error: afterAll broke",
      "Hooks › Inner: Error: beforeAll broke",
    ]);
    expect(report.summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
  });
});

describe("merging with earlier runs (watch mode)", () => {
  const date = new Date("2026-01-02T03:04:05Z");
  const first = toTestsReport(
    [
      testModule("tests/a.test.ts", [testCase("a", "passed", { type: "module" })]),
      testModule("tests/b.test.ts", [testCase("b", "passed", { type: "module" })]),
      testModule("tests/b.test.ts", [testCase("b", "passed", { type: "module" })], {
        project: "other",
      }),
      testModule("tests/gone.test.ts", [testCase("gone", "passed", { type: "module" })]),
    ],
    ROOT,
    [{ message: "first run" }],
    date
  );

  test("a rerun replaces its files, keeps the others and drops the ones that are gone", () => {
    const rerun = toTestsReport(
      [testModule("tests/b.test.ts", [testCase("b", "failed", { type: "module" })])],
      ROOT,
      [],
      date,
      first.files.filter((file) => file.path !== "tests/gone.test.ts")
    );
    expect(rerun.files.map((file) => [file.path, file.project, file.tests[0]?.state])).toEqual([
      ["tests/a.test.ts", "", "passed"],
      ["tests/b.test.ts", "", "failed"],
      ["tests/b.test.ts", "other", "passed"],
    ]);
    expect(rerun.summary).toEqual({ total: 3, passed: 2, failed: 1, skipped: 0 });
    // NOTE: Unhandled errors belong to the run that caught them.
    expect(rerun.unhandledErrors).toEqual([]);
  });

  test("benchmarks merge the same way", () => {
    const bench = (state: string) =>
      testModule("bench/a.bench.ts", [testCase("a", state, { type: "module" })], { bench: true });
    const earlier = toBenchmarksReport(
      [bench("passed"), testModule("bench/b.bench.ts", [], { bench: true })],
      ROOT
    );
    const rerun = toBenchmarksReport([bench("failed")], ROOT, [], date, earlier.files);
    expect(rerun.files.map((file) => [file.path, file.tests[0]?.state])).toEqual([
      ["bench/a.bench.ts", "failed"],
      ["bench/b.bench.ts", undefined],
    ]);
  });
});

describe("toBenchmarksReport", () => {
  const area = suite("Arrays");
  const benchmark: TestBenchmark = {
    name: "Arrays > sum",
    tasks: [task("mine", 2000, 1), task("theirs", 1000, 2)],
  };
  const report = toBenchmarksReport(
    [
      testModule("tests/a.test.ts", [testCase("a", "passed", area)]),
      testModule(
        "bench/a.bench.ts",
        [
          testCase("sum", "passed", area, { benchmarks: [benchmark] }),
          testCase("throws", "failed", area, { errors: [{ message: "broke" }] }),
        ],
        { bench: true, state: "failed", project: "lib (bench)" }
      ),
      testModule("bench/broken.bench.ts", [], {
        bench: true,
        state: "failed",
        errors: [{ message: "syntax" }],
      }),
    ],
    ROOT
  );

  test("keeps only benchmark modules", () => {
    expect(report.schema).toBe("vitest-report/benchmarks");
    expect(report.files.map((file) => [file.path, file.project])).toEqual([
      ["bench/a.bench.ts", "lib (bench)"],
      ["bench/broken.bench.ts", ""],
    ]);
  });

  test("maps tasks to ops per second, margin of error and latency", () => {
    expect(report.files[0]?.tests[0]?.benchmarks).toEqual([
      {
        name: "Arrays > sum",
        tasks: [
          { name: "mine", hz: 2000, rme: 1.25, mean: 0.5, p99: 1, samples: 100, rank: 1 },
          { name: "theirs", hz: 1000, rme: 1.25, mean: 1, p99: 2, samples: 100, rank: 2 },
        ],
      },
    ]);
  });

  test("keeps benchmarks that throw and files that fail to load", () => {
    expect(report.files[0]?.tests[1]).toMatchObject({
      state: "failed",
      errors: ["Error: broke"],
      benchmarks: [],
    });
    expect(report.files[1]).toMatchObject({ state: "failed", errors: ["Error: syntax"] });
  });

  test("benchmarkEntry maps a single benchmark", () => {
    expect(benchmarkEntry(benchmark).tasks.map((entry) => entry.name)).toEqual(["mine", "theirs"]);
  });
});

const flame = (
  calls: number,
  frames: [string, "own" | "dependency"][],
  stacks: [string, number][]
) => ({ calls, frames, stacks });

describe("profiles", () => {
  const settings = {
    time: 100,
    interval: 100,
    heapInterval: 4096,
    threshold: 0.005,
    inlining: false,
  };
  const profiledCase = (name: string, benchmarks: unknown[]): CaseLike => ({
    ...testCase(name, "passed", { type: "module" }),
    meta: () => ({ vitestReport: { settings, benchmarks } }),
  });
  const profiled = testModule(
    "bench/a.bench.ts",
    [
      profiledCase("parse", [
        {
          name: "parse",
          tasks: [
            {
              name: "yugajs",
              cpu: flame(10, [["src/parse.ts:parse", "own"]], [["0", 50]]),
              memory: flame(5, [["src/parse.ts:parse", "own"]], [["0", 640]]),
            },
            {
              name: "dayjs",
              cpu: flame(10, [["dayjs/index.js:parse", "dependency"]], [["0", 90]]),
            },
          ],
        },
      ]),
    ],
    { bench: true }
  );
  const measured = testModule("bench/b.bench.ts", [testCase("x", "passed", { type: "module" })], {
    bench: true,
  });

  test("a module is profiled when the profiler left profiles on a test", () => {
    expect(isProfiledModule(profiled)).toBe(true);
    expect(isProfiledModule(measured)).toBe(false);
  });

  test("profiles.json has the schema, the settings and one frame table", () => {
    const report = toProfilesReport(
      profiledFiles([profiled, measured], ROOT),
      new Date("2026-01-02T03:04:05Z")
    );
    expect(report).toEqual({
      schema: "vitest-report/profiles",
      version: 1,
      date: "2026-01-02T03:04:05.000Z",
      settings,
      frames: [
        ["src/parse.ts:parse", "own"],
        ["dayjs/index.js:parse", "dependency"],
      ],
      files: [
        {
          path: "bench/a.bench.ts",
          project: "",
          benchmarks: [
            {
              name: "parse",
              tasks: [
                {
                  name: "yugajs",
                  cpu: { calls: 10, stacks: [["0", 50]] },
                  memory: { calls: 5, stacks: [["0", 640]] },
                },
                { name: "dayjs", cpu: { calls: 10, stacks: [["1", 90]] } },
              ],
            },
          ],
        },
      ],
    });
  });

  test("a rerun replaces its files and keeps the others", () => {
    const earlier = profiledFiles([profiled], ROOT);
    const other = testModule("bench/c.bench.ts", [profiledCase("c", [])], { bench: true });
    expect(profiledFiles([other], ROOT, earlier).map((file) => file.path)).toEqual([
      "bench/a.bench.ts",
      "bench/c.bench.ts",
    ]);
  });
});
