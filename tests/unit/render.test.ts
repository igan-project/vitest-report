import { readFileSync } from "node:fs";
import { Element as HappyElement, Window } from "happy-dom";
import { describe, expect, test, vi } from "vitest";
import { resolveOptions } from "../../src/options.js";
import { flameTree, render, type ReportData } from "../../src/page/report.js";
import type {
  BenchmarkTask,
  BenchmarksReport,
  Meta,
  ProfilesReport,
  SizesReport,
  TestsReport,
} from "../../src/schema.js";
import { renderTemplate } from "../../src/site.js";

const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8")) as T;
const template = readFileSync(new URL("../../src/page/index.html", import.meta.url), "utf8");

const XSS = `<img src=x onerror="alert(1)">`;

const page = (
  data: Omit<ReportData, "config">,
  options: Parameters<typeof resolveOptions>[0] = {},
  url = "http://localhost/"
) => {
  const config = resolveOptions({ subject: "yugajs", ...options }, "/nowhere", {}).page;
  const window = new Window({ url });
  const html = renderTemplate(template, config)
    // NOTE: The test renders directly, without loading report.js or the fonts.
    .replace(/<script type="module"[^>]*><\/script>/, "")
    .replace(/<link[^>]*>/g, "");
  window.document.write(html);
  const document = window.document as unknown as Document;
  const view = render(document, { config, ...data });
  return { document, config, window, view };
};

const reference = {
  meta: read<Meta>("reference/meta.json"),
  tests: read<TestsReport>("reference/tests.json"),
  benchmarks: read<BenchmarksReport>("reference/benchmarks.json"),
  sizes: read<SizesReport>("reference/sizes.json"),
};

/**
 * A benchmark of `yugajs` against `other`, fastest first like the reporter writes it.
 */
const versus = (name: string, own: number, other: number) => ({
  name: `Scenario > ${name}`,
  tasks: [
    { name: "yugajs", hz: own, rme: 1, mean: 1, p99: 1, samples: 10, rank: 1 },
    { name: "other", hz: other, rme: 1, mean: 1, p99: 1, samples: 10, rank: 2 },
  ].toSorted((a, b) => b.hz - a.hz),
});

/**
 * Each task's total time per operation in microseconds, so the numbers read as times.
 */
const withBaseline = (
  name: string,
  baseline: number | null,
  own: number,
  other: number,
  errors: { own?: number; floor?: number } = {}
) => ({
  name: `Scenario > ${name}`,
  tasks: [
    ...(baseline === null ? [] : [["baseline", baseline] as [string, number]]),
    ["yugajs", own] as [string, number],
    ["other", other] as [string, number],
  ]
    .map(([task, micros]) => ({
      name: task,
      hz: 1e6 / micros,
      rme:
        task === "yugajs" ? (errors.own ?? 0.1) : task === "baseline" ? (errors.floor ?? 0.1) : 0.1,
      mean: micros / 1e3,
      p99: micros / 1e3,
      samples: 10,
      rank: 1,
    }))
    .toSorted((a, b) => b.hz - a.hz),
});

const cardsWith = (
  options: Parameters<typeof resolveOptions>[0],
  ...scenarios: ReturnType<typeof withBaseline>[]
) => {
  const benchmarks: BenchmarksReport = {
    schema: "vitest-report/benchmarks",
    version: 1,
    date: "2026-01-01T00:00:00.000Z",
    files: [
      {
        path: "bench/a.bench.ts",
        project: "",
        state: "passed",
        errors: [],
        tests: scenarios.map((scenario) => ({
          name: scenario.name,
          suites: ["Scenario"],
          state: "passed" as const,
          errors: [],
          benchmarks: [scenario],
        })),
      },
    ],
    unhandledErrors: [],
  };
  return page({ meta: null, tests: null, benchmarks, sizes: null }, options).document;
};

/**
 * With the `floor` option set to the task named `baseline`.
 */
const cardsOf = (...scenarios: ReturnType<typeof withBaseline>[]) =>
  cardsWith({ floor: "baseline" }, ...scenarios);

// NOTE: Holds a `toggle` back before it reaches its section.
const drop = (event: Event) => event.stopImmediatePropagation();

describe("the report page", () => {
  const { document } = page(reference, {
    title: "yugajs",
    repository: "https://github.com/igan-project/yuga",
  });
  const text = (selector: string) =>
    document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();

  test("has a headline sentence for tests, benchmarks and size", () => {
    expect(text("#title")).toBe("yugajs");
    expect(text("#verdict")).toMatch(
      /^First in \d+ of \d+ benchmarks\. [\d,]+ tests passed\. \d+\.\d\d kB brotlied\.$/
    );
  });

  test("shows the run and the links", () => {
    expect(text("#run")).toMatch(/^Commit 4b9561f on main .*, .* UTC$/);
    expect(text("footer .data p")).toMatch(/^Node v\d+.*, Vitest 5\.0\.3$/);
    expect(document.querySelector("#run a")?.getAttribute("href")).toBe(
      `https://github.com/igan-project/yuga/commit/${reference.meta.sha}`
    );
    expect([...document.querySelectorAll("#links a")].map((link) => link.textContent)).toEqual([
      "tests.json",
      "benchmarks.json",
      "sizes.json",
      "Source",
    ]);
  });

  test("draws one row per test file, which lists every test once it's opened", () => {
    const rows = [...document.querySelectorAll<HTMLDetailsElement>("#tests .file")];
    expect(rows).toHaveLength(reference.tests.files.length);
    expect(document.querySelectorAll("#tests .file li")).toHaveLength(0);
    for (const row of rows) {
      row.open = true;
      row.dispatchEvent(new document.defaultView!.Event("toggle"));
    }
    const names = [...document.querySelectorAll("#tests .file li > :first-child")];
    expect(names.map((name) => name.textContent)).toEqual(
      reference.tests.files.flatMap((entry) =>
        entry.tests.map((each) => [...each.suites, each.name].join(" › "))
      )
    );
    for (const row of rows) row.open = false;
    expect(document.querySelector("#test-failures")).toBeNull();
  });

  test("groups the test files into collapsed folders by their relative path", () => {
    const folders = [...document.querySelectorAll("#tests details.fold[data-folder]")];
    expect(folders).toHaveLength(1);
    expect((folders[0] as HTMLDetailsElement).open).toBe(false);
    // NOTE: "tests" only holds "unit", so the two join.
    expect(folders[0]?.querySelector("summary .folder-name")?.textContent).toBe("tests/unit/");
    expect(folders[0]?.querySelectorAll(".folder-body > .file")).toHaveLength(3);
    expect(text("#tests .folder-body .file .name")).toBe("api.test.ts");
    expect(document.querySelector("#tests .file .name")?.getAttribute("title")).toBe(
      "tests/unit/api.test.ts"
    );
  });

  test("renders one benchmark area per top-level describe with a card per scenario", () => {
    const scenarios = reference.benchmarks.files.flatMap((file) =>
      file.tests.flatMap((entry) => entry.benchmarks)
    );
    expect(document.querySelectorAll("#bench-body .card")).toHaveLength(scenarios.length);
    const card = document.querySelector("#bench-body .card")!;
    const rates = [...card.querySelectorAll(".bars li")].map((row) =>
      row.querySelector(".bar-line i")!.getAttribute("style")
    );
    expect(rates[0]).toBe("width: 100.0%");
    expect(card.querySelectorAll("li.subject")).toHaveLength(1);
    expect(card.querySelector(".ratio")?.textContent).toMatch(
      /^\d+(\.\d)?× (faster|slower) than \w+$/
    );
  });

  test("shows the benchmarks section", () => {
    expect((document.getElementById("benchmarks") as HTMLElement).hidden).toBe(false);
  });

  test("benchmark sections render collapsed, with a title and a summary line", () => {
    const areas = [...document.querySelectorAll("#bench-body details.area")];
    expect(areas.length).toBeGreaterThan(1);
    for (const area of areas) {
      expect((area as HTMLDetailsElement).open).toBe(false);
      expect(area.querySelector("summary h3")?.textContent).toBeTruthy();
      expect(area.querySelector("summary .area-summary")?.textContent).toBeTruthy();
    }
    expect(text("#bench-body summary .area-summary")).toMatch(/^\d+\/\d+$/);
    expect(document.querySelector("label:has(#filter)")?.textContent.trim()).toBe(
      "Find a benchmark"
    );
  });

  test("a section opened by find-in-page stays open after a search, one the search opened closes", () => {
    const filter = document.getElementById("filter") as HTMLInputElement;
    const Event = document.defaultView!.Event;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new Event("input"));
    };
    const areas = [...document.querySelectorAll<HTMLDetailsElement>("#bench-body details.area")];
    const found = areas[0]!;
    // Find-in-page opens a section without a click, the browser only fires `toggle` (happy-dom
    // fires it on its own when `open` changes).
    found.open = true;
    type("YUGAJS");
    expect(areas.every((area) => area.open)).toBe(true);
    type("");
    expect(areas.filter((area) => area.open)).toEqual([found]);
    found.open = false;
  });

  test("a search puts the sections back as they were when it started, whatever `toggle`s fire", () => {
    const win = document.defaultView!;
    const filter = document.getElementById("filter") as HTMLInputElement;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new win.Event("input"));
    };
    const areas = [...document.querySelectorAll<HTMLDetailsElement>("#bench-body details.area")];
    const [first, second] = [areas[0]!, areas[1]!];
    // NOTE: No `toggle` reaches a section, as in a browser that merges them or fires them late.
    document.addEventListener("toggle", drop, true);
    first.open = true;
    type("YUGAJS");
    // The reader closes one the search opened; clearing still restores the state before the search.
    second.open = false;
    type("NO MATCH AT ALL");
    type("");
    expect(first.open).toBe(true);
    expect(second.open).toBe(false);
    expect(areas.slice(1).every((area) => !area.open)).toBe(true);
    document.removeEventListener("toggle", drop, true);
    first.open = false;
  });

  test("the reader's own clicks on a section during a search are kept when it's cleared", () => {
    const win = document.defaultView!;
    const filter = document.getElementById("filter") as HTMLInputElement;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new win.Event("input"));
    };
    const areas = [...document.querySelectorAll<HTMLDetailsElement>("#bench-body details.area")];
    const first = areas[0]!;
    first.open = true;
    type("YUGAJS");
    expect(first.open).toBe(true);
    first.querySelector<HTMLElement>(":scope > summary")!.click();
    expect(first.open).toBe(false);
    type("");
    expect(first.open).toBe(false);
  });

  test("searching opens matching sections, hides the rest and restores them when cleared", () => {
    const filter = document.getElementById("filter") as HTMLInputElement;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new document.defaultView!.Event("input"));
    };
    const areas = [...document.querySelectorAll<HTMLDetailsElement>("#bench-body details.area")];
    const verdict = document.getElementById("verdict")!.textContent;
    // NOTE: Its last scenario has a name no other section has.
    const last = areas.find((area) => area.querySelector("h3")?.textContent === "Display")!;
    const scenario = last.querySelector(".card:last-child h4")!.textContent!;
    const none = document.getElementById("bench-none") as HTMLElement;

    // A section the reader opened by hand stays open once the search is cleared.
    const mine = areas.find((area) => area !== last)!;
    mine.open = true;

    type(scenario.toUpperCase());
    expect(last.open).toBe(true);
    expect(last.hidden).toBe(false);
    const visible = [...last.querySelectorAll<HTMLElement>(".card")].filter((card) => !card.hidden);
    expect(visible.map((card) => card.querySelector("h4")?.textContent)).toContain(scenario);
    expect(areas.filter((area) => area.hidden)).toHaveLength(areas.length - 1);
    expect(mine.hidden).toBe(true);
    expect(none.hidden).toBe(true);
    expect(document.getElementById("verdict")!.textContent).toBe(verdict);

    // A library (task) name and a section name match too.
    type("YUGAJS");
    expect(areas.every((area) => !area.hidden && area.open)).toBe(true);
    type(last.querySelector("summary h3")!.textContent!.toLowerCase());
    expect(last.open && !last.hidden).toBe(true);

    type("no such benchmark");
    expect(areas.every((area) => area.hidden)).toBe(true);
    expect(none.hidden).toBe(false);
    expect(none.textContent).toBe("No benchmarks match.");

    type("");
    expect(none.hidden).toBe(true);
    expect(document.querySelectorAll("#bench-body [hidden]")).toHaveLength(0);
    expect(mine.open).toBe(true);
    expect(areas.filter((area) => area.open)).toEqual([mine]);
    mine.open = false;
  });

  test("shows the size section beside the tests, with a row per file", () => {
    expect((document.getElementById("size") as HTMLElement).hidden).toBe(false);
    expect(document.getElementById("two")?.classList.contains("split")).toBe(true);
    expect(document.querySelectorAll("#size-body tbody tr")).toHaveLength(
      reference.sizes.files.length
    );
    expect(text("#size-body .sub")).toBe("5.89 kB minified and brotlied, 14.66 kB minified.");
  });

  test("ends with the igan banner footer", () => {
    expect(document.querySelector("footer img")?.getAttribute("src")).toBe("igan-banner.png");
    expect(document.querySelector("footer a")?.getAttribute("href")).toBe(
      "https://github.com/igan-project"
    );
  });
});

describe("escaping", () => {
  const tests: TestsReport = {
    schema: "vitest-report/tests",
    version: 1,
    date: "2026-01-01T00:00:00.000Z",
    summary: { total: 2, passed: 1, failed: 1, skipped: 0 },
    files: [
      {
        path: `tests/${XSS}.test.ts`,
        project: "",
        state: "failed",
        errors: [],
        tests: [
          { name: XSS, suites: [XSS], state: "passed", errors: [] },
          { name: "fails", suites: [], state: "failed", errors: [`Error: ${XSS}`] },
        ],
      },
      { path: "tests/broken.test.ts", project: "", state: "failed", errors: [XSS], tests: [] },
    ],
    unhandledErrors: [XSS],
  };
  const benchmarks: BenchmarksReport = {
    schema: "vitest-report/benchmarks",
    version: 1,
    date: "2026-01-01T00:00:00.000Z",
    files: [
      {
        path: "bench/a.bench.ts",
        project: "",
        state: "failed",
        errors: [],
        tests: [
          {
            name: XSS,
            suites: [XSS],
            state: "passed",
            errors: [],
            benchmarks: [
              {
                name: `${XSS} > ${XSS}`,
                tasks: [
                  { name: XSS, hz: 100, rme: 1, mean: 10, p99: 20, samples: 10, rank: 1 },
                  { name: "other", hz: 50, rme: 1, mean: 20, p99: 40, samples: 10, rank: 2 },
                ],
              },
            ],
          },
          { name: "throws", suites: [XSS], state: "failed", errors: [XSS], benchmarks: [] },
        ],
      },
    ],
    unhandledErrors: [],
  };
  const sizes: SizesReport = {
    schema: "vitest-report/sizes",
    version: 1,
    bundle: XSS,
    total: 100,
    brotli: 50,
    files: [[XSS, [[XSS, 100]]]],
  };
  const { document } = page(
    { meta: { ...reference.meta, branch: XSS, sha: `"><b>` }, tests, benchmarks, sizes },
    {
      title: XSS,
      subject: XSS,
      footer: XSS,
      links: [{ label: XSS, href: "https://example.com/?q=<x>" }],
      repository: "https://example.com",
    }
  );

  test("never turns data into markup", () => {
    expect(document.querySelectorAll("img[onerror]")).toHaveLength(0);
    // NOTE: The data's own markup is bold and italic text, the page's own bold text never holds it.
    for (const own of document.querySelectorAll("b"))
      expect(own.textContent).not.toContain("onerror");
    expect(document.body.innerHTML).toContain("&lt;img src=x onerror=");
    // NOTE: Whole again in the attributes too, a quote in a name ends none early.
    expect(document.querySelector<HTMLElement>(".bars .subject")?.dataset["task"]).toBe(XSS);
  });

  test("still lists the failures, the broken file and the broken benchmark", () => {
    expect(document.querySelectorAll("#test-failures li")).toHaveLength(3);
    expect(document.querySelectorAll("#failed-benchmarks li")).toHaveLength(1);
    expect(document.querySelector("#verdict")?.textContent).toMatch(
      /^1 test failed, 1 file didn't load, 1 error outside tests, 1 benchmark failed\. 1 test passed\.$/
    );
    expect(document.title).toBe(`${XSS} reports`);
  });

  test("puts the title in the template escaped", () => {
    const config = resolveOptions({ title: XSS }, "/nowhere", {}).page;
    const html = renderTemplate(template, config);
    expect(html).not.toContain(XSS);
    expect(html).toContain("&#60;img src=x onerror=&#34;alert(1)&#34;&#62;");
    expect(html).not.toMatch(/<\/script><img/);
  });

  test("puts replacement patterns ($', $`, $&, $1) in the template literally", () => {
    const text = "a $' b $` c $& d $1 e $$ f";
    const options = {
      title: text,
      footer: text,
      descriptions: { tests: text, benchmarks: text, size: text },
      links: [{ label: text, href: "https://example.com/" }],
    };
    const config = resolveOptions(options, "/nowhere", {}).page;
    const html = renderTemplate(template, config);
    const escaped = "a $&#39; b $` c $&#38; d $1 e $$ f";
    expect(html).toContain(`<title>${escaped} reports</title>`);
    expect(html).toContain(`<span class="title" id="title">${escaped}</span>`);
    expect(html).not.toContain("<!--vitest-report:");
    const json = html.match(/<script type="application\/json" id="report-config">(.*?)<\/script>/);
    expect(JSON.parse(json![1]!)).toEqual(config);

    const doc = page({ meta: null, tests: null, benchmarks: null, sizes: null }, options).document;
    expect(doc.title).toBe(`${text} reports`);
    expect(doc.getElementById("title")?.textContent).toBe(text);
    expect(doc.querySelector("footer p")?.textContent).toBe(text);
    expect(doc.getElementById("tests-lede")?.textContent).toBe(text);
    expect(doc.querySelector("#links a")?.textContent).toBe(text);
  });
});

describe("the logos", () => {
  const empty = { meta: null, tests: null, benchmarks: null, sizes: null };

  test("the tab's icon is a whole picture in the page itself", () => {
    const [, icon] = template.match(/<link\s+rel="icon"[^>]*href="data:image\/svg\+xml,([^"]*)"/)!;
    // NOTE: A raw `#` would end the address there, and the picture with it.
    expect(icon).not.toMatch(/[#<>]/);
    expect(decodeURIComponent(icon!)).toMatch(/^<svg xmlns='[^']+' viewBox='0 0 16 16'>.*<\/svg>$/);
  });

  test("a project's own logo is in the footer, the bar keeps vitest-report's", () => {
    const { document } = page(empty, { title: "acme", logo: "brand/acme.svg" });
    expect(document.querySelector("footer img")?.getAttribute("src")).toBe("logo.svg");
    expect(document.querySelector("footer img")?.getAttribute("alt")).toBe("acme");
    expect(document.querySelectorAll(".brand img")).toHaveLength(0);
    expect(document.querySelector(".brand")?.textContent?.trim()).toBe("vitest-report");
    // NOTE: Decoration beside the name, so a screen reader reads the name only.
    expect(document.querySelector(".brand .logo")?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("partial reports", () => {
  test("a benchmark-only report says the tests are missing and hides the size section", () => {
    const { document } = page({
      meta: null,
      tests: null,
      benchmarks: reference.benchmarks,
      sizes: null,
    });
    expect(document.querySelector("#tests-body .empty")?.textContent).toMatch(
      /No test results yet/
    );
    expect((document.getElementById("size") as HTMLElement).hidden).toBe(true);
    expect(document.getElementById("two")?.classList.contains("split")).toBe(false);
  });

  test("without a subject, cards say which library leads", () => {
    const { document } = page(
      { meta: null, tests: null, benchmarks: reference.benchmarks, sizes: null },
      { subject: false }
    );
    expect(document.querySelectorAll("li.subject")).toHaveLength(0);
    expect(document.querySelector(".card .ratio")?.textContent).toMatch(
      /^\w+ leads, [\d.]+× ahead of \w+$/
    );
    expect(document.querySelector("#verdict")?.textContent).toMatch(/^\d+ benchmarks\.$/);
  });

  test("a gap that rounds to 1.0× is neutral, not a loss", () => {
    const benchmarks: BenchmarksReport = {
      schema: "vitest-report/benchmarks",
      version: 1,
      date: "2026-01-01T00:00:00.000Z",
      files: [
        {
          path: "bench/a.bench.ts",
          project: "",
          state: "passed",
          errors: [],
          tests: (
            [
              ["slightly slower", 98, 100],
              ["slightly faster", 104, 100],
              ["faster", 150, 100],
              ["slower", 50, 100],
            ] as const
          ).map(([name, own, other]) => ({
            name,
            suites: ["Scenario"],
            state: "passed" as const,
            errors: [],
            benchmarks: [versus(name, own, other)],
          })),
        },
      ],
      unhandledErrors: [],
    };
    const { document } = page({ meta: null, tests: null, benchmarks, sizes: null });
    const ratios = [...document.querySelectorAll(".card .ratio")].map((ratio) => [
      ratio.className,
      ratio.textContent,
    ]);

    expect(ratios).toEqual([
      ["ratio even", "Too close to call with other"],
      ["ratio even", "Too close to call with other"],
      ["ratio ahead", "1.5× faster than other"],
      ["ratio behind", "2.0× slower than other"],
    ]);
  });

  describe("a scenario with a baseline task", () => {
    test("compares net times per operation, not totals", () => {
      // NOTE: 1100 µs against 1150 µs is a tie, 100 µs against 150 µs net of a 1000 µs floor is 1.5×.
      const document = cardsOf(withBaseline("net", 1000, 1100, 1150));
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "1.5× faster than other, net of the harness floor"
      );
      expect(document.querySelector(".card .ratio")?.className).toBe("ratio ahead");
    });

    test("without the floor option a task named baseline is an ordinary task", () => {
      const document = cardsWith({}, withBaseline("off", 1000, 1100, 1150));
      expect(document.querySelector(".card .ratio")?.textContent).toBe("1.1× slower than baseline");
      expect(document.querySelector(".card li.floor")).toBeNull();
      expect(
        [...document.querySelectorAll(".card .lib")].map((lib) => lib.getAttribute("title"))
      ).toEqual(["baseline", "yugajs", "other"]);
      const wide = cardsWith({}, withBaseline("off", 1000, 1100, 2000));
      expect(wide.querySelector(".card .ratio")?.textContent).toBe("1.1× slower than baseline");
      expect(wide.querySelector("li.best")?.getAttribute("data-task")).toBe("baseline");
    });

    test("another floor name leaves a task named baseline alone", () => {
      const document = cardsWith({ floor: "empty" }, withBaseline("named", 1000, 1100, 1150));
      expect(document.querySelector(".card .ratio")?.textContent).toBe("1.1× slower than baseline");
    });

    test("the floor option names the task, whatever it is called", () => {
      const scenario = withBaseline("renamed", 1000, 1100, 1150);
      scenario.tasks.find((task) => task.name === "baseline")!.name = "empty";
      const document = cardsWith({ floor: "empty" }, scenario);
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "1.5× faster than other, net of the harness floor"
      );
      expect(document.querySelector(".card li.floor")?.getAttribute("data-task")).toBe("empty");
    });

    test("without the baseline the same totals are a tie", () => {
      const document = cardsOf(withBaseline("raw", null, 1100, 1150));
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "Too close to call with other"
      );
    });

    test("a slower subject is reported as slower by net time", () => {
      const document = cardsOf(withBaseline("slow", 1000, 1300, 1100));
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "3.0× slower than other, net of the harness floor"
      );
    });

    test("tasks all within noise of the baseline are at the harness floor", () => {
      // NOTE: Net 5 µs and 8 µs of a 1000 µs floor, under the 2% noise (20 µs).
      const document = cardsOf(withBaseline("floor", 1000, 1005, 1008));
      const ratio = document.querySelector(".card .ratio")!;
      expect(ratio.textContent).toBe("At the harness floor");
      expect(ratio.className).toBe("ratio even");
    });

    test("a task faster than the baseline is clamped, not infinite or negative", () => {
      const document = cardsOf(withBaseline("clamped", 1000, 990, 1500));
      // NOTE: yugajs's net time clamps to the 20 µs noise, other's is 500 µs.
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "at least 25× faster than other, net of the harness floor"
      );
    });

    test("a clamp by a noisy floor is a lower bound too, not an exact factor", () => {
      // NOTE: Floor error 500 µs: yugajs's 100 µs net clamps to about 501 µs, other's 1000 µs net does not.
      const document = cardsOf(withBaseline("noisy floor", 1000, 1100, 2000, { floor: 50 }));
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "at least 2.0× faster than other, net of the harness floor"
      );
    });

    test("without a subject, a clamped leader is a lower bound", () => {
      const document = cardsWith(
        { subject: false, floor: "baseline" },
        withBaseline("lead", 1000, 990, 1500)
      );
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "yugajs leads, at least 25× ahead of other, net of the harness floor"
      );
    });

    test("the baseline is labeled, never the rival, and never counted", () => {
      const document = cardsOf(
        withBaseline("net", 1000, 1100, 1150),
        withBaseline("floor", 1000, 1005, 1008)
      );
      const rows = [...document.querySelectorAll(".card")[0]!.querySelectorAll(".bars li")];
      expect(rows.map((row) => row.querySelector(".lib")?.textContent)).toEqual([
        "baseline (harness floor)",
        "yugajs",
        "other",
      ]);
      expect(rows[0]?.classList.contains("floor")).toBe(true);
      expect(document.querySelector("#verdict")?.textContent).toBe("First in 1 of 1 benchmark.");
    });

    test("a slow baseline is never a contender, so the others compare by hz", () => {
      // NOTE: A task named by the option that is slower than the others must not turn their net
      // times negative, nor be ranked against them.
      const document = cardsOf(withBaseline("slow baseline", 2000, 1000, 1100));
      const ratio = document.querySelector(".card .ratio")!;
      expect(ratio.textContent).toBe("1.1× faster than other");
      const rows = [...document.querySelectorAll(".card .bars li")];
      expect(rows.map((row) => row.querySelector(".lib")?.textContent)).toEqual([
        "yugajs",
        "other",
        "baseline (harness floor)",
      ]);
      expect(rows[2]?.classList.contains("floor")).toBe(true);
      expect(rows[2]?.classList.contains("best")).toBe(false);
      expect(rows[0]?.classList.contains("best")).toBe(true);
      expect(rows[2]?.querySelector(".bar-line i")?.getAttribute("style")).toContain("0.0%");
    });

    test("a baseline that a library beats is not ranked against it", () => {
      // NOTE: Beyond the noise of the floor, the baseline is not usable as one, and it is still
      // not a contender: yugajs is not "slower than baseline", and the verdict is about the other.
      const document = cardsOf(withBaseline("beaten", 1000, 900, 1500));
      expect(document.querySelector(".card .ratio")?.textContent).toBe("1.7× faster than other");
      expect(document.querySelector(".card li.best")?.getAttribute("data-task")).toBe("yugajs");
      expect(document.body.textContent).not.toContain("than baseline");
      const lead = cardsWith(
        { subject: false, floor: "baseline" },
        withBaseline("beaten without subject", 1000, 900, 1500)
      );
      expect(lead.querySelector(".card .ratio")?.textContent).toBe(
        "yugajs leads, 1.7× ahead of other"
      );
    });

    test("a baseline that a library beats is not counted in the area summary", () => {
      const document = cardsOf(withBaseline("beaten", 1000, 900, 1500));
      expect(document.querySelector(".area-summary")?.textContent).toBe("1/1");
    });

    test("a baseline within noise of the fastest is still the floor", () => {
      const document = cardsOf(withBaseline("tied", 1000, 990, 1030));
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "Too close to call with other, net of the harness floor"
      );
      expect(document.querySelector(".card li.floor")).not.toBeNull();
    });

    test("a noisy subject is not reported as a big factor from net times", () => {
      // NOTE: Net 30 µs ±309 µs against 100 µs is noise, not "3.3× faster".
      const document = cardsOf(withBaseline("noisy", 1000, 1030, 1100, { own: 30 }));
      const text = document.querySelector(".card .ratio")?.textContent;
      expect(text).not.toContain("3.3×");
      expect(text).toBe("Too close to call with other, net of the harness floor");
      expect(document.querySelector(".card .ratio")?.className).toBe("ratio even");
    });

    test("a noisy subject within the floor's noise is at the harness floor", () => {
      const document = cardsOf(withBaseline("noisy floor", 1000, 1100, 1005, { own: 30 }));
      expect(document.querySelector(".card .ratio")?.textContent).toBe("At the harness floor");
    });

    test("a noisy baseline does not make two clearly different tasks a tie", () => {
      // NOTE: The baseline's 500 µs error cancels out of the difference of the net times.
      const scenario = withBaseline("noisy baseline", 1000, 1100, 2000);
      scenario.tasks.find((task) => task.name === "baseline")!.rme = 50;
      const document = cardsOf(scenario);
      const text = document.querySelector(".card .ratio")?.textContent;
      expect(text).not.toContain("About as fast");
      expect(text).toContain("net of the harness floor");
    });

    test("without a subject, the lead is net of the floor and ties read as ties", () => {
      const lead = cardsWith(
        { subject: false, floor: "baseline" },
        withBaseline("a", 1000, 1100, 1300)
      );
      expect(lead.querySelector(".card .ratio")?.textContent).toBe(
        "yugajs leads, 3.0× ahead of other, net of the harness floor"
      );
      const tie = cardsWith(
        { subject: false, floor: "baseline" },
        withBaseline("b", 1000, 1100, 1101)
      );
      expect(tie.querySelector(".card .ratio")?.textContent).toBe(
        "yugajs and other are too close to call, net of the harness floor"
      );
    });

    test("the verdict counts a noise tie like the old tie, by which side is ahead", () => {
      const document = cardsOf(
        withBaseline("tie ahead", 1000, 1100, 1101),
        withBaseline("tie behind", 1000, 1101, 1100),
        withBaseline("lead", 1000, 1100, 1500),
        withBaseline("loss", 1000, 1500, 1100)
      );
      const ratios = [...document.querySelectorAll(".card .ratio")].map((r) => r.className);
      expect(ratios).toEqual(["ratio even", "ratio even", "ratio ahead", "ratio behind"]);
      expect(document.querySelector("#verdict")?.textContent).toBe("First in 2 of 4 benchmarks.");
    });

    test("a noisy faster task is never ordered behind a quiet slower one by the clamp", () => {
      // NOTE: yugajs clamps to its 298 µs noise, other nets 100 µs. The clamp stops at other's net.
      const document = cardsOf(withBaseline("noisy", 1000, 990, 1100, { own: 30 }));
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "Too close to call with other, net of the harness floor"
      );
      expect(document.querySelector("#verdict")?.textContent).toBe("First in 1 of 1 benchmark.");
      expect(document.querySelector(".card li.best")?.getAttribute("data-task")).toBe("yugajs");
      const widths = [...document.querySelectorAll(".card .bar-line i")].map((bar) =>
        bar.getAttribute("style")
      );
      expect(widths).toEqual(["width: 100.0%", "width: 0.0%", "width: 100.0%"]);
    });

    test("a broken contender is left out, never NaN", () => {
      const scenario = withBaseline("broken", 1000, 1100, 1500);
      scenario.tasks.push({ ...scenario.tasks[0]!, name: "zero", hz: 0, rme: 0 });
      scenario.tasks.push({ ...scenario.tasks[0]!, name: "nan", hz: 1000, rme: Number.NaN });
      scenario.tasks.push({ ...scenario.tasks[0]!, name: "inf", hz: Number.POSITIVE_INFINITY });
      const document = cardsOf(scenario);
      // NOTE: The raw rate column still prints what the data holds, the comparison never does.
      const texts = [...document.querySelectorAll(".card .ratio, .card .lib")].flatMap((node) => [
        node.textContent,
        node.getAttribute("title"),
      ]);
      expect(texts.join("|")).not.toMatch(/NaN|Infinity/);
      expect(document.querySelector(".card .ratio")?.textContent).toBe(
        "5.0× faster than other, net of the harness floor"
      );
    });

    test("the floor row is never best, the fastest net contender is, and bars scale by net", () => {
      const document = cardsOf(withBaseline("bars", 1000, 1100, 1300));
      const rows = [...document.querySelectorAll(".card .bars li")];
      const bySpeed = (name: string) => rows.find((row) => row.getAttribute("data-task") === name)!;
      expect(bySpeed("baseline").classList.contains("best")).toBe(false);
      expect(bySpeed("yugajs").classList.contains("best")).toBe(true);
      expect(bySpeed("other").classList.contains("best")).toBe(false);
      const width = (name: string) => bySpeed(name).querySelector("i")!.getAttribute("style");
      expect(width("baseline")).toBe("width: 0.0%");
      expect(width("yugajs")).toBe("width: 100.0%");
      expect(width("other")).toBe("width: 33.3%");
    });

    test("the lib title keeps the full name and the net time per operation", () => {
      const document = cardsOf(
        withBaseline("title", 1000, 1100, 1300),
        withBaseline("floor", 1000, 1005, 1300)
      );
      const cards = [...document.querySelectorAll(".card")];
      const title = (card: number, name: string) =>
        cards[card]!.querySelector(`li[data-task="${name}"] .lib`)?.getAttribute("title");
      expect(title(0, "yugajs")).toBe("yugajs: 100000.0 ns net per operation");
      expect(title(1, "yugajs")).toBe("yugajs: ≤ 20000.0 ns net per operation");
      expect(title(0, "baseline")).toBe("baseline (harness floor)");
    });

    test("a baseline alone, or with a non-finite rate, leaves the scenario unchanged", () => {
      const alone = withBaseline("alone", 1000, 1100, 1150);
      alone.tasks = alone.tasks.filter((task) => task.name === "baseline");
      expect(cardsOf(alone).querySelector(".card .ratio")?.textContent).toBe("Single benchmark");

      const broken = withBaseline("broken", 1000, 1100, 1150);
      broken.tasks.find((task) => task.name === "baseline")!.hz = 0;
      expect(cardsOf(broken).querySelector(".card .ratio")?.textContent).toBe(
        "Too close to call with other"
      );
    });
  });

  test("a test-only report hides the benchmarks section", () => {
    const { document } = page({
      meta: null,
      tests: reference.tests,
      benchmarks: null,
      sizes: null,
    });
    expect((document.getElementById("benchmarks") as HTMLElement).hidden).toBe(true);
    expect(document.querySelector("#verdict")?.textContent).not.toMatch(/benchmark/);
  });

  test("a benchmark report without results hides the section, failures still show it", () => {
    const empty = renderData({ benchmarks: benchmarksReport([], []) });
    expect((empty.getElementById("benchmarks") as HTMLElement).hidden).toBe(true);
    const failed = renderData({ benchmarks: benchmarksReport([], ["Error: boom"]) });
    expect((failed.getElementById("benchmarks") as HTMLElement).hidden).toBe(true);
    expect(failed.querySelector("#top #failed-benchmarks")).not.toBeNull();
  });

  test("an empty report says so", () => {
    const { document } = page(
      { meta: null, tests: null, benchmarks: null, sizes: null },
      { logo: false }
    );
    expect(document.querySelector("#verdict")?.textContent).toBe(
      "No results were published for this run."
    );
    expect(document.querySelector("footer img")).toBeNull();
  });
});

const fileOf = (path: string, errors: string[], tests: TestsReport["files"][number]["tests"]) => ({
  path,
  project: "",
  state: "failed" as const,
  errors,
  tests,
});
const passing = (name: string) => ({ name, suites: [], state: "passed" as const, errors: [] });
const testsReport = (files: TestsReport["files"], unhandledErrors: string[]): TestsReport => ({
  schema: "vitest-report/tests",
  version: 1,
  date: "2026-01-01T00:00:00.000Z",
  summary: { total: 0, passed: 0, failed: 0, skipped: 0 },
  files,
  unhandledErrors,
});
const benchmarksReport = (
  files: BenchmarksReport["files"],
  unhandledErrors: string[]
): BenchmarksReport => ({
  schema: "vitest-report/benchmarks",
  version: 1,
  date: "2026-01-01T00:00:00.000Z",
  files,
  unhandledErrors,
});
const renderData = (data: Partial<Omit<ReportData, "config">>) =>
  page({ meta: null, tests: null, benchmarks: null, sizes: null, ...data }).document;
const textOf = (doc: Document, selector: string) =>
  doc.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();

const file = (path: string, state: "passed" | "failed" = "passed", project = "") => ({
  path,
  project,
  state,
  errors: [],
  tests: [{ name: "t", suites: [], state, errors: state === "failed" ? ["boom"] : [] }],
});
const folders = (doc: Document) =>
  [...doc.querySelectorAll("#tests details.fold[data-folder]")].map((folder) => ({
    name: folder.querySelector(":scope > summary .folder-name")?.textContent,
    count: folder.querySelector(":scope > summary .folder-count")?.textContent,
    open: (folder as HTMLDetailsElement).open,
    parent: folder.parentElement
      ?.closest("details.fold[data-folder]")
      ?.querySelector("summary .folder-name")?.textContent,
  }));

describe("test folders", () => {
  test("nests folders, joins single-child chains, and keeps root files outside any folder", () => {
    const doc = renderData({
      tests: testsReport(
        [
          file("root.test.ts"),
          file("src/a/one.test.ts"),
          file("src/a/two.test.ts", "failed"),
          file("src/b/c/d/three.test.ts"),
          file("e2e/four.test.ts"),
        ],
        []
      ),
    });
    expect(folders(doc)).toEqual([
      { name: "src/", count: "3 tests, 1 failed", open: true, parent: undefined },
      { name: "a/", count: "2 tests, 1 failed", open: true, parent: "src/" },
      { name: "b/c/d/", count: "1 test", open: false, parent: "src/" },
      { name: "e2e/", count: "1 test", open: false, parent: undefined },
    ]);
    expect(
      [...doc.querySelectorAll("#tests .suite > .file .name")].map((n) => n.textContent)
    ).toEqual(["root.test.ts"]);
    expect(doc.querySelectorAll("#tests .file")).toHaveLength(5);
  });

  test("labels a file with its project when the run had several", () => {
    const doc = renderData({
      tests: testsReport(
        [file("tests/a.test.ts", "passed", "web"), file("tests/b.test.ts", "passed", "api")],
        []
      ),
    });
    expect(folders(doc)).toHaveLength(1);
    expect([...doc.querySelectorAll("#tests .file .name")].map((n) => n.textContent)).toEqual([
      "[web] a.test.ts",
      "[api] b.test.ts",
    ]);
  });
});

describe("failing folders", () => {
  test("a file that failed to load marks its folder and the parents, and opens them", () => {
    const doc = renderData({
      tests: testsReport(
        [
          file("src/a/ok.test.ts"),
          file("src/c/ok.test.ts"),
          fileOf("src/a/b/broken.test.ts", ["SyntaxError"], []),
          file("e2e/fine.test.ts"),
        ],
        []
      ),
    });
    expect(folders(doc)).toEqual([
      { name: "src/", count: "2 tests, 1 file with errors", open: true, parent: undefined },
      { name: "a/", count: "1 test, 1 file with errors", open: true, parent: "src/" },
      { name: "b/", count: "0 tests, 1 file with errors", open: true, parent: "a/" },
      { name: "c/", count: "1 test", open: false, parent: "src/" },
      { name: "e2e/", count: "1 test", open: false, parent: undefined },
    ]);
    expect(doc.querySelector("#tests .folder-count .fail")?.textContent).toBe("1 file with errors");
  });

  test("failing tests and a broken file combine, and the folder starts open", () => {
    const doc = renderData({
      tests: testsReport(
        [
          file("tests/a.test.ts", "failed"),
          fileOf("tests/b.test.ts", ["Error: afterAll"], [passing("one")]),
        ],
        []
      ),
    });
    expect(folders(doc)).toEqual([
      {
        name: "tests/",
        count: "2 tests, 1 failed, 1 file with errors",
        open: true,
        parent: undefined,
      },
    ]);
  });
});

describe("errors outside tests and benchmarks", () => {
  test("tests that all pass don't make the headline claim a clean run", () => {
    const doc = renderData({
      tests: testsReport(
        [
          fileOf(
            "tests/hooks.test.ts",
            ["Error: afterAll broke"],
            [passing("one"), passing("two")]
          ),
          fileOf("tests/fine.test.ts", [], [passing("three")]),
        ],
        ["Error: An unhandled rejection"]
      ),
    });
    expect(textOf(doc, "#verdict")).toBe("2 errors outside tests. 3 tests passed.");
    expect(textOf(doc, "#top h1")).toBe("2 to fix");
    const failures = [...doc.querySelectorAll("#test-failures li")].map((item) =>
      [...item.children].map((child) => child.textContent)
    );
    expect(failures).toEqual([
      ["tests/hooks.test.ts", "Error outside any test", "Error: afterAll broke"],
      ["Unhandled error", "Outside every test", "Error: An unhandled rejection"],
    ]);
  });

  test("a clean run still says passing, a single error is singular", () => {
    const clean = renderData({ tests: testsReport([fileOf("a.test.ts", [], [passing("a")])], []) });
    expect(textOf(clean, "#verdict")).toBe("1 test passed.");
    expect(clean.querySelector("#top")?.textContent).not.toContain("to fix");

    const one = renderData({
      tests: testsReport([fileOf("a.test.ts", [], [passing("a")])], ["Error"]),
    });
    expect(textOf(one, "#verdict")).toBe("1 error outside tests. 1 test passed.");
  });

  test("benchmarks count failed benchmarks apart from other errors", () => {
    const failing = {
      name: "throws",
      suites: ["Arrays"],
      state: "failed" as const,
      errors: ["Error: broke"],
      benchmarks: [],
    };
    const both = renderData({
      benchmarks: benchmarksReport(
        [
          { ...fileOf("bench/a.bench.ts", ["Error: afterAll broke"], []), tests: [failing] },
          { ...fileOf("bench/broken.bench.ts", ["SyntaxError"], []), tests: [] },
        ],
        ["Error: An unhandled rejection"]
      ),
    });
    expect(textOf(both, "#verdict")).toBe(
      "1 benchmark failed, 1 benchmark file didn't load, 2 errors outside benchmarks."
    );
    expect(both.querySelectorAll("#failed-benchmarks li")).toHaveLength(4);

    const failures = renderData({
      benchmarks: benchmarksReport(
        [{ ...fileOf("bench/a.bench.ts", [], []), tests: [failing, { ...failing, name: "also" }] }],
        []
      ),
    });
    expect(textOf(failures, "#verdict")).toBe("2 benchmarks failed.");

    const errors = renderData({
      benchmarks: benchmarksReport([], ["Error: An unhandled rejection"]),
    });
    expect(textOf(errors, "#verdict")).toBe("1 error outside benchmarks.");
  });
});

describe("profiles", () => {
  const benchmarks: BenchmarksReport = {
    schema: "vitest-report/benchmarks",
    version: 1,
    date: "2026-01-01T00:00:00.000Z",
    files: [
      {
        path: "bench/a.bench.ts",
        project: "",
        state: "passed",
        errors: [],
        tests: [
          {
            name: "parse",
            suites: ["Parsing"],
            state: "passed",
            errors: [],
            benchmarks: [versus("parse", 2000, 1000), versus("format", 2000, 1000)],
          },
        ],
      },
    ],
    unhandledErrors: [],
  };
  const profiles: ProfilesReport = {
    schema: "vitest-report/profiles",
    version: 1,
    date: "2026-01-01T00:00:00.000Z",
    settings: { time: 100, interval: 100, heapInterval: 4096, threshold: 0.005, inlining: false },
    frames: [
      ["bench/a.bench.ts:12", "own"],
      ["src/parse.ts:parse", "own"],
      [XSS, "dependency"],
      ["(garbage collector)", "node"],
    ],
    files: [
      {
        path: "bench/a.bench.ts",
        project: "",
        benchmarks: [
          {
            name: "Scenario > parse",
            tasks: [
              {
                name: "yugajs",
                cpu: {
                  calls: 100,
                  stacks: [
                    ["0", 100],
                    ["0;1", 600],
                    ["0;1;2", 200],
                    ["3", 100],
                  ],
                },
                memory: { calls: 50, stacks: [["0;1", 3200]] },
              },
              { name: "other", cpu: { calls: 100, stacks: [["2", 500]] } },
            ],
          },
        ],
      },
    ],
  };

  test("flameTree adds up the stacks under the function's name", () => {
    const root = flameTree(
      profiles.files[0]!.benchmarks[0]!.tasks[0]!.cpu!,
      profiles.frames,
      "yugajs"
    );
    expect(root.label).toBe("yugajs");
    expect(root.value).toBe(1000);
    const bench = root.children.get(0)!;
    expect([bench.value, bench.self]).toEqual([900, 100]);
    expect(bench.children.get(1)!.children.get(2)).toMatchObject({
      label: XSS,
      value: 200,
      depth: 3,
    });
    expect(root.children.get(3)).toMatchObject({ label: "(garbage collector)", value: 100 });
  });

  test("a profiled row opens its flame graph and says so, other rows don't", () => {
    const { document } = page({ meta: null, tests: null, benchmarks, sizes: null, profiles });
    const rows = [...document.querySelectorAll<HTMLElement>(".flame-row")];
    // NOTE: Only "Scenario > parse" was profiled, both its functions.
    expect(rows.map((row) => row.dataset["task"])).toEqual(["yugajs", "other"]);
    expect(rows.map((row) => row.querySelector(".flame-open")?.textContent)).toEqual([
      "Profile",
      "Profile",
    ]);
    // NOTE: Cards get wider so the label leaves the bar its room.
    expect(document.getElementById("bench-body")?.classList.contains("profiled")).toBe(true);
    const button = rows[0]?.querySelector(".flame-open");
    expect(button?.tagName).toBe("BUTTON");
    expect(button?.getAttribute("aria-label")).toBe(
      "Profile of yugajs, 2.0K operations per second: CPU and memory flame graph for parse"
    );
    expect([...document.querySelectorAll("#links a")].map((link) => link.textContent)).toEqual(
      expect.arrayContaining(["Flame graphs", "profiles.json"])
    );
    expect(document.querySelector('#links a[href="#benchmarks"]')?.textContent).toBe(
      "Flame graphs"
    );
    expect(document.getElementById("bench-lede")?.textContent).toMatch(
      / Open a result and click a library for its CPU and memory flame graph\.$/
    );

    // NOTE: A click anywhere on the row opens it, here on the bar.
    rows[0]!.querySelector<HTMLElement>(".bar-line")!.click();
    const dialog = document.getElementById("flame") as HTMLDialogElement;
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(document.getElementById("flame-total")?.textContent).toBe(
      "10.0 µs of CPU time per call, sampled over 100 calls with inlining off."
    );
    const frames = () =>
      [...document.querySelectorAll<HTMLElement>("#flame-graph .fr")].map((frame) =>
        frame.getAttribute("aria-label")
      );
    expect(frames()[0]).toBe("yugajs: 100.0%, 10.0 µs per call");
    expect(frames()[1]).toBe(
      "bench/a.bench.ts:12 (your code): 90.0%, 9.00 µs per call, 1.00 µs in itself"
    );
    // NOTE: Frame labels are data, they stay text.
    expect(document.querySelector("#flame-graph img")).toBeNull();
    expect(frames()).toContain(`${XSS} (other packages): 20.0%, 2.00 µs per call`);

    // Click to zoom: the frame and its ancestors fill the width.
    const parse = document.querySelector<HTMLElement>(
      '#flame-graph .fr[aria-label^="src/parse.ts"]'
    )!;
    parse.click();
    expect(frames()).not.toContain("(garbage collector) (Node.js and V8): 10.0%, 1.00 µs per call");
    expect(document.querySelector("#flame-graph .fr.focus")?.getAttribute("aria-label")).toMatch(
      /^src\/parse\.ts:parse/
    );

    // The memory toggle and the other library.
    document.querySelector<HTMLElement>('#flame-kinds [data-kind="memory"]')!.click();
    expect(document.getElementById("flame-tip")?.textContent).toMatch(/^Hover or focus a frame/);
    expect(document.getElementById("flame-total")?.textContent).toMatch(
      /^64\.0 B allocated per call/
    );
    document.querySelector<HTMLElement>('#flame-tasks [data-task="other"]')!.click();
    expect(document.getElementById("flame-total")?.textContent).toBe(
      "other has no memory profile."
    );
    expect(document.querySelector('#flame-tasks [aria-pressed="true"]')?.textContent).toBe("other");
  });

  test("without profiles.json there are no profile buttons", () => {
    const { document } = page({ meta: null, tests: null, benchmarks, sizes: null });
    expect(document.querySelectorAll(".flame-open, .flame-row")).toHaveLength(0);
    expect(document.querySelectorAll(".bars.profiled")).toHaveLength(0);
  });

  test("profiles that arrive after the page is drawn add their rows then", () => {
    const { document, view } = page({ meta: null, tests: null, benchmarks, sizes: null });
    view.attachProfiles(profiles);
    expect(document.querySelectorAll(".flame-row")).toHaveLength(2);
    expect(document.querySelectorAll(".bars.profiled")).toHaveLength(1);
  });

  test("Enter on a row opens it, the URL links to it, closing clears the link", () => {
    const { document, window } = page({
      meta: null,
      tests: null,
      benchmarks,
      sizes: null,
      profiles,
    });
    const dialog = document.getElementById("flame") as HTMLDialogElement;
    document.querySelector<HTMLElement>('.flame-row[data-task="other"] .flame-open')!.click();
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(window.location.hash).toBe("#profile=Scenario%20%3E%20parse/other");
    document.querySelector<HTMLElement>('#flame-tasks [data-task="yugajs"]')!.click();
    expect(window.location.hash).toBe("#profile=Scenario%20%3E%20parse/yugajs");
    document.getElementById("flame-close")!.click();
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(window.location.hash).toBe("");
  });

  test("a #profile= link opens that flame graph on load", () => {
    const { document } = page(
      { meta: null, tests: null, benchmarks, sizes: null, profiles },
      {},
      "http://localhost/#profile=Scenario%20%3E%20parse/other"
    );
    expect(document.getElementById("flame")?.hasAttribute("open")).toBe(true);
    expect(document.querySelector('#flame-tasks [aria-pressed="true"]')?.textContent).toBe("other");
  });

  test("a #profile= link opens the closed section around its row, and keeps it open", () => {
    const { document, window } = page(
      { meta: null, tests: null, benchmarks, sizes: null, profiles },
      {},
      "http://localhost/#profile=Scenario%20%3E%20parse/other"
    );
    const area = document.querySelector<HTMLDetailsElement>("details[data-area]")!;
    expect(area.open).toBe(true);
    expect(document.getElementById("flame")?.hasAttribute("open")).toBe(true);
    // NOTE: A search hides the sections, clearing it keeps the opened one open.
    const filter = document.getElementById("filter") as HTMLInputElement;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new window.Event("input") as unknown as Event);
    };
    type("nothing matches this");
    expect(area.hidden).toBe(true);
    type("");
    expect(area.hidden).toBe(false);
    expect(area.open).toBe(true);
  });

  test("a #profile= link clears a search that hid its row, and closing returns focus to it", () => {
    const { document, window } = page(
      { meta: null, tests: null, benchmarks, sizes: null, profiles },
      {},
      "http://localhost/"
    );
    const filter = document.getElementById("filter") as HTMLInputElement;
    filter.value = "nothing matches this";
    filter.dispatchEvent(new window.Event("input") as unknown as Event);
    const area = document.querySelector<HTMLDetailsElement>("details[data-area]")!;
    expect(area.hidden).toBe(true);
    window.location.hash = "#profile=Scenario%20%3E%20parse/other";
    window.dispatchEvent(new window.Event("hashchange"));
    expect(filter.value).toBe("");
    expect(area.hidden).toBe(false);
    expect(area.open).toBe(true);
    document.getElementById("flame-close")!.click();
    expect(document.activeElement).toBe(
      document.querySelector('.flame-row[data-task="other"] .flame-open')
    );
  });

  test("a #profile= link during a search keeps its section open when the search is cleared", () => {
    const { document, window } = page(
      { meta: null, tests: null, benchmarks, sizes: null, profiles },
      {},
      "http://localhost/"
    );
    const filter = document.getElementById("filter") as HTMLInputElement;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new window.Event("input") as unknown as Event);
    };
    const area = document.querySelector<HTMLDetailsElement>("details[data-area]")!;
    type("other");
    expect(area.open).toBe(true);
    // The reader closes the section the search opened, then a link reopens it.
    area.open = false;
    window.location.hash = "#profile=Scenario%20%3E%20parse/other";
    window.dispatchEvent(new window.Event("hashchange"));
    expect(filter.value).toBe("other");
    expect(area.open).toBe(true);
    type("");
    expect(area.open).toBe(true);
  });

  test("a flame graph opened in a section the search opened doesn't keep it open", () => {
    const { document, window } = page(
      { meta: null, tests: null, benchmarks, sizes: null, profiles },
      {},
      "http://localhost/"
    );
    const filter = document.getElementById("filter") as HTMLInputElement;
    const type = (value: string) => {
      filter.value = value;
      filter.dispatchEvent(new window.Event("input") as unknown as Event);
    };
    const area = document.querySelector<HTMLDetailsElement>("details[data-area]")!;
    expect(area.open).toBe(false);
    type("other");
    expect(area.open).toBe(true);
    area.querySelector<HTMLElement>('.flame-row[data-task="other"]')!.click();
    expect(document.getElementById("flame")?.hasAttribute("open")).toBe(true);
    document.getElementById("flame-close")!.click();
    type("");
    expect(area.open).toBe(false);
  });

  test("an unknown #profile= link opens nothing", () => {
    const { document } = page(
      { meta: null, tests: null, benchmarks, sizes: null, profiles },
      {},
      "http://localhost/#profile=nope/%E0%A4%A"
    );
    expect(document.getElementById("flame")?.hasAttribute("open")).toBe(false);
  });
});

const task = (name: string, hz: number): BenchmarkTask => ({
  name,
  hz,
  rme: 0.1,
  mean: 1000 / hz,
  p99: 1000 / hz,
  samples: 100,
  rank: 1,
});
const scenario = (name: string, tasks: BenchmarkTask[]) => ({
  name,
  suites: ["Area"],
  state: "passed" as const,
  errors: [],
  benchmarks: [{ name: `Area > ${name}`, tasks }],
});

describe("the opponent and the kind of result", () => {
  const { document: doc } = page(
    {
      meta: null,
      tests: null,
      sizes: null,
      benchmarks: benchmarksReport(
        [
          {
            ...fileOf("a.bench.ts", [], []),
            tests: [
              scenario("ahead", [task("mine", 300), task("one", 100), task("two", 200)]),
              scenario("behind", [task("mine", 100), task("one", 300)]),
              scenario("alone", [task("mine", 100), task("mine (loose)", 300)]),
            ],
          },
        ],
        []
      ),
    },
    { subject: "mine" }
  );
  const pick = (id: string, value: string) => {
    const event = new doc.defaultView!.Event("change", { bubbles: true });
    if (id === "outcome") {
      (doc.getElementById("outcome") as HTMLSelectElement).value = value;
      doc.getElementById("outcome")!.dispatchEvent(event);
      return;
    }
    const radio = doc.querySelector<HTMLInputElement>(`#them input[value="${value}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(event);
  };
  const results = () =>
    [...doc.querySelectorAll<HTMLElement>(".card")]
      .filter((card) => !card.hidden)
      .map((card) => card.querySelector(".result")?.textContent);

  test("a variant of the subject is shown, but isn't compared or offered as an opponent", () => {
    expect(textOf(doc, "#verdict")).toBe("First in 1 of 2 benchmarks.");
    expect(results()).toEqual(["1.5× faster", "3.0× slower", "nothing to compare"]);
    expect(
      [...doc.querySelectorAll<HTMLInputElement>("#them input")].map((input) => input.value)
    ).toEqual(["", "one", "two"]);
  });

  test("picking an opponent compares with that library alone", () => {
    pick("them", "one");
    expect(results()).toEqual(["3.0× faster", "3.0× slower", "didn't run"]);
    pick("them", "two");
    expect(results()).toEqual(["1.5× faster", "didn't run", "didn't run"]);
    expect(textOf(doc, ".area-summary")).toBe("1/1");
    pick("them", "");
  });

  test("the kind of result filters the list and the chart", () => {
    pick("outcome", "behind");
    expect(results()).toEqual(["3.0× slower"]);
    expect(doc.querySelectorAll("[data-mark]:not([hidden])")).toHaveLength(1);
    pick("outcome", "");
    expect(results()).toHaveLength(3);
  });

  test("a #kind= link shows only those results", () => {
    const window = doc.defaultView!;
    window.location.hash = "#kind=behind";
    window.dispatchEvent(new window.Event("hashchange"));
    expect(results()).toEqual(["3.0× slower"]);
    pick("outcome", "");
  });

  test("a result opens and closes", () => {
    const button = doc.querySelector<HTMLElement>(".card h4 button")!;
    button.click();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(doc.querySelectorAll(".card.open")).toHaveLength(1);
    button.click();
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});

test("a data file that can't be read is named at the top", () => {
  const { document: doc } = page(
    { meta: null, tests: null, benchmarks: null, sizes: null, unread: ["tests.json"] },
    {}
  );
  expect(doc.querySelector("#top")?.textContent).toContain("tests.json couldn't be read");
});

describe("the numbers in the top", () => {
  test("only a first that is too close counts as a close first, pending tests are skipped", () => {
    const { document: doc } = page(
      {
        meta: null,
        sizes: null,
        tests: testsReport(
          [
            fileOf(
              "a.test.ts",
              [],
              [
                passing("one"),
                { ...passing("two"), state: "skipped" },
                { ...passing("three"), state: "pending" },
              ]
            ),
          ],
          []
        ),
        benchmarks: benchmarksReport(
          [
            {
              ...fileOf("a.bench.ts", [], []),
              tests: [
                scenario("close first", [task("mine", 101), task("other", 100)]),
                scenario("close second", [task("mine", 100), task("other", 101)]),
                scenario("clear", [task("mine", 300), task("other", 100)]),
              ],
            },
          ],
          []
        ),
      },
      { subject: "mine" }
    );
    expect(textOf(doc, "#top .facts")).toContain("1 test passed, 2 skipped, 1 first too close");
    expect(textOf(doc, "#key")).toContain("too close to call, 2");
  });
});

describe("a benchmark without a usable rate", () => {
  test("shows no result, and the rest of the page is there", () => {
    const { document: doc } = page(
      {
        meta: null,
        tests: null,
        sizes: null,
        benchmarks: benchmarksReport(
          [
            {
              ...fileOf("a.bench.ts", [], []),
              tests: [
                scenario("broken", [
                  task("mine", 100),
                  { ...task("other", 1), hz: null, rme: null } as unknown as BenchmarkTask,
                ]),
                scenario("fine", [task("mine", 300), task("other", 100)]),
              ],
            },
          ],
          []
        ),
      },
      { subject: "mine" }
    );
    expect(textOf(doc, "#verdict")).toBe("First in 1 of 1 benchmark.");
    expect(textOf(doc, '.bars [data-task="other"] .ops')).toBe("no result");
    expect(textOf(doc, ".card .result")).toBe("nothing to compare");
  });
});

const labels = (factor: number) => {
  const { document: doc } = page(
    {
      meta: null,
      tests: null,
      sizes: null,
      benchmarks: benchmarksReport(
        [
          {
            ...fileOf("a.bench.ts", [], []),
            tests: [scenario("one", [task("mine", 100 * factor), task("other", 100)])],
          },
        ],
        []
      ),
    },
    { subject: "mine" }
  );
  doc.querySelector<HTMLElement>(".card h4 button")!.click();
  return [...doc.querySelectorAll(".gauge .rule b")].map((label) => label.textContent);
};

describe("the caliper in an opened result", () => {
  test("leaves out a number that the jaw would cover", () => {
    expect(labels(2.5)).toEqual(["1×", "10×"]);
    expect(labels(9)).toEqual(["1×"]);
  });
});

describe("links into the page", () => {
  const benchmarks = benchmarksReport(
    [
      {
        ...fileOf("a.bench.ts", [], []),
        tests: [
          scenario("ahead", [task("mine", 300), task("one", 100)]),
          scenario("behind", [task("mine", 100), task("one", 300)]),
        ],
      },
    ],
    []
  );
  /**
   * The ids the page scrolls to while it renders.
   */
  const scrolled = (hash: string, moved = false): string[] => {
    const ids: string[] = [];
    const spy = vi
      .spyOn(HappyElement.prototype, "scrollIntoView")
      .mockImplementation(function (this: { id: string }) {
        ids.push(this.id);
      });
    try {
      page(
        {
          meta: null,
          tests: testsReport([fileOf("a.test.ts", [], [passing("one")])], []),
          sizes: reference.sizes,
          benchmarks,
          moved,
        },
        { subject: "mine" },
        `http://localhost/${hash}`
      );
    } finally {
      spy.mockRestore();
    }
    return ids;
  };

  test.each(["benchmarks", "tests", "size"])("#%s goes there once the data is in", (id) => {
    expect(scrolled(`#${id}`)).toEqual([id]);
  });

  test("a reader who already moved stays, and so does one without a link", () => {
    expect(scrolled("#size", true)).toEqual([]);
    expect(scrolled("")).toEqual([]);
    expect(scrolled("#no-such-place")).toEqual([]);
  });

  test("a #kind= link shows only those results on load", () => {
    const { document: doc } = page(
      { meta: null, tests: null, sizes: null, benchmarks },
      { subject: "mine" },
      "http://localhost/#kind=behind"
    );
    expect((doc.getElementById("outcome") as HTMLSelectElement).value).toBe("behind");
    expect(doc.querySelectorAll(".card:not([hidden])")).toHaveLength(1);
  });
});
