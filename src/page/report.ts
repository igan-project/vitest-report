// The report page's script: reads the data files next to it and renders every section.
// It runs in the browser, so it uses nothing but the DOM.
import type { PageConfig } from "../options.js";
import type {
  BenchmarkTask,
  BenchmarksReport,
  FileEntry,
  Meta,
  SizesReport,
  TestsReport,
} from "../schema.js";

/**
 * Everything the page renders.
 */
export interface ReportData {
  config: PageConfig;
  meta: Meta | null;
  tests: TestsReport | null;
  benchmarks: BenchmarksReport | null;
  sizes: SizesReport | null;
}

export const escape = (value: unknown): string =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const ops = (value: number): string =>
  value >= 1e9
    ? `${(value / 1e9).toFixed(2)}G`
    : value >= 1e6
      ? `${(value / 1e6).toFixed(2)}M`
      : value >= 1e3
        ? `${(value / 1e3).toFixed(1)}K`
        : value >= 10
          ? value.toFixed(0)
          : value.toFixed(2);
const plural = (count: number, word: string): string =>
  `${count.toLocaleString("en")} ${word}${count === 1 ? "" : "s"}`;
const kb = (bytes: number): string => `${(bytes / 1000).toFixed(2)} kB`;
const times = (factor: number): string =>
  `${factor >= 10 ? factor.toFixed(0) : factor.toFixed(1)}×`;

// NOTE: Only these keys reach CSS, as custom properties set through the CSSOM, never as markup.
const THEME_VARIABLES: Record<keyof PageConfig["theme"], string> = {
  accent: "--accent",
  accentShade: "--accent-shade",
  highlight: "--highlight-light",
  highlightDark: "--highlight-dark",
  bandText: "--band-ink",
};

/**
 * A file's display name: the project in brackets when the run had several.
 */
const fileLabel = (file: FileEntry, projects: boolean): string =>
  projects && file.project ? `[${file.project}] ${file.path}` : file.path;

const failureItem = (title: string, where: string, text: string): string =>
  `<li><strong>${escape(title)}</strong>${where ? ` <span class="soft">${escape(where)}</span>` : ""}<pre>${escape(
    text
  )}</pre></li>`;

const fullName = (test: { suites: string[]; name: string }): string =>
  [...test.suites, test.name].join(" › ");

type Box = { x: number; y: number; w: number; h: number };
// Squarified treemap: rows of tiles kept as close to square as possible.
const worst = (row: { area: number }[], side: number): number => {
  const sum = row.reduce((a, r) => a + r.area, 0);
  const max = Math.max(...row.map((r) => r.area));
  const min = Math.min(...row.map((r) => r.area));
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
};
const squarify = <T extends { value: number }>(
  items: T[],
  x: number,
  y: number,
  w: number,
  h: number
): (T & Box)[] => {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const out: (T & Box)[] = [];
  let rest = items.map((item) => ({ ...item, area: total ? (item.value / total) * w * h : 0 }));
  while (rest.length && w > 0 && h > 0) {
    const side = Math.min(w, h);
    const row = [rest[0]!];
    let next = 1;
    while (next < rest.length && worst([...row, rest[next]!], side) <= worst(row, side))
      row.push(rest[next++]!);
    rest = rest.slice(next);
    const sum = row.reduce((a, r) => a + r.area, 0);
    if (w >= h) {
      const width = sum / h;
      let top = y;
      for (const r of row) {
        out.push({ ...r, x, y: top, w: width, h: r.area / width });
        top += r.area / width;
      }
      x += width;
      w -= width;
    } else {
      const height = sum / w;
      let left = x;
      for (const r of row) {
        out.push({ ...r, x: left, y, w: r.area / height, h: height });
        left += r.area / height;
      }
      y += height;
      h -= height;
    }
  }
  return out;
};

/**
 * Renders the report into a document that has the page template's elements.
 */
export const render = (doc: Document, data: ReportData): void => {
  const { config, meta, tests, benchmarks, sizes } = data;
  const win = doc.defaultView;
  const $ = (id: string) => doc.getElementById(id) as HTMLElement;
  const subject = config.subject;
  const verdict: string[] = [];

  for (const [key, variable] of Object.entries(THEME_VARIABLES))
    doc.documentElement.style.setProperty(variable, config.theme[key as keyof PageConfig["theme"]]);
  doc.title = `${config.title} reports`;
  $("title").textContent = config.title;
  $("tests-lede").textContent = config.descriptions.tests;
  $("bench-lede").textContent = config.descriptions.benchmarks;
  $("size-lede").textContent = config.descriptions.size;

  // Run details and links
  const runParts: string[] = [];
  if (meta?.sha) {
    const short = escape(meta.sha.slice(0, 7));
    runParts.push(
      `Commit ${
        config.repository
          ? `<a href="${escape(`${config.repository}/commit/${meta.sha}`)}">${short}</a>`
          : short
      }${meta.branch ? ` on ${escape(meta.branch)}` : ""}`
    );
  }
  if (meta?.date) {
    const date = new Date(meta.date).toLocaleString("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    });
    runParts.push(
      `run ${escape(date)} UTC with Node ${escape(meta.node)} and Vitest ${escape(meta.vitest)}`
    );
  }
  $("run").innerHTML = runParts.length ? `${runParts.join(", ").replace(/^run/, "Run")}.` : "";

  const links = [
    ...(config.vitestHtml
      ? [{ label: "Open the full Vitest report", href: config.vitestHtml }]
      : []),
    ...(tests ? [{ label: "tests.json", href: "./tests.json" }] : []),
    ...(benchmarks ? [{ label: "benchmarks.json", href: "./benchmarks.json" }] : []),
    ...(sizes ? [{ label: "sizes.json", href: "./sizes.json" }] : []),
    ...config.links,
    ...(config.repository ? [{ label: "Source", href: config.repository }] : []),
  ];
  $("links").innerHTML = links
    .map(({ label, href }) => `<a href="${escape(href)}">${escape(label)}</a>`)
    .join("");

  // Tests
  if (!tests) {
    $("tests-body").innerHTML =
      `<p class="empty">No test results yet. Run <code>vitest run</code> with the reporter to add them.</p>`;
  } else {
    const all = tests.files.flatMap((file) => file.tests);
    const failed = all.filter((test) => test.state === "failed");
    const broken = tests.files.filter((file) => file.errors.length && !file.tests.length);
    const passed = all.filter((test) => test.state === "passed").length;
    const projects = new Set(tests.files.map((file) => file.project)).size > 1;
    // NOTE: Errors in files that have tests (e.g. a throwing `afterAll`) and unhandled errors fail
    // the run even when every test passes, so the headline never calls such a run passing.
    const outside =
      tests.files.reduce((sum, file) => sum + (file.tests.length ? file.errors.length : 0), 0) +
      tests.unhandledErrors.length;
    const errors = outside
      ? `, <a class="fail" href="#test-failures">${plural(outside, "error")} outside tests</a>`
      : "";

    verdict.push(
      failed.length
        ? `<span class="fail">${plural(failed.length, "test")} failing</span> out of ${all.length.toLocaleString("en")}${errors}.`
        : outside
          ? `<span>${plural(passed, "test")} passing</span>${errors}.`
          : `<span class="pass">${plural(passed, "test")} passing.</span>`
    );
    if (broken.length)
      verdict.push(
        `<a class="fail" href="#test-failures">${plural(broken.length, "test file")} failed to load.</a>`
      );

    const strips = tests.files
      .map((file) => {
        const path = fileLabel(file, projects);
        const slash = path.lastIndexOf("/") + 1;
        const cells = file.tests
          .map(
            (test) =>
              `<i class="${escape(test.state)}" title="${escape(`${fullName(test)} (${test.state})`)}"></i>`
          )
          .join("");
        return `<div class="strip">
              <div class="name" title="${escape(path)}"><span>${escape(path.slice(0, slash))}</span>${escape(path.slice(slash))}</div>
              <div class="cells" role="img" aria-label="${escape(`${path}: ${plural(file.tests.length, "test")}`)}">${cells}</div>
              <div class="total">${file.tests.length}</div>
            </div>`;
      })
      .join("");

    const failures = [
      ...tests.files.flatMap((file) => [
        ...file.tests
          .filter((test) => test.state === "failed")
          .map((test) =>
            failureItem(
              fullName(test),
              `in ${fileLabel(file, projects)}`,
              test.errors.join("\n\n") || "Failed without an error message."
            )
          ),
        ...file.errors.map((error) =>
          failureItem(
            fileLabel(file, projects),
            file.tests.length ? "outside any test" : "didn't load",
            error
          )
        ),
      ]),
      ...tests.unhandledErrors.map((error) => failureItem("Unhandled error", "", error)),
    ];

    $("tests-body").innerHTML = `${
      tests.files.length
        ? `<div class="suite">${strips}</div>`
        : `<p class="empty">The test report has no files.</p>`
    }${failures.length ? `<ul class="failures" id="test-failures">${failures.join("")}</ul>` : ""}`;
  }

  // Benchmarks
  // NOTE: Without benchmark results the section isn't shown at all, a project may have none.
  if (!benchmarks) {
    $("benchmarks").hidden = true;
  } else {
    type Scenario = { title: string; area: string; tasks: BenchmarkTask[] };
    const areas = new Map<string, Scenario[]>();
    const projects = new Set(benchmarks.files.map((file) => file.project)).size > 1;
    for (const file of benchmarks.files) {
      for (const test of file.tests) {
        for (const benchmark of test.benchmarks) {
          const area = test.suites[0] ?? fileLabel(file, projects);
          if (!areas.has(area)) areas.set(area, []);
          const title = test.suites.length
            ? [...test.suites.slice(1), test.name].join(" › ")
            : benchmark.name.split(" > ").join(" › ");
          areas.get(area)!.push({
            title: title || benchmark.name,
            area,
            tasks: benchmark.tasks.toSorted((a, b) => b.hz - a.hz),
          });
        }
      }
    }

    // NOTE: A benchmark that throws records no results, list it instead of silently dropping it.
    // Errors outside benchmarks (a file that fails to load, a throwing hook, an unhandled error)
    // are listed with them but counted apart.
    let failedBenchmarks = 0;
    let outside = benchmarks.unhandledErrors.length;
    const broken = benchmarks.files.flatMap((file) => {
      const where = fileLabel(file, projects);
      const failed = file.tests.filter((test) => test.state === "failed");
      failedBenchmarks += failed.length;
      outside += file.errors.length;
      return [
        ...failed.map((test) =>
          failureItem(
            fullName(test),
            `in ${where}`,
            test.errors.join("\n\n") || "Failed without an error message."
          )
        ),
        // NOTE: A file that fails to load (e.g. a syntax error) has no tests, only errors.
        ...file.errors.map((error) =>
          failureItem(where, file.tests.length ? "outside any benchmark" : "didn't load", error)
        ),
      ];
    });
    broken.push(
      ...benchmarks.unhandledErrors.map((error) => failureItem("Unhandled error", "", error))
    );
    const brokenSummary = [
      ...(failedBenchmarks ? [`${plural(failedBenchmarks, "benchmark")} failed`] : []),
      ...(outside ? [`${plural(outside, "error")} outside benchmarks`] : []),
    ].join(", ");

    let compared = 0;
    let leads = 0;

    const card = ({ title, area, tasks }: Scenario): string => {
      const fastest = tasks[0]?.hz ?? 0;
      const own = subject === null ? undefined : tasks.find((task) => task.name === subject);
      const rival = tasks.find((task) => task !== own);

      let ratio = "";
      if (own && rival) {
        compared += 1;
        const factor = own.hz / rival.hz;
        if (factor >= 1) leads += 1;
        // NOTE: A gap that rounds to 1.0× is within noise either way, so it's neutral, not a loss.
        ratio =
          times(Math.max(factor, 1 / factor)) === times(1)
            ? `<p class="ratio even">About as fast as ${escape(rival.name)}</p>`
            : factor >= 1
              ? `<p class="ratio ahead">${times(factor)} faster than ${escape(rival.name)}</p>`
              : `<p class="ratio behind">${times(1 / factor)} slower than ${escape(rival.name)}</p>`;
      } else if (tasks.length > 1 && tasks[0] && tasks[1]) {
        ratio = `<p class="ratio even">${escape(tasks[0].name)} leads, ${times(tasks[0].hz / tasks[1].hz)} ahead of ${escape(tasks[1].name)}</p>`;
      } else ratio = `<p class="ratio even">Single benchmark</p>`;

      const rows = tasks
        .map((task) => {
          const share = fastest ? task.hz / fastest : 0;
          const classes = [task === own ? "subject" : "", task.hz === fastest ? "best" : ""]
            .filter(Boolean)
            .join(" ");
          return `<li${classes ? ` class="${classes}"` : ""}><span class="lib" title="${escape(task.name)}">${escape(
            task.name
          )}</span><span class="bar"><i style="width: ${(share * 100).toFixed(1)}%"></i></span><span class="ops">${ops(
            task.hz
          )}<small>±${task.rme.toFixed(1)}%</small></span></li>`;
        })
        .join("");

      const search = [title, ...tasks.map((task) => task.name)].join(" ").toLowerCase();
      return `<article class="card" data-search="${escape(search)}" data-area-name="${escape(area.toLowerCase())}">
          <h4>${escape(title)}</h4>${ratio}<ol class="bars" aria-label="Operations per second">${rows}</ol>
        </article>`;
    };

    const html = [...areas]
      .map(([area, items]) => {
        const before = [compared, leads];
        const cards = items.map(card).join("");
        const summary =
          subject !== null && compared > before[0]!
            ? `${escape(subject)} is fastest in ${leads - before[1]!} of ${compared - before[0]!}`
            : plural(items.length, "scenario");
        return `<section class="area" data-area>
            <header><h3>${escape(area)}</h3><p>${summary}</p></header>
            <div class="cards">${cards}</div>
          </section>`;
      })
      .join("");

    $("bench-failed").innerHTML = broken.length
      ? `<section class="area" id="failed-benchmarks">
          <header><h3 class="fail">${brokenSummary}</h3>
          <p>These have no results below until the error is fixed.</p></header>
          <ul class="failures">${broken.join("")}</ul>
        </section>`
      : "";
    $("bench-body").innerHTML = html;
    // NOTE: Benchmarks that only failed still show, so their errors are listed.
    $("benchmarks").hidden = !html && !broken.length;

    if (compared)
      verdict.push(
        `<span class="subject">Fastest in ${leads} of ${plural(compared, "benchmark")}.</span>`
      );
    else if (areas.size)
      verdict.push(`<span>${plural([...areas.values()].flat().length, "benchmark")}.</span>`);
    if (broken.length)
      verdict.push(`<a class="fail" href="#failed-benchmarks">${brokenSummary}.</a>`);

    // NOTE: Filtering never hides anything, so the page keeps its size: matching cards move to the
    // front of their grid in their original order, the rest follow them grayed out, and areas without
    // a match move below the others.
    const areaList = [...doc.querySelectorAll<HTMLElement>("[data-area]")];
    const cardLists = new Map(
      areaList.map((area) => [area, [...area.querySelectorAll<HTMLElement>(".card")]])
    );
    $("filter").addEventListener("input", (event) => {
      const query = (event.target as HTMLInputElement).value.trim().toLowerCase();
      const matching: HTMLElement[] = [];
      const rest: HTMLElement[] = [];
      for (const area of areaList) {
        const cards = cardLists.get(area) ?? [];
        const hits = cards.filter(
          (item) =>
            !query ||
            item.dataset["areaName"]!.includes(query) ||
            item.dataset["search"]!.includes(query)
        );
        const misses = cards.filter((item) => !hits.includes(item));
        for (const item of hits) item.classList.remove("dim");
        for (const item of misses) item.classList.add("dim");
        area.querySelector(".cards")!.append(...hits, ...misses);
        area.classList.toggle("dim", !hits.length);
        (hits.length ? matching : rest).push(area);
      }
      $("bench-body").append(...matching, ...rest);
    });
  }

  // Bundle size
  if (sizes) {
    $("size").hidden = false;
    $("top").classList.add("split");
    // NOTE: Per-item brotli sizes are estimates, each item's share of the minified bytes.
    const brotliOf = (bytes: number) => Math.round((bytes / sizes.total) * sizes.brotli);
    // NOTE: Shades of the accent, darkest for the largest file.
    const SHADES = [
      "color-mix(in srgb, var(--accent), #000 37%)",
      "color-mix(in srgb, var(--accent), #000 20%)",
      "var(--accent)",
      "color-mix(in srgb, var(--accent), #fff 25%)",
      "color-mix(in srgb, var(--accent), #fff 43%)",
      "color-mix(in srgb, var(--accent), #fff 60%)",
      "color-mix(in srgb, var(--accent), #fff 77%)",
    ];
    const INKS = ["#fff", "#fff", "#fff", "#000", "#000", "#000", "#000"];

    const files = sizes.files
      .map(([name, items], index) => {
        const kids = items
          .map(([label, bytes]) => ({ label, bytes }))
          .toSorted((a, b) => b.bytes - a.bytes);
        const at = Math.min(index, SHADES.length - 1);
        return {
          name,
          kids,
          bytes: kids.reduce((sum, kid) => sum + kid.bytes, 0),
          color: SHADES[at]!,
          ink: INKS[at]!,
        };
      })
      .filter((file) => file.bytes > 0);

    $("size-body").innerHTML = `<div class="size-figs">
        <div><b>${kb(sizes.brotli)}</b><small>minified + brotli</small></div>
        <div><b>${kb(sizes.total)}</b><small>minified</small></div>
      </div>
      <div class="treemap" id="treemap" role="img" aria-label="${escape(`Treemap of ${sizes.bundle} by source file and declaration`)}"></div>
      <p class="size-tip" id="size-tip">Hover or tap a tile for its exact size.</p>
      <div class="scroll"><table>
        <thead><tr><th>File</th><th>Minified</th><th>≈ Brotli</th><th>Largest piece</th></tr></thead>
        <tbody>${files
          .map(
            (
              file
            ) => `<tr><td><span class="swatch" style="background:${file.color}"></span>${escape(file.name)}</td>
              <td>${file.bytes.toLocaleString("en")} B</td><td>${brotliOf(file.bytes).toLocaleString("en")} B</td>
              <td>${escape(file.kids[0]?.label ?? "")} (${(file.kids[0]?.bytes ?? 0).toLocaleString("en")} B)</td></tr>`
          )
          .join("")}</tbody>
      </table></div>`;

    const treemap = $("treemap");
    const draw = () => {
      let html = "";
      for (const region of squarify(
        files.map((file) => ({ value: file.bytes, file })),
        0,
        0,
        treemap.clientWidth,
        treemap.clientHeight
      )) {
        const { file } = region;
        const head = region.w > 90 && region.h > 60 ? 22 : 0;
        for (const tile of squarify(
          file.kids.map((kid) => ({ value: kid.bytes, kid })),
          region.x,
          region.y + head,
          region.w,
          region.h - head
        )) {
          const { kid } = tile;
          const labelled = tile.w > Math.min(kid.label.length, 9) * 7.4 + 16 && tile.h > 40;
          const tip = `${file.name} › ${kid.label}: ${kid.bytes.toLocaleString("en")} B minified, about ${brotliOf(kid.bytes)} B brotli (${((kid.bytes / sizes.total) * 100).toFixed(1)}%)`;
          html += `<div class="tile" tabindex="0" data-tip="${escape(tip)}" style="left:${tile.x}px;top:${tile.y}px;width:${tile.w}px;height:${tile.h}px;background:${file.color};color:${file.ink}">${
            labelled ? `<b>${escape(kid.label)}</b><span>${kid.bytes} B</span>` : ""
          }</div>`;
        }
        if (head)
          html += `<div class="file" style="left:${region.x}px;top:${region.y}px;width:${region.w}px;background:${file.color};color:${file.ink}">${escape(file.name)} · ${kb(brotliOf(file.bytes))}</div>`;
      }
      treemap.innerHTML = html;
    };
    if (win && "ResizeObserver" in win) new win.ResizeObserver(draw).observe(treemap);
    else draw();
    const showTip = (event: Event) => {
      const tile = (event.target as HTMLElement).closest<HTMLElement>(".tile");
      if (tile) $("size-tip").textContent = tile.dataset["tip"] ?? "";
    };
    for (const type of ["pointerover", "focusin", "click"]) treemap.addEventListener(type, showTip);

    verdict.push(`<span>${kb(sizes.brotli)} brotli.</span>`);
  }

  // Footer
  const logo = config.logo
    ? `<img src="${escape(config.logo.src)}" alt="${escape(config.logo.alt)}" height="64" />`
    : "";
  $("footer").innerHTML = `${
    config.logo?.href && logo
      ? `<a href="${escape(config.logo.href)}" aria-label="${escape(config.logo.alt)}">${logo}</a>`
      : logo
  }<p>${escape(config.footer)}${
    config.repository ? ` <a href="${escape(config.repository)}">Source</a>` : ""
  }</p>`;

  $("verdict").innerHTML = verdict.join(" ") || "No results were published for this run.";
};

const load = async <T>(path: string): Promise<T | null> => {
  try {
    const response = await fetch(path, { cache: "no-store" });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
};

/**
 * Loads the data files next to the page and renders them.
 */
export const start = async (doc: Document = document): Promise<void> => {
  const config = JSON.parse(doc.getElementById("report-config")?.textContent ?? "{}") as PageConfig;
  const [meta, tests, benchmarks, sizes] = await Promise.all([
    load<Meta>("./meta.json"),
    load<TestsReport>("./tests.json"),
    load<BenchmarksReport>("./benchmarks.json"),
    load<SizesReport>("./sizes.json"),
  ]);
  render(doc, { config, meta, tests, benchmarks, sizes });
};

if (typeof document !== "undefined" && document.getElementById("report-config")) await start();
