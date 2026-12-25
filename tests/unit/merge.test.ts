import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { MergeError, mergeDirs } from "../../src/merge-dirs.js";
import { mergeMeta, mergeProfiles, mergeRunReports } from "../../src/merge.js";
import type {
  BenchmarksReport,
  FileEntry,
  BenchmarkTest,
  Meta,
  ProfilesReport,
  TestsReport,
} from "../../src/schema.js";

const bench = (path: string, hz: number, project = "bench"): FileEntry<BenchmarkTest> => ({
  path,
  project,
  state: "passed",
  duration: 1,
  errors: [],
  tests: [
    {
      name: path,
      suites: [],
      state: "passed",
      errors: [],
      benchmarks: [
        { name: "b", tasks: [{ name: "t", hz, rme: 1, mean: 1, p99: 1, samples: 1, rank: 1 }] },
      ],
    },
  ],
});

const benchmarks = (
  date: string,
  files: FileEntry<BenchmarkTest>[],
  unhandledErrors: string[] = []
): BenchmarksReport => ({
  schema: "vitest-report/benchmarks",
  version: 1,
  date,
  files,
  unhandledErrors,
});

const settings = (time: number): ProfilesReport["settings"] => ({
  time,
  interval: 1,
  heapInterval: 1,
  threshold: 0,
  inlining: false,
});

const profiles = (
  date: string,
  frames: ProfilesReport["frames"],
  files: [string, string[]][],
  time = 1
): ProfilesReport => ({
  schema: "vitest-report/profiles",
  version: 1,
  date,
  settings: settings(time),
  frames,
  files: files.map(([path, stacks]) => ({
    path,
    project: "bench",
    benchmarks: [
      {
        name: "b",
        tasks: [
          {
            name: "t",
            cpu: { calls: 2, stacks: stacks.map((stack, at) => [stack, at + 1]) },
            memory: { calls: 2, stacks: [[stacks[0] as string, 9]] },
          },
        ],
      },
    ],
  })),
});

const labels = (report: ProfilesReport) =>
  report.files.map((file) =>
    file.benchmarks.flatMap((benchmark) =>
      benchmark.tasks.flatMap((task) =>
        [task.cpu, task.memory].map((flame) =>
          flame?.stacks.map(([stack, weight]) => [
            stack.split(";").map((at) => report.frames[Number(at)]?.[0]),
            weight,
          ])
        )
      )
    )
  );

const shard = (files: FileEntry<BenchmarkTest>[]) => benchmarks("2026-01-01T00:00:00.000Z", files);
const read = async (dir: string, name: string) =>
  JSON.parse(await readFile(join(dir, name), "utf8"));

const testsReport = (state: "passed" | "failed", path: string): TestsReport => ({
  schema: "vitest-report/tests",
  version: 1,
  date: "2026-01-01T00:00:00.000Z",
  summary: { total: 1, passed: 0, failed: 0, skipped: 0 },
  files: [
    {
      path,
      project: "unit",
      state,
      duration: 1,
      errors: [],
      tests: [{ name: "t", suites: [], state, errors: [] }],
    },
  ],
  unhandledErrors: [],
});

const meta = (overrides: Partial<Meta>): Meta => ({
  schema: "vitest-report/meta",
  version: 1,
  date: "2026-01-01T00:00:00.000Z",
  runs: {},
  node: "v26.0.0",
  vitest: "5.0.3",
  ...overrides,
});

describe("mergeRunReports", () => {
  test("concatenates the files of two benchmark shards, sorted, with the latest date", () => {
    const merged = mergeRunReports([
      benchmarks("2026-01-02T00:00:00.000Z", [bench("b/z.bench.ts", 1), bench("b/a.bench.ts", 2)]),
      benchmarks("2026-01-03T00:00:00.000Z", [bench("b/m.bench.ts", 3)]),
      benchmarks("2026-01-01T00:00:00.000Z", [bench("b/c.bench.ts", 4)]),
    ]);

    expect(merged.files.map((file) => file.path)).toEqual([
      "b/a.bench.ts",
      "b/c.bench.ts",
      "b/m.bench.ts",
      "b/z.bench.ts",
    ]);
    expect(merged.date).toBe("2026-01-03T00:00:00.000Z");
    expect(merged.schema).toBe("vitest-report/benchmarks");
  });

  test("a file of the same project and path in a later report replaces the earlier one", () => {
    const merged = mergeRunReports([
      benchmarks("2026-01-01T00:00:00.000Z", [
        bench("a.bench.ts", 1),
        bench("a.bench.ts", 5, "other"),
      ]),
      benchmarks("2026-01-01T00:00:00.000Z", [bench("a.bench.ts", 2)]),
    ]);

    expect(
      merged.files.map((file) => [file.project, file.tests[0]?.benchmarks[0]?.tasks[0]?.hz])
    ).toEqual([
      ["bench", 2],
      ["other", 5],
    ]);
  });

  test("unites the unhandled errors, keeping order and dropping duplicates", () => {
    const merged = mergeRunReports([
      benchmarks("2026-01-01T00:00:00.000Z", [], ["b", "a"]),
      benchmarks("2026-01-01T00:00:00.000Z", [], ["a", "c"]),
    ]);

    expect(merged.unhandledErrors).toEqual(["b", "a", "c"]);
  });

  test("recounts the summary of tests reports", () => {
    expect(
      mergeRunReports([testsReport("passed", "a.ts"), testsReport("failed", "b.ts")]).summary
    ).toEqual({
      total: 2,
      passed: 1,
      failed: 1,
      skipped: 0,
    });
  });
});

describe("mergeProfiles", () => {
  const first = profiles(
    "2026-01-01T00:00:00.000Z",
    [
      ["a.ts:root", "own"],
      ["a.ts:leaf", "own"],
      ["unused", "node"],
    ],
    [["b/a.bench.ts", ["0;1", "0"]]],
    1
  );
  const second = profiles(
    "2026-01-02T00:00:00.000Z",
    [
      ["z.ts:other", "dependency"],
      ["a.ts:leaf", "own"],
      ["a.ts:root", "own"],
    ],
    [["b/b.bench.ts", ["2;1", "0;2;1"]]],
    7
  );

  test("renumbers the stacks of tables that differ, so they resolve to the same labels", () => {
    const merged = mergeProfiles([first, second]);

    expect(labels(merged)).toEqual([...labels(first), ...labels(second)]);
    expect(merged.frames.map(([label]) => label).toSorted()).toEqual([
      "a.ts:leaf",
      "a.ts:root",
      "z.ts:other",
    ]);
    expect(merged.settings.time).toBe(7);
    expect(merged.date).toBe("2026-01-02T00:00:00.000Z");
  });

  test("a later file replaces the earlier one and its frames stay out of the table", () => {
    const replaced = profiles(
      "2026-01-03T00:00:00.000Z",
      first.frames,
      [["b/a.bench.ts", ["2"]]],
      3
    );
    const merged = mergeProfiles([first, replaced]);

    expect(labels(merged)).toEqual(labels(replaced));
    expect(merged.frames).toEqual([["unused", "node"]]);
  });

  test("a stack that uses a missing frame is an error", () => {
    const broken = profiles("2026-01-01T00:00:00.000Z", [], [["a.bench.ts", ["4"]]]);

    expect(() => mergeProfiles([broken])).toThrow(/frame 4/);
  });
});

describe("mergeMeta", () => {
  test("keeps the first meta and the latest time of each kind of run", () => {
    const merged = mergeMeta([
      meta({
        sha: "aaa",
        branch: "main",
        date: "2026-01-02T00:00:00.000Z",
        runs: { benchmarks: "2026-01-02T00:00:00.000Z", profiles: "2026-01-02T00:05:00.000Z" },
      }),
      meta({
        sha: "bbb",
        node: "v24.0.0",
        date: "2026-01-03T00:00:00.000Z",
        runs: {
          tests: "2026-01-03T00:00:00.000Z",
          benchmarks: "2026-01-01T00:00:00.000Z",
          profiles: "2026-01-02T00:09:00.000Z",
        },
      }),
    ]);

    expect(merged).toEqual(
      meta({
        sha: "aaa",
        branch: "main",
        date: "2026-01-03T00:00:00.000Z",
        runs: {
          tests: "2026-01-03T00:00:00.000Z",
          benchmarks: "2026-01-02T00:00:00.000Z",
          profiles: "2026-01-02T00:09:00.000Z",
        },
      })
    );
  });
});

describe("mergeDirs", () => {
  const dirs: string[] = [];
  const folder = async (data: Record<string, unknown>) => {
    const dir = await mkdtemp(join(tmpdir(), "vitest-report-merge-"));
    dirs.push(dir);
    await mkdir(join(dir, "assets"));
    await Promise.all(
      Object.entries(data).map(([name, value]) =>
        writeFile(join(dir, name), typeof value === "string" ? value : JSON.stringify(value))
      )
    );
    return dir;
  };
  let pageDir: URL;
  beforeEach(async () => {
    const page = await folder({
      "index.html": "<title><!--vitest-report:title--></title><!--vitest-report:config-->",
      "report.js": "// page",
      "igan-banner.png": "banner",
      ...Object.fromEntries(
        ["grain", "fleck", "jaw-a", "jaw-b"].map((name) => [`assets/${name}.png`, name])
      ),
    });
    pageDir = pathToFileURL(`${page}/`);
  });
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  test("writes the merged data and the page into out, which may be one of the inputs", async () => {
    const site = await folder({
      "benchmarks.json": shard([bench("a.bench.ts", 1)]),
      "profiles.json": profiles(
        "2026-01-01T00:00:00.000Z",
        [["x:a", "own"]],
        [["a.bench.ts", ["0"]]]
      ),
    });
    const other = await folder({
      "benchmarks.json": shard([bench("b.bench.ts", 2)]),
      "profiles.json": profiles(
        "2026-01-01T00:00:00.000Z",
        [["x:b", "own"]],
        [["b.bench.ts", ["0"]]]
      ),
    });

    const kinds = await mergeDirs([site, other], site, () => {}, pageDir);

    expect(kinds).toEqual(["benchmarks", "profiles"]);
    expect((await read(site, "benchmarks.json")).files.map((file: FileEntry) => file.path)).toEqual(
      ["a.bench.ts", "b.bench.ts"]
    );
    const merged = (await read(site, "profiles.json")) as ProfilesReport;
    expect(merged.frames.map(([label]) => label)).toEqual(["x:a", "x:b"]);
    expect(await readFile(join(site, "index.html"), "utf8")).toContain("report-config");
    expect(await readFile(join(site, "report.js"), "utf8")).toBe("// page");
    await expect(readFile(join(site, "tests.json"))).rejects.toThrow(/ENOENT/);
  });

  test("a bad input fails without writing, and so do a missing folder and no data", async () => {
    const good = await folder({ "benchmarks.json": shard([bench("a.bench.ts", 1)]) });
    const malformed = await folder({ "benchmarks.json": "{nope" });
    const wrong = await folder({ "benchmarks.json": { schema: "vitest-report/tests" } });
    const empty = await folder({});
    const out = join(good, "out");

    await expect(mergeDirs([good, malformed], out, () => {})).rejects.toThrow(/not valid JSON/);
    await expect(mergeDirs([good, wrong], out, () => {})).rejects.toThrow(/schema/);
    await expect(mergeDirs([good, join(good, "nowhere")], out, () => {})).rejects.toThrow(
      MergeError
    );
    await expect(mergeDirs([empty], out, () => {})).rejects.toThrow(/none of the folders/);
    await expect(readFile(join(out, "index.html"))).rejects.toThrow(/ENOENT/);
  });

  test("keeps the first page's settings and logo", async () => {
    const site = await folder({ "benchmarks.json": shard([bench("a.bench.ts", 1)]) });
    const html = `<script type="application/json" id="report-config">${JSON.stringify({
      title: "mine",
      subject: null,
      logo: { src: "logo.png", alt: "m", href: null },
    })}</script>`;
    await writeFile(join(site, "index.html"), html);
    await writeFile(join(site, "logo.png"), "png");
    await mkdir(join(site, "x"));
    const out = join(site, "x");

    await mergeDirs([site], out, () => {}, pageDir);

    expect(await readFile(join(out, "index.html"), "utf8")).toContain('"title":"mine"');
    expect(await readFile(join(out, "logo.png"), "utf8")).toBe("png");
  });
});
