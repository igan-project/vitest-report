import { Window } from "happy-dom";
import { describe, expect, test } from "vitest";
import { drawBanner } from "../../src/banner/banner.js";
import { resolveOptions } from "../../src/options.js";
import { summarize } from "../../src/page/summary.js";
import type {
  BenchmarksReport,
  Meta,
  SizesReport,
  TestEntry,
  TestsReport,
} from "../../src/schema.js";

const pictures = { grain: "data:,g", fleck: "data:,f", "jaw-a": "data:,a", "jaw-b": "data:,b" };
const meta: Meta = {
  schema: "vitest-report/meta",
  version: 1,
  sha: "0123456789abcdef",
  date: "2026-01-01T00:00:00.000Z",
  runs: {},
  node: "v24.0.0",
  vitest: "5.0.0",
};
const testsOf = (names: string[], state: TestEntry["state"] = "passed"): TestsReport => ({
  schema: "vitest-report/tests",
  version: 1,
  date: meta.date,
  summary: { total: names.length, passed: 0, failed: 0, skipped: 0 },
  files: [
    {
      path: "a.test.ts",
      project: "",
      state: "passed",
      errors: [],
      tests: names.map((name) => ({ name, suites: [], state, errors: [] })),
    },
  ],
  unhandledErrors: [],
});
const sizes = { brotli: 6095, total: 14690 } as SizesReport;
const draw = (
  tests: TestsReport | null,
  size: SizesReport | null = null,
  title = "mine",
  accent = "#dd0055"
) => {
  const config = resolveOptions({ title, logo: false, theme: { accent } }, "/nowhere", {}).page;
  const summary = summarize({ config, tests, benchmarks: null, sizes: size });
  const svg = drawBanner(summary, config, meta, pictures);
  const doc = new new Window().DOMParser().parseFromString(svg, "image/svg+xml");
  return { svg, doc: doc as unknown as Document, summary };
};

const task = (name: string, hz: number) => ({
  name,
  hz,
  rme: 1,
  mean: 1,
  p99: 1,
  samples: 10,
  rank: 1,
});

describe("drawBanner", () => {
  test("is one picture that loads nothing, and says in words what it shows", () => {
    const { svg, doc, summary } = draw(testsOf(["a", "b"]), sizes);
    expect(summary.sentence).toBe("mine: 2 tests passed, 6.09 kB brotlied");
    expect(doc.querySelector("title")?.textContent).toBe(summary.sentence);
    expect(svg).not.toMatch(/<script|<foreignObject|@import|@font-face/i);
    for (const [, target] of svg.matchAll(/(?:href|src)="([^"]*)"/g))
      expect(target).toMatch(/^(data:|#)/);
  });

  test("leaves the size out when there is none", () => {
    expect(draw(testsOf(["a"])).svg).not.toContain("kB");
  });

  test("names the first failures and counts the rest", () => {
    const { doc, summary } = draw(testsOf(["日本", "б", "ي", "四", "五"], "failed"));
    expect(summary.sentence).toBe("mine: 5 to fix, 5 tests failed");
    const drawn = [...doc.querySelectorAll("text")].map((text) => text.textContent).join(" ");
    expect(drawn).toContain("日本");
    expect(drawn).not.toContain("四");
  });

  test("a name can hold anything", () => {
    const names = [
      `</text><script>alert("x")</script> & 日 ]]>`,
      "\u0000\u0007\u202E\uD800 語 \n",
      `${"long ".repeat(400)}語`,
    ];
    const { svg, doc } = draw(testsOf(names, "failed"), null, `<b>"&'`);
    expect(svg).not.toContain("<script");
    // oxlint-disable-next-line no-control-regex
    expect(svg).not.toMatch(/[\u0000-\u0008\u202A-\u202E]/);
    expect(svg).toBe(svg.toWellFormed());
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.querySelectorAll("script")).toHaveLength(0);
    expect(svg.length).toBeLessThan(150_000);
  });

  test("letters without an outline are escaped too", () => {
    // NOTE: A combined letter has no outline, so its `<` or `&` is written as text.
    const { svg, doc } = draw(testsOf(["\u8a9e<\u0301b>&\u0301amp;"], "failed"));
    expect(svg).not.toMatch(/<\u0301|&\u0301/);
    const drawn = [...doc.querySelectorAll("text")].map((text) => text.textContent).join("");
    expect(drawn).toContain("<\u0301");
    expect(drawn).toContain("&\u0301");
    expect(doc.querySelector("parsererror")).toBeNull();
  });

  test("the accent stays inside its attribute", () => {
    const { svg, doc } = draw(testsOf(["a"]), sizes, "mine", `red"/><script>alert(1)</script>`);
    expect(svg).not.toContain("<script");
    expect(doc.querySelectorAll("script")).toHaveLength(0);
    expect(doc.querySelector(".cut.size")?.getAttribute("fill")).toContain(`red"/>`);
  });

  test("says how many firsts are too close to call, in the sentence too", () => {
    const config = resolveOptions({ title: "mine", subject: "mine" }, "/nowhere", {}).page;
    const benchmarks: BenchmarksReport = {
      schema: "vitest-report/benchmarks",
      version: 1,
      date: meta.date,
      files: [
        {
          path: "a.bench.ts",
          project: "",
          state: "passed",
          errors: [],
          tests: [
            {
              name: "a",
              suites: [],
              state: "passed",
              errors: [],
              benchmarks: [{ name: "a", tasks: [task("mine", 101), task("other", 100)] }],
            },
          ],
        },
      ],
      unhandledErrors: [],
    };
    const summary = summarize({ config, tests: null, benchmarks, sizes: null });
    expect(summary.sentence).toBe("mine: first in 1 of 1 benchmark, 1 too close to call");
    const without = { ...summary, benchmarks: { ...summary.benchmarks, close: 0 } };
    expect(drawBanner(summary, config, meta, pictures).length).toBeGreaterThan(
      drawBanner(without, config, meta, pictures).length
    );
  });

  test("joined emoji stay whole", () => {
    expect(draw(testsOf(["\u{1F469}\u200D\u{1F467}"], "failed")).svg).toContain(
      "\u{1F469}\u200D\u{1F467}"
    );
  });

  test("a run without any results still has one", () => {
    expect(draw(null).summary.sentence).toBe("mine: no results");
    expect(draw(null).svg).toMatch(/^<svg/);
  });
});
