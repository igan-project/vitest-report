import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import type { ViteUserConfig } from "vitest/config";
import { startVitest, type CliOptions } from "vitest/node";
import type { VitestReportOptions } from "../../src/index.js";
import type {
  BenchmarksReport,
  Meta,
  ProfilesReport,
  SizesReport,
  TestsReport,
} from "../../src/schema.js";

// NOTE: Runs the built package, the same files that are published. `pnpm test` builds first.
const DIST = new URL("../../dist/", import.meta.url);
const root = fileURLToPath(new URL("../fixtures/project/", import.meta.url));
const outDir = mkdtempSync(join(tmpdir(), "vitest-report-e2e-"));
const sizesFile = join(mkdtempSync(join(tmpdir(), "vitest-report-sizes-")), "sizes.json");
const read = <T>(file: string, dir = outDir): T =>
  JSON.parse(readFileSync(join(dir, file), "utf8")) as T;
const tempDir = () => mkdtempSync(join(tmpdir(), "vitest-report-e2e-"));

/**
 * Collects what Vitest's logger writes.
 */
const sink = () => {
  let text = "";
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      text += String(chunk);
      done();
    },
  });
  return { stream, text: () => text };
};

const start = async (
  report: VitestReportOptions,
  options: CliOptions & { benchmarkOnly?: boolean } = {},
  overrides?: ViteUserConfig
) => {
  const { vitestReport } = (await import(
    new URL("index.js", DIST).href
  )) as typeof import("../../src/index.js");
  const stdout = sink();
  const stderr = sink();
  // NOTE: `vitest bench` is `startVitest` with `benchmarkOnly`, an option Vitest doesn't type.
  const vitest = await startVitest(
    [],
    { root, run: true, watch: false, reporters: [vitestReport(report)], ...options },
    overrides,
    { stdout: stdout.stream, stderr: stderr.stream }
  );
  return { vitest, output: () => stdout.text() + stderr.text() };
};

const run = async (
  benchmarkOnly: boolean,
  report: VitestReportOptions = { outDir, sizes: sizesFile }
) => {
  const { vitest, output } = await start(report, { benchmarkOnly });
  await vitest.close();
  // NOTE: The fixture has failing tests on purpose, they mustn't fail this test run.
  process.exitCode = 0;
  return output();
};

beforeAll(() => {
  if (!existsSync(new URL("index.js", DIST)))
    throw new Error("Build the package first: pnpm build");
  execFileSync(process.execPath, [
    fileURLToPath(new URL("cli.js", DIST)),
    "size",
    fileURLToPath(new URL("../fixtures/bundle/index.js", import.meta.url)),
    "--output",
    sizesFile,
  ]);
});

describe("a test run, then a benchmark run, into one folder", () => {
  test("the test run writes the page, tests.json, meta.json and sizes.json", async () => {
    await run(false);

    const files = [
      "index.html",
      "report.js",
      "igan-banner.png",
      "assets/special-gothic.woff2",
      "assets/licenses/Special-Gothic-OFL.txt",
      "banner.svg",
      "tests.json",
      "meta.json",
      "sizes.json",
    ];
    expect(files.filter((file) => !existsSync(join(outDir, file)))).toEqual([]);
    expect(existsSync(join(outDir, "benchmarks.json"))).toBe(false);

    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toContain("<title>fixture-lib reports</title>");
    expect(html).toContain('"repository":"https://github.com/example/fixture-lib"');

    const tests = read<TestsReport>("tests.json");
    expect(tests).toMatchObject({
      schema: "vitest-report/tests",
      version: 1,
      summary: { total: 8, passed: 6, failed: 1, skipped: 1 },
    });
    expect(tests.files.map((file) => [file.path, file.state])).toEqual([
      ["tests/broken.test.ts", "failed"],
      ["tests/hooks.test.ts", "failed"],
      ["tests/math.test.ts", "failed"],
    ]);
    expect(tests.files[0]?.errors[0]).toMatch(
      /^Error: This test file fails to load <on purpose>\n\s+at tests\/broken\.test\.ts:3:7/
    );
    const failed = tests.files[2]?.tests.find((entry) => entry.state === "failed");
    expect(failed).toMatchObject({
      name: "<script>alert('escaped')</script>",
      suites: ["Math", "Edge cases"],
    });
    expect(failed?.errors[0]).toMatch(/expected 0\.30000000000000004 to be 0\.3/);

    // NOTE: Every test in hooks.test.ts passes, its errors are in hooks and a stray promise.
    const hooks = tests.files[1]!;
    expect(hooks.tests.map((entry) => entry.state)).toEqual(["passed", "passed"]);
    expect(hooks.errors).toEqual([
      expect.stringMatching(/^Error: A file's afterAll fails <on purpose>\n\s+at tests\/hooks/),
      expect.stringMatching(/^Hooks: Error: A describe's afterAll fails on purpose\n/),
    ]);
    expect(tests.unhandledErrors).toEqual([
      expect.stringMatching(/^Error: An unhandled rejection on purpose\n\s+at tests\/hooks/),
    ]);

    const sizes = read<SizesReport>("sizes.json");
    expect(
      sizes.files.flatMap(([, items]) => items).reduce((sum, [, bytes]) => sum + bytes, 0)
    ).toBe(sizes.total);

    const meta = read<Meta>("meta.json");
    expect(meta).toMatchObject({
      schema: "vitest-report/meta",
      vitest: "5.0.3",
      node: process.version,
    });
    expect(Object.keys(meta.runs)).toEqual(["tests"]);
  });

  test("the benchmark run adds benchmarks.json and keeps tests.json", async () => {
    const before = readFileSync(join(outDir, "tests.json"), "utf8");
    await run(true);

    expect(readFileSync(join(outDir, "tests.json"), "utf8")).toBe(before);
    const benchmarks = read<BenchmarksReport>("benchmarks.json");
    expect(benchmarks.schema).toBe("vitest-report/benchmarks");
    expect(benchmarks.files.map((file) => [file.path, file.project, file.state])).toEqual([
      ["bench/broken.bench.ts", "bench", "failed"],
      ["bench/compare.bench.ts", "bench", "failed"],
    ]);
    expect(benchmarks.files[0]?.errors[0]).toMatch(/This benchmark file fails to load/);

    const [sum, copy, throws, joined] = benchmarks.files[1]!.tests;
    expect(sum?.benchmarks[0]?.name).toBe("Arrays > sum");
    expect(sum?.benchmarks[0]?.tasks.map((task) => task.name).toSorted()).toEqual([
      "fixture-lib",
      "reduce",
      "slow",
    ]);
    for (const task of sum!.benchmarks[0]!.tasks) {
      expect(task.hz).toBeGreaterThan(0);
      expect(task.samples).toBeGreaterThan(0);
      expect(task.rank).toBeGreaterThan(0);
    }
    expect(copy?.benchmarks[0]?.tasks).toHaveLength(2);
    expect(throws).toMatchObject({ name: "throws", state: "failed", benchmarks: [] });
    expect(throws?.errors[0]).toMatch(/Benchmark <b>broke<\/b>/);
    expect(joined).toMatchObject({ name: "join", suites: ["Strings"], state: "passed" });

    const meta = read<Meta>("meta.json");
    expect(Object.keys(meta.runs).toSorted()).toEqual(["benchmarks", "tests"]);
  });

  test("a profiling run adds profiles.json and keeps the measured benchmarks.json", async () => {
    const before = readFileSync(join(outDir, "benchmarks.json"), "utf8");
    const { benchmarkProfiler } = (await import(
      new URL("index.js", DIST).href
    )) as typeof import("../../src/index.js");
    const provider = benchmarkProfiler({ enabled: true, time: 10 });
    expect(provider).toMatch(/profiler\.js$/);
    const { vitest } = await start(
      { outDir, sizes: sizesFile },
      { benchmarkOnly: true } as CliOptions,
      { test: { benchmark: { provider } } }
    );
    await vitest.close();
    process.exitCode = 0;

    expect(readFileSync(join(outDir, "benchmarks.json"), "utf8")).toBe(before);
    const profiles = read<ProfilesReport>("profiles.json");
    expect(profiles).toMatchObject({ schema: "vitest-report/profiles", version: 1 });
    expect(profiles.settings).toMatchObject({ time: 10, inlining: false });
    const [file] = profiles.files;
    expect(file?.path).toBe("bench/compare.bench.ts");
    // NOTE: "throws" fails like in the measured run and has no profile.
    expect(file?.benchmarks.map((benchmark) => benchmark.name)).toEqual([
      "Arrays > sum",
      "Arrays > copy",
      "Strings > join",
    ]);
    const copy = file!.benchmarks[1]!.tasks.find((task) => task.name === "fixture-lib")!;
    expect(copy.cpu?.calls).toBeGreaterThan(0);
    // NOTE: The bench functions are all inline, so with the bench file's frames stripped their time
    // is benchmark overhead, the collector or `(program)`; never the runner's or the bench file's.
    const roots = (flame: NonNullable<typeof copy.cpu>) =>
      flame.stacks.map(([stack]) => profiles.frames[Number(stack.split(";")[0])]![0]);
    for (const label of roots(copy.cpu!))
      expect(label).toMatch(/^\((benchmark overhead|garbage collector|program|other)\)$/);
    expect(profiles.frames.some(([label]) => label.includes("bench/"))).toBe(false);
    // NOTE: `values.slice()` copies 100 numbers: at least 400 bytes per call. V8 books a builtin's
    // allocations to its caller, the stripped bench function, so they're benchmark overhead.
    expect(roots(copy.memory!)).toEqual(["(benchmark overhead)"]);
    const allocated = copy.memory!.stacks.reduce((sum, [, weight]) => sum + weight, 0);
    expect(allocated / copy.memory!.calls).toBeGreaterThan(400);
    expect(profiles.frames.filter(([, group]) => group === "runner")).toEqual([
      ["(benchmark overhead)", "runner"],
    ]);

    const meta = read<Meta>("meta.json");
    expect(Object.keys(meta.runs).toSorted()).toEqual(["benchmarks", "profiles", "tests"]);

    // NOTE: A profiling run that runs no benchmark (all filtered out) still leaves both files alone.
    const profilesBefore = readFileSync(join(outDir, "profiles.json"), "utf8");
    const filtered = await start(
      { outDir, sizes: sizesFile },
      { benchmarkOnly: true, testNamePattern: "matches nothing" } as CliOptions,
      { test: { benchmark: { provider } } }
    );
    await filtered.vitest.close();
    process.exitCode = 0;
    expect(readFileSync(join(outDir, "benchmarks.json"), "utf8")).toBe(before);
    expect(readFileSync(join(outDir, "profiles.json"), "utf8")).toBe(profilesBefore);
    delete process.env["VITEST_REPORT_PROFILE"];
    delete process.env["VITEST_REPORT_PROFILE_TIME"];
  });
});

describe("a missing sizes file", () => {
  test("is a warning, the data files are still written and an existing sizes.json is kept", async () => {
    const missing = join(tempDir(), "nope", "sizes.json");
    const fresh = tempDir();
    const output = await run(false, { outDir: fresh, sizes: missing });
    expect(output).toContain(`the sizes file ${missing} doesn't exist`);
    expect(output).toContain("the report has no size section");
    const written = ["tests.json", "meta.json", "index.html", "report.js"];
    expect(written.filter((file) => !existsSync(join(fresh, file)))).toEqual([]);
    expect(existsSync(join(fresh, "sizes.json"))).toBe(false);

    const kept = tempDir();
    writeFileSync(join(kept, "sizes.json"), readFileSync(sizesFile));
    const again = await run(false, { outDir: kept, sizes: missing });
    expect(again).toContain("keeping the sizes.json already in the report");
    expect(readFileSync(join(kept, "sizes.json"), "utf8")).toBe(readFileSync(sizesFile, "utf8"));
    expect(read<TestsReport>("tests.json", kept).files).toHaveLength(3);
  });

  test("other write errors are logged instead of crashing the run", async () => {
    // NOTE: An outDir that is a file can't be written to.
    const file = join(tempDir(), "file");
    writeFileSync(file, "");
    const output = await run(false, { outDir: file });
    expect(output).toMatch(/vitest-report: couldn't write the report: .*(EEXIST|ENOTDIR)/);
  });
});

// NOTE: Every file but the one the watch test reruns.
const others = (report: TestsReport) =>
  report.files.filter((file) => file.path !== "tests/math.test.ts");

describe("watch mode", () => {
  test("a rerun of one file keeps every other file in the report", async () => {
    const dir = tempDir();
    const { vitest } = await start({ outDir: dir }, { run: false, watch: true });
    try {
      const first = read<TestsReport>("tests.json", dir);
      expect(first.files.map((file) => file.path)).toEqual([
        "tests/broken.test.ts",
        "tests/hooks.test.ts",
        "tests/math.test.ts",
      ]);

      await vitest.rerunTestSpecifications(
        vitest.getModuleSpecifications(join(root, "tests/math.test.ts"))
      );
      const rerun = read<TestsReport>("tests.json", dir);
      expect(rerun.date).not.toBe(first.date);
      expect(rerun.files.map((file) => file.path)).toEqual(first.files.map((file) => file.path));
      expect(others(rerun)).toEqual(others(first));
      expect(rerun.summary).toEqual(first.summary);
      expect(rerun.unhandledErrors).toEqual([]);
    } finally {
      await vitest.close();
      process.exitCode = 0;
    }
  });
});
