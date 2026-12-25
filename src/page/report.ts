// The report page's script: reads the data files next to it and renders every section.
// It runs in the browser, so it uses nothing but the DOM.
import type { PageConfig } from "../options.js";
import type {
  BenchmarkProfile,
  BenchmarkTask,
  BenchmarksReport,
  FileEntry,
  Flame,
  FrameGroup,
  Meta,
  ProfilesReport,
  SizesReport,
  TestEntry,
  TestsReport,
} from "../schema.js";
import { clamped, type Duel, isVariant, rank, type Ranking, usable } from "./ranking.js";
import { digits, sizeOf, tall, wide } from "./showcase.js";
import {
  count,
  escape,
  type Failure,
  fileLabel,
  fullName,
  hasProjects,
  plural,
  summarize,
  type Summary,
} from "./summary.js";

/**
 * Everything the page renders.
 */
export interface ReportData {
  config: PageConfig;
  meta: Meta | null;
  tests: TestsReport | null;
  benchmarks: BenchmarksReport | null;
  sizes: SizesReport | null;
  profiles?: ProfilesReport | null;
  /**
   * Data files that are there but couldn't be read.
   */
  unread?: string[];
  /**
   * Whether the reader already scrolled or pressed a key while the data loaded.
   */
  moved?: boolean;
}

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
const kb = (bytes: number): string => `${(bytes / 1000).toFixed(2)} kB`;
// NOTE: Only these keys reach CSS, as custom properties set through the CSSOM, never as markup.
const THEME_VARIABLES: Record<keyof PageConfig["theme"], string> = {
  accent: "--accent",
  accentShade: "--accent-shade",
  highlight: "--highlight-light",
  highlightDark: "--highlight-dark",
  bandText: "--band-ink",
};

/**
 * How long something ran. Empty when the report doesn't say.
 */
const duration = (ms: number | undefined): string =>
  ms === undefined
    ? ""
    : ms >= 1000
      ? `${(ms / 1000).toFixed(1)} s`
      : ms >= 1 || ms === 0
        ? `${ms.toFixed(0)} ms`
        : "<1 ms";

/**
 * The most failures shown at the top before the rest are folded.
 */
const FAILURES = 12;

const failureItem = ({ title, where, text }: Failure, open: boolean): string => {
  const [first = "", ...rest] = text.split("\n");
  const more = rest.join("\n").trimEnd();
  return `<li><h2>${escape(title)}</h2><p>${escape(where)}</p>${
    more
      ? `<details class="error"${open ? " open" : ""}><summary><i class="chev"></i><code>${escape(first)}</code></summary><pre tabindex="0">${escape(more)}</pre></details>`
      : `<div class="error"><code>${escape(first)}</code></div>`
  }</li>`;
};

const failureList = (failures: Failure[], id: string): string => {
  if (!failures.length) return "";
  const items = failures.map((failure) => failureItem(failure, failures.length === 1));
  const rest = items.slice(FAILURES);
  return `<div id="${id}"><ul class="failures">${items.slice(0, FAILURES).join("")}</ul>${
    rest.length
      ? `<details class="rest"><summary><i class="chev"></i>${count(rest.length)} more</summary><ul class="failures">${rest.join("")}</ul></details>`
      : ""
  }</div>`;
};

/**
 * The page's top: the score around the caliper, or what there is to fix.
 */
const topOf = (
  summary: Summary,
  config: PageConfig,
  run: string,
  unread: string[],
  slowest: number | null
): string => {
  const { score, size, tests, benchmarks, failures, broken } = summary;
  const notes = unread.length
    ? `<p>${escape(unread.join(", "))} couldn't be read, so its results are missing here.</p>`
    : "";
  const first = `First in ${count(benchmarks.first)} of ${plural(benchmarks.compared, "benchmark")}`;
  const skipped = tests.skipped ? `<a href="#skipped">${count(tests.skipped)} skipped</a>` : "";
  if (failures.length) {
    const links = [
      ...(benchmarks.compared
        ? [
            `<p><b>${count(benchmarks.first)}/${count(benchmarks.compared)}</b>benchmarks first</p>`,
            ...(benchmarks.behind
              ? [
                  `<a href="#kind=behind"><b>${count(benchmarks.behind)}</b>${escape(config.subject)} is slower</a>`,
                ]
              : []),
            ...(benchmarks.tie
              ? [`<a href="#kind=tie"><b>${count(benchmarks.tie)}</b>too close to call</a>`]
              : []),
          ]
        : []),
      ...(size === null ? [] : [`<a href="#size"><b>${sizeOf(size).text}</b>brotlied</a>`]),
      ...(tests.skipped
        ? [`<a href="#skipped"><b>${count(tests.skipped)}</b>tests skipped</a>`]
        : []),
      ...(slowest === null
        ? []
        : [`<a href="#slowest"><b>${duration(slowest)}</b>the slowest test</a>`]),
    ];
    return `<section class="plate"><div class="wrap"><div class="count">${digits(failures.length)}<div><h1><span class="vh">${count(failures.length)} </span>to fix</h1><p id="verdict">${escape(broken.join(", "))}.${
      tests.total ? ` ${plural(tests.passed, "test")} passed.` : ""
    }</p>${notes}<p class="note" id="run">${run}</p></div></div><div>${failureList(
      failures.filter(({ from }) => from === "tests"),
      "test-failures"
    )}${failureList(
      failures.filter(({ from }) => from === "benchmarks"),
      "failed-benchmarks"
    )}</div></div></section>${links.length ? `<section class="strip" aria-label="The rest of the run"><div class="wrap">${links.join("")}</div></section>` : ""}`;
  }
  const said = [
    ...(benchmarks.compared ? [first] : []),
    ...(tests.total ? [`${plural(tests.passed, "test")} passed`] : []),
    ...(size === null ? [] : [`${sizeOf(size).text} brotlied`]),
    ...(!benchmarks.compared && benchmarks.total && !tests.total
      ? [plural(benchmarks.total, "benchmark")]
      : []),
  ].join(". ");
  const verdict = said ? `${said}.` : "No results were published for this run.";
  if (!score)
    return `<section class="poster paper"><div class="wrap"><h1 class="plain" id="verdict">${escape(verdict)}</h1>${notes}<div class="facts"><p id="run">${run}</p></div></div></section>`;
  const facts = [
    ...(score.counts === "benchmarks" && tests.total
      ? [`${plural(tests.passed, "test")} passed`]
      : []),
    ...(skipped ? [skipped] : []),
    ...(benchmarks.close
      ? [
          `${count(benchmarks.close)} ${benchmarks.close === 1 ? "first" : "firsts"} too close to call`,
        ]
      : []),
  ];
  return `<section class="poster paper"><div class="wrap"><h1 class="vh" id="verdict">${escape(verdict)}</h1><div class="art" aria-hidden="true">${wide(score.first, score.of, size)}${tall(score.first, score.of, size)}</div>${notes}<div class="facts"><p aria-hidden="true"><b>Score</b> ${
    score.counts === "benchmarks"
      ? `benchmarks ${escape(config.subject)} is first in, of all compared`
      : "tests passed, of all"
  }${size === null ? "" : `<span><b>Caliper</b> bundle size, brotlied</span>`}</p>${
    facts.length ? `<p>${facts.join(", ")}</p>` : ""
  }<p id="run">${run}</p></div></div></section>`;
};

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
  let rest = items.map((item) => ({
    ...item,
    area: total ? (item.value / total) * w * h : 0,
  }));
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
 * Fills a list when it's first opened: a run can have many thousands of tests.
 */
const lazy = (details: Element, draw: () => string) =>
  details.addEventListener("toggle", () => {
    const body = details.lastElementChild!;
    if (!body.hasChildNodes()) body.innerHTML = draw();
  });

/**
 * The tests of a list in one state.
 */
const inState = (list: TestEntry[], state: string) =>
  list.filter((test) => test.state === state).length;

/**
 * A closed list below the folders.
 */
const fold = (id: string, name: string, note: string) =>
  `<details class="fold" id="${id}"><summary><i class="chev"></i><span class="folder-name">${name}</span><span class="folder-count">${note}</span></summary><ul class="list"></ul></details>`;

/**
 * A line of a list, its text at the start and its value at the end.
 */
const line = (name: string, end: string) =>
  `<li><span>${escape(name)}</span><span>${end}</span></li>`;

/**
 * The sentence above the bars.
 */
const sentence = (kind: string, text: string) => `<p class="ratio ${kind}">${escape(text)}</p>`;

/**
 * Where a factor is on the chart, in percent of its width.
 */
const placeOf = (factor: number): string =>
  (((Math.max(-2, Math.min(4, Math.log10(factor))) + 2) / 6) * 100).toFixed(2);

/**
 * Renders the report into a document that has the page template's elements.
 */
export const render = (
  doc: Document,
  data: ReportData
): { attachProfiles: (profiles: ProfilesReport) => void } => {
  let attachProfiles: ((report: ProfilesReport) => void) | undefined;
  const { config, meta, tests, benchmarks, sizes, profiles = null } = data;
  const win = doc.defaultView;
  const $ = (id: string) => doc.getElementById(id) as HTMLElement;
  const subject = config.subject;
  const summary = summarize(data);

  for (const [key, variable] of Object.entries(THEME_VARIABLES))
    doc.documentElement.style.setProperty(variable, config.theme[key as keyof PageConfig["theme"]]);
  doc.title = `${config.title} reports`;
  $("title").textContent = config.title;
  $("title").title = config.title;
  $("tests-lede").textContent = config.descriptions.tests;
  $("size-lede").textContent = config.descriptions.size;

  // NOTE: The choice is the igan sites' own, kept under their key. Without one the page follows the
  // system.
  const root = doc.documentElement;
  const isDark = () =>
    root.dataset["theme"]
      ? root.dataset["theme"] === "dark"
      : (win?.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  const press = () => $("theme").setAttribute("aria-pressed", String(isDark()));
  press();
  $("theme").addEventListener("click", () => {
    root.dataset["theme"] = isDark() ? "light" : "dark";
    press();
    try {
      win?.localStorage.setItem("starlight-theme", root.dataset["theme"]);
    } catch {
      // NOTE: Storage can be blocked, the choice then lasts until the page is closed.
    }
  });

  // The top, with the run's details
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
  if (meta?.date)
    runParts.push(
      `${escape(
        new Date(meta.date).toLocaleString("en", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "UTC",
        })
      )} UTC`
    );
  $("top").innerHTML = topOf(
    summary,
    config,
    runParts.join(", "),
    data.unread ?? [],
    (tests?.files ?? [])
      .flatMap((file) => file.tests)
      .reduce<number | null>(
        (most, { duration: time }) =>
          time === undefined || (most !== null && most >= time) ? most : time,
        null
      )
  );

  // Tests
  if (!tests) {
    $("tests-body").innerHTML =
      `<p class="empty">No test results yet. Run <code>vitest run</code> with the reporter to add them.</p>`;
  } else {
    const projects = hasProjects(tests.files);
    const indexOf = new Map(tests.files.map((file, index) => [file, index]));
    const marksOf = (list: TestEntry[], unloaded: string) => {
      const failed = inState(list, "failed");
      const marks = [failed ? `${count(failed)} failed` : "", unloaded].filter(Boolean).join(", ");
      return marks ? `, <span class="fail">${marks}</span>` : "";
    };

    const strip = (file: FileEntry): string => {
      const base = file.path.slice(file.path.lastIndexOf("/") + 1);
      const name = projects && file.project ? `[${file.project}] ${base}` : base;
      const skipped = inState(file.tests, "skipped") + inState(file.tests, "pending");
      const time = duration(file.duration);
      const error = file.errors.length
        ? file.tests.length
          ? "error outside tests"
          : "didn't load"
        : "";
      return `<details class="file" data-file="${indexOf.get(file)}"><summary><i class="chev"></i><span class="name" title="${escape(fileLabel(file, projects))}">${escape(name)}</span><span class="total">${plural(file.tests.length, "test")}${marksOf(file.tests, error)}${skipped ? `, ${count(skipped)} skipped` : ""}${time ? `, ${time}` : ""}</span></summary><ul class="list"></ul></details>`;
    };
    const block = (file: FileEntry): string => {
      const failed = file.errors.length || file.tests.some((test) => test.state === "failed");
      const skipped = file.tests.some((test) => test.state !== "passed");
      const size = file.tests.length;
      return `<i${failed ? ' class="failed"' : skipped ? ' class="skipped"' : ""} style="flex:${size || 1} 1 ${Math.max(5, Math.round(size / 2.2))}px" title="${escape(`${fileLabel(file, projects)}: ${plural(size, "test")}`)}"></i>`;
    };

    // NOTE: Files are grouped by the folders of their paths, relative to the project root. A folder
    // whose only child is another folder joins it ("tests/unit"). A folder starts collapsed unless a
    // test or a file inside it failed, so a failure is never hidden. A lone folder around all the
    // others starts open too, as it says nothing by itself.
    type Folder = { folders: Map<string, Folder>; files: FileEntry[] };
    const tree: Folder = { folders: new Map(), files: [] };
    for (const file of tests.files) {
      let folder = tree;
      for (const part of file.path.split("/").slice(0, -1).filter(Boolean)) {
        if (!folder.folders.has(part)) folder.folders.set(part, { folders: new Map(), files: [] });
        folder = folder.folders.get(part)!;
      }
      folder.files.push(file);
    }
    const within = (folder: Folder): FileEntry[] => [
      ...folder.files,
      ...[...folder.folders.values()].flatMap(within),
    ];
    const group = (folder: Folder): string =>
      [...folder.folders]
        .map(([first, child]) => {
          let name = first;
          while (!child.files.length && child.folders.size === 1) {
            const [[next, only]] = [...child.folders] as [[string, Folder]];
            name += `/${next}`;
            child = only;
          }
          const files = within(child);
          const inside = files.flatMap((file) => file.tests);
          const unloaded = files.filter((file) => file.errors.length).length;
          const marks = marksOf(inside, unloaded ? `${plural(unloaded, "file")} with errors` : "");
          const lone = folder === tree && !tree.files.length && tree.folders.size === 1;
          const around = lone && !child.files.length;
          const times = files.map((file) => file.duration);
          const time = times.some((each) => each !== undefined)
            ? duration(times.reduce<number>((sum, each) => sum + (each ?? 0), 0))
            : "";
          return `<details class="fold" data-folder${marks || around ? " open" : ""}><summary><i class="chev"></i><span class="folder-name">${escape(name)}/</span><span class="folder-count">${plural(inside.length, "test")}${marks}${time ? `, ${time}` : ""}</span>${around ? "" : `<span class="blocks" aria-hidden="true">${files.map(block).join("")}</span>`}</summary><div class="folder-body">${group(child)}</div></details>`;
        })
        .join("") + folder.files.map(strip).join("");

    const every = tests.files.flatMap((file) => file.tests.map((test) => ({ file, test })));
    const skipped = every.filter(
      ({ test }) => test.state === "skipped" || test.state === "pending"
    );
    const timed = every.filter(({ test }) => test.duration !== undefined);
    const slowest = timed.toSorted((a, b) => b.test.duration! - a.test.duration!).slice(0, 10);
    $("tests-body").innerHTML = tests.files.length
      ? `<div class="suite">${group(tree)}${
          slowest.length
            ? fold("slowest", "Slowest tests", `${duration(slowest[0]!.test.duration)} and down`)
            : ""
        }${skipped.length ? fold("skipped", "Skipped tests", plural(skipped.length, "test")) : ""}</div>`
      : `<p class="empty">The test report has no files.</p>`;

    for (const details of doc.querySelectorAll<HTMLElement>(".file[data-file]"))
      lazy(details, () => {
        const file = tests.files[Number(details.dataset["file"])]!;
        return (
          file.tests
            .map((test) =>
              line(
                fullName(test),
                test.state === "passed"
                  ? duration(test.duration)
                  : `<span${test.state === "failed" ? ' class="fail"' : ""}>${escape(test.state)}</span>`
              )
            )
            .join("") || line("No tests, the file didn't load.", "")
        );
      });
    const fill = (id: string, list: typeof every, end: (test: TestEntry) => string) => {
      if ($(id))
        lazy($(id), () => list.map(({ test }) => line(fullName(test), end(test))).join(""));
    };
    fill("slowest", slowest, (test) => duration(test.duration));
    fill("skipped", skipped, () => "");
  }

  // NOTE: A link to a closed list opens it.
  const openTarget = () => {
    const id = win?.location.hash.slice(1);
    // NOTE: A `#kind=` link is about the benchmarks, whatever kind it names.
    const target = id ? doc.getElementById(id.startsWith("kind=") ? "bill" : id) : null;
    if (target?.tagName !== "DETAILS") return target;
    (target as HTMLDetailsElement).open = true;
    target.scrollIntoView?.({ block: "center" });
    return null;
  };
  win?.addEventListener("hashchange", openTarget);

  // Benchmarks
  // NOTE: Without benchmark results the section isn't shown at all, a project may have none.
  if (benchmarks) {
    type Scenario = {
      title: string;
      area: string;
      tasks: BenchmarkTask[];
      /**
       * The file, project and name profiles are matched by.
       */
      key: string;
      ranking: Ranking;
    };
    const areas = new Map<string, Scenario[]>();
    const scenarios: Scenario[] = [];
    const projects = hasProjects(benchmarks.files);
    for (const file of benchmarks.files) {
      for (const test of file.tests) {
        for (const benchmark of test.benchmarks) {
          const area = test.suites[0] ?? fileLabel(file, projects);
          if (!areas.has(area)) areas.set(area, []);
          const title = test.suites.length
            ? [...test.suites.slice(1), test.name].join(" › ")
            : benchmark.name.split(" > ").join(" › ");
          const scenario = {
            title: title || benchmark.name,
            area,
            tasks: benchmark.tasks.toSorted((a, b) => b.hz - a.hz),
            key: `${file.project}\0${file.path}\0${benchmark.name}`,
            ranking: rank(benchmark.tasks, subject, config.floor),
          };
          scenarios.push(scenario);
          areas.get(area)!.push(scenario);
        }
      }
    }
    const { compared } = summary.benchmarks;
    // NOTE: The fastest other library, or the one the reader picked as the opponent.
    let opponent = "";
    const duelOf = ({ ranking }: Scenario): Duel | null =>
      opponent ? (ranking.duels.find(({ name }) => name === opponent) ?? null) : ranking.best;

    const result = (scenario: Scenario): string => {
      const { ranking } = scenario;
      const duel = duelOf(scenario);
      if (duel) return `<i class="dot ${duel.outcome}"></i>${escape(duel.text)}`;
      const [one, two] = ranking.contenders;
      const text = opponent
        ? "didn't run"
        : ranking.allAtFloor
          ? "too fast to measure"
          : ranking.own || !one || !two
            ? "nothing to compare"
            : ranking.tied(one, two)
              ? "too close to call"
              : `${escape(one.name)}, by ${ranking.lead(one, two)}`;
      return `<i class="dot none"></i>${text}`;
    };

    const ratioOf = ({ ranking }: Scenario): string => {
      const { best, contenders, floor, allAtFloor, own } = ranking;
      const net = floor ? ", net of the harness floor" : "";
      if (allAtFloor) return sentence("even", "At the harness floor");
      if (best)
        return best.outcome === "tie"
          ? sentence("even", `Too close to call with ${best.name}${net}`)
          : sentence(best.outcome, `${best.text} than ${best.name}${net}`);
      const [one, two] = contenders;
      if (!one || !two) return sentence("even", "Single benchmark");
      return ranking.tied(one, two)
        ? sentence("even", `${one.name} and ${two.name} are too close to call${net}`)
        : sentence(
            "even",
            `${one.name} leads, ${ranking.lead(one, two)} ahead of ${two.name}${net}${own && isVariant((one === own ? two : one).name, subject) ? ". The same library, so it isn't counted" : ""}`
          );
    };

    const card = (scenario: Scenario, columns: number): string => {
      const { title, area, tasks, ranking } = scenario;
      const { named, floor, contenders, own, speed } = ranking;
      const top = Math.max(0, ...contenders.map(speed));
      const rows = tasks
        .map((task) => {
          const isFloor = named === task;
          const counted = contenders.includes(task);
          const share = counted && top ? speed(task) / top : 0;
          const classes = [
            task === own ? "subject" : "",
            counted && task.hz === contenders[0]?.hz ? "best" : "",
            isFloor ? "floor" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const label = isFloor ? `${task.name} (harness floor)` : task.name;
          const tip =
            floor && counted
              ? `${task.name}: ${clamped(task, floor) ? "≤ " : ""}${(1e9 / speed(task)).toFixed(1)} ns net per operation`
              : label;
          const rate = usable(task)
            ? `${ops(task.hz)} <small>±${task.rme.toFixed(1)}%</small>`
            : "no result";
          return `<li${classes ? ` class="${classes}"` : ""} data-task="${escape(task.name)}"><span class="lib" title="${escape(tip)}">${escape(
            label
          )}</span><span class="bar-line"><i style="width: ${(share * 100).toFixed(1)}%"></i></span><span class="ops">${rate}</span></li>`;
        })
        .join("");
      const places = Array.from({ length: columns }, (_, index) => {
        const task = contenders[index];
        if (!task) return "<td></td>";
        const near = [contenders[index - 1], contenders[index + 1]];
        const tie = near.some((other) => other && ranking.tied(task, other));
        return `<td>${tie ? `<i title="Too close to call">=</i>` : ""}<span${task === own ? ' class="mine"' : ""}>${escape(task.name)}</span> <small>${ops(task.hz)}</small></td>`;
      }).join("");
      const search = [title, ...tasks.map((task) => task.name)].join(" ").toLowerCase();
      return `<tbody class="card" data-scenario="${scenarios.indexOf(scenario)}" data-search="${escape(search)}" data-area-name="${escape(area.toLowerCase())}"><tr class="row"><th scope="row"><h4><button type="button" aria-expanded="false">${escape(title)}</button></h4></th>${places}<td class="result">${result(scenario)}</td></tr><tr class="more"><td colspan="${columns + 2}"><div class="detail"><div>${ratioOf(scenario)}<ul class="bars" aria-label="Operations per second">${rows}</ul></div></div></td></tr></tbody>`;
    };

    // The chart: one mark per benchmark, on a logarithmic scale from 100 times slower to 10,000
    // times faster.
    const sorted = [...areas].toSorted(
      ([, a], [, b]) =>
        b.filter(({ ranking }) => ranking.best).length -
        a.filter(({ ranking }) => ranking.best).length
    );
    $("bench-body").innerHTML = sorted
      .map(([area, items]) => {
        const races = items.filter(({ ranking }) => ranking.best);
        const wins = races.filter(({ ranking }) => ranking.first).length;
        const said = races.length
          ? `${escape(subject)} is first in ${wins} of ${races.length}`
          : plural(items.length, "scenario");
        const columns = Math.min(
          3,
          Math.max(1, ...items.map(({ ranking }) => ranking.contenders.length))
        );
        const heads = columns === 1 ? ["Speed"] : ["First", "Second", "Third"].slice(0, columns);
        const track = compared
          ? `<span class="track" aria-hidden="true">${races
              .map(
                ({ ranking }, index) =>
                  `<i class="${ranking.best!.outcome}" data-mark="${scenarios.indexOf(races[index]!)}" style="left:${placeOf(ranking.best!.factor)}%"></i>`
              )
              .join("")}</span>`
          : "";
        return `<details class="area" data-area><summary><h3><i class="chev"></i>${escape(area)}</h3>${track}<span class="area-summary" title="${said}">${
          !compared ? said : races.length ? `${wins}/${races.length}` : "–"
        }</span></summary><div class="cards"><table class="results"><thead><tr><th scope="col">Benchmark</th>${heads.map((head) => `<th scope="col">${head}</th>`).join("")}<th scope="col" class="against-whom">${compared ? `${escape(subject)} is` : "Result"}</th></tr></thead>${items.map((item) => card(item, columns)).join("")}</table></div></details>`;
      })
      .join("");
    $("benchmarks").hidden = !areas.size;
    $("to-benchmarks").hidden = !areas.size;
    $("benchmarks").classList.toggle("plain-bench", !compared);

    const lone = summary.benchmarks.total - compared;
    const lede = [config.descriptions.benchmarks];
    if (compared)
      lede.push(
        "Pick an opponent. A name is as big as the number of benchmarks it's first in.",
        ...(lone
          ? [
              `${count(lone)} more ${lone === 1 ? "has" : "have"} nothing to compare, so ${lone === 1 ? "it doesn't" : "they don't"} count.`,
            ]
          : [])
      );
    const writeLede = () => ($("bench-lede").textContent = lede.filter(Boolean).join(" "));
    writeLede();

    // NOTE: Works on what was drawn: places the marks, the results and the counts for the opponent
    // and the filters.
    const cardOf = (index: number) =>
      doc.querySelector<HTMLElement>(`.card[data-scenario="${index}"]`)!;
    const expand = (element: HTMLElement, open: boolean) => {
      const button = element.querySelector("h4 button")!;
      if ((button.getAttribute("aria-expanded") === "true") === open) return;
      button.setAttribute("aria-expanded", String(open));
      element.classList.toggle("open", open);
      if (open) drawDetail(Number(element.dataset["scenario"]), element);
    };
    let peek: ((index: number) => string) | null = null;
    const drawDetail = (index: number, element: HTMLElement) => {
      const detail = element.querySelector<HTMLElement>(".detail")!;
      const { best } = scenarios[index]!.ranking;
      if (!detail.querySelector(".gauge") && best && best.outcome !== "tie")
        detail.firstElementChild!.insertAdjacentHTML("afterbegin", gaugeOf(best));
      if (!detail.querySelector(".peek"))
        detail.insertAdjacentHTML("beforeend", peek?.(index) ?? "");
    };
    $("bench-body").addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const mark = target.closest<HTMLElement>("[data-mark]");
      const row = target.closest<HTMLElement>(".row");
      if (mark) {
        // NOTE: A mark opens its own result, not the section it sits in the title of.
        event.preventDefault();
        const element = cardOf(Number(mark.dataset["mark"]));
        reveal(element);
        expand(element, true);
        element.scrollIntoView?.({ block: "center" });
        element.querySelector<HTMLElement>("h4 button")?.focus({ preventScroll: true });
        $("tip").hidden = true;
      } else if (row) {
        const element = row.closest<HTMLElement>(".card")!;
        expand(element, !element.classList.contains("open"));
      }
    });

    if (compared) {
      const standings = new Map<string, number>();
      for (const { ranking } of scenarios) {
        if (!ranking.best) continue;
        for (const { name } of ranking.duels) standings.set(name, standings.get(name) ?? 0);
        if (!ranking.first) standings.set(ranking.best.name, standings.get(ranking.best.name)! + 1);
      }
      const others = [...standings].toSorted((a, b) => b[1] - a[1]);
      const most = Math.max(1, ...others.map(([, wins]) => wins));
      $("bill").hidden = false;
      $("us").textContent = subject;
      // NOTE: A long name gets smaller letters, so it stays on one line on most screens.
      $("us").style.setProperty("--fit", `${Math.min(6.6, 46 / subject!.length).toFixed(2)}vw`);
      $("them").innerHTML =
        others.length > 1
          ? `<label style="--z:0.55"><input type="radio" name="opponent" value="" checked /><span>the best other</span></label>${others
              .map(
                ([name, wins]) =>
                  `<label class="${wins ? "" : "never"}" style="--z:${(wins / most).toFixed(2)}"><input type="radio" name="opponent" value="${escape(name)}" /><span>${escape(name)}${wins ? ` <small>${wins}</small>` : ""}</span></label>`
              )
              .join("")}`
          : `<label style="--z:1"><input type="radio" name="opponent" value="" checked /><span>${escape(others[0]![0])}${others[0]![1] ? ` <small>${others[0]![1]}</small>` : ""}</span></label>`;
      if (others.length === 1) lede.splice(1, 1);
      writeLede();
      $("axis").hidden = false;
      $("axis").querySelector(".scale")!.innerHTML = [
        [0.01, "100× slower"],
        [0.1, "10×"],
        [1, "even"],
        [10, "10×"],
        [100, "100×"],
        [1000, "1,000× faster"],
      ]
        .map(
          ([factor, label], index) =>
            `<b${[1, 3, 4].includes(index) ? ' class="mid"' : ""} style="left:${placeOf(factor as number)}%">${label}</b>`
        )
        .join("");
      $("outcome-label").hidden = false;
      $("outcome").innerHTML = [
        ["", "every result"],
        ["ahead", `where ${escape(subject)} is faster`],
        ["behind", `where ${escape(subject)} is slower`],
        ["tie", "too close to call"],
      ]
        .map(([value, label]) => `<option value="${value}">${label}</option>`)
        .join("");
      $("key").hidden = false;

      const tip = $("tip");
      doc.addEventListener("pointermove", (event) => {
        const mark = (event.target as HTMLElement).closest?.<HTMLElement>("[data-mark]");
        tip.hidden = !mark;
        if (!mark) return;
        const scenario = scenarios[Number(mark.dataset["mark"])]!;
        const duel = duelOf(scenario);
        tip.textContent = duel
          ? `${scenario.title}: ${duel.text} ${duel.outcome === "tie" ? "with" : "than"} ${duel.name}`
          : scenario.title;
        tip.style.left = `${Math.min(event.clientX + 12, (win?.innerWidth ?? 0) - tip.offsetWidth - 8)}px`;
        tip.style.top = `${event.clientY + 18}px`;
      });
    }
    /**
     * Draws the chart again for the results that are shown.
     */
    const chart = (shows: (index: number) => boolean) => {
      if (!compared) return;
      const totals = { ahead: 0, tie: 0, behind: 0 };
      for (const area of areaList) {
        let races = 0;
        let wins = 0;
        for (const mark of area.querySelectorAll<HTMLElement>("[data-mark]")) {
          const index = Number(mark.dataset["mark"]);
          const duel = duelOf(scenarios[index]!);
          mark.hidden = !duel || !shows(index);
          if (!duel) continue;
          races += 1;
          if (opponent ? duel.outcome === "ahead" : scenarios[index]!.ranking.first) wins += 1;
          mark.className = duel.outcome;
          mark.style.left = `${placeOf(duel.factor)}%`;
          if (!mark.hidden) totals[duel.outcome] += 1;
        }
        const end = area.querySelector<HTMLElement>(".area-summary")!;
        end.textContent = races ? `${wins}/${races}` : "–";
        end.title = races
          ? `${subject} is ${opponent ? `faster than ${opponent}` : "first"} in ${wins} of ${races}`
          : "Nothing to compare";
        area.querySelector(".track")?.classList.toggle("none", opponent !== "" && !races);
      }
      $("axis-count").textContent = opponent ? "faster in" : "first in";
      $("key").innerHTML = (
        [
          ["ahead", `${escape(subject)} is faster`],
          ["tie", "too close to call"],
          ["behind", `${escape(subject)} is slower`],
        ] as const
      )
        .map(([kind, label]) => `<li><i class="${kind}"></i>${label}, <b>${totals[kind]}</b></li>`)
        .join("");
    };

    // NOTE: Every section starts collapsed. A search opens the sections with a match and hides the
    // cards and sections without one; clearing it puts each section back as it was when the search
    // started, or as the reader left them during it. This is display only, the verdicts above are
    // already written. The sections' states are taken when a search starts, and during it only the
    // reader's clicks on a section's title (a mouse click, Enter or Space) are recorded. `toggle`
    // events aren't used: they fire later, in a task the browser orders as it likes, so they can't
    // tell the reader's own toggles from the search's. A section opened by find-in-page during a
    // search therefore isn't remembered when the search is cleared.
    const areaList = [...doc.querySelectorAll<HTMLElement>("[data-area]")] as HTMLDetailsElement[];
    const cardLists = new Map(
      areaList.map((area) => [area, [...area.querySelectorAll<HTMLElement>(".card")]])
    );
    let before: Map<HTMLDetailsElement, boolean> | null = null;
    // NOTE: Opens every section around an element, so it can be scrolled to and focused. A search
    // that hid the element is cleared first, since an element hidden by it can't be reached either.
    // A section it opens during a search, one that was closed, stays open when the search is cleared.
    const reveal = (element: HTMLElement | null) => {
      if (!element) return;
      if (element.closest("[hidden]")) {
        const filter = $("filter") as HTMLInputElement;
        filter.value = "";
        if (compared) ($("outcome") as HTMLSelectElement).value = "";
        filter.dispatchEvent(new (win?.Event ?? Event)("input"));
      }
      const inside = element.closest<HTMLElement>(".more")?.closest<HTMLElement>(".card");
      if (inside) expand(inside, true);
      for (
        let details = element.closest("details");
        details;
        details = details.parentElement?.closest("details") ?? null
      ) {
        if (!details.open && before?.has(details as HTMLDetailsElement))
          before.set(details as HTMLDetailsElement, true);
        details.open = true;
      }
    };
    // NOTE: A click runs before the `<details>` toggles, so the section's next state is the opposite.
    for (const area of areaList)
      area.querySelector(":scope > summary")?.addEventListener("click", () => {
        before?.set(area, !area.open);
      });
    const search = () => {
      const query = ($("filter") as HTMLInputElement).value.trim().toLowerCase();
      const outcome = compared ? ($("outcome") as HTMLSelectElement).value : "";
      const on = query !== "" || outcome !== "";
      if (on && !before) before = new Map(areaList.map((area) => [area, area.open]));
      const shows = (item: HTMLElement) =>
        (!query ||
          item.dataset["areaName"]!.includes(query) ||
          item.dataset["search"]!.includes(query)) &&
        (!outcome || duelOf(scenarios[Number(item.dataset["scenario"])]!)?.outcome === outcome);
      const shown = new Set<number>();
      for (const area of areaList) {
        const cards = cardLists.get(area) ?? [];
        let hits = 0;
        for (const item of cards) {
          item.hidden = !shows(item);
          if (item.hidden) continue;
          hits += 1;
          shown.add(Number(item.dataset["scenario"]));
        }
        area.hidden = !hits;
        if (on) area.open = hits > 0;
        else if (before) area.open = before.get(area) ?? false;
      }
      if (!on) before = null;
      $("bench-none").hidden = !on || shown.size > 0;
      $("bench-count").textContent = on && shown.size ? plural(shown.size, "benchmark") : "";
      chart((index) => shown.has(index));
    };
    $("filter").addEventListener("input", search);
    $("outcome").addEventListener("change", search);
    $("them").addEventListener("change", (event) => {
      opponent = (event.target as HTMLInputElement).value;
      for (const item of doc.querySelectorAll<HTMLElement>(".card"))
        item.querySelector(".result")!.innerHTML = result(
          scenarios[Number(item.dataset["scenario"])]!
        );
      for (const head of doc.querySelectorAll(".against-whom"))
        head.textContent = opponent ? `Against ${opponent}` : `${subject} is`;
      search();
    });
    chart(() => true);

    // NOTE: `#kind=behind` and `#kind=tie` show only those results, the failing top links to them.
    const kindFromHash = () => {
      const kind = win?.location.hash.match(/^#kind=(ahead|behind|tie)$/)?.[1];
      if (!kind || !compared) return;
      ($("outcome") as HTMLSelectElement).value = kind;
      search();
    };
    kindFromHash();
    win?.addEventListener("hashchange", () => {
      kindFromHash();
      if (win.location.hash.startsWith("#kind=")) $("bill").scrollIntoView?.();
    });

    // NOTE: Profiles come after the page is drawn (`profiles.json` is the largest file), each
    // profiled row gets a button that opens its flame graph. They match benchmarks by file, project
    // and name, in order when a name repeats.
    attachProfiles = (report) => {
      const lists = new Map<string, BenchmarkProfile[]>();
      for (const file of report.files)
        for (const benchmark of file.benchmarks) {
          const key = `${file.project}\0${file.path}\0${benchmark.name}`;
          if (!lists.has(key)) lists.set(key, []);
          lists.get(key)!.push(benchmark);
        }
      const matched = new Map<number, BenchmarkProfile>();
      // NOTE: A profile's link is its benchmark's name and the library, `~2` on for a name that
      // repeats, so it survives new runs and reads in a URL.
      const ids = new Map<string, number>();
      const idOf = new Map<number, string>();
      scenarios.forEach((scenario, index) => {
        const profile = lists.get(scenario.key)?.shift();
        if (!profile) return;
        const profiled = new Set(
          profile.tasks.filter((task) => task.cpu || task.memory).map((task) => task.name)
        );
        const article = doc.querySelector(`.card[data-scenario="${index}"]`);
        if (!profiled.size || !article) return;
        matched.set(index, profile);
        let id = profile.name;
        for (let n = 2; ids.has(id); n++) id = `${profile.name}~${n}`;
        ids.set(id, index);
        idOf.set(index, id);
        article.querySelector(".bars")?.classList.add("profiled");
        for (const row of article.querySelectorAll<HTMLElement>(".bars li")) {
          const task = row.dataset["task"] ?? "";
          if (!profiled.has(task)) {
            row.append(doc.createElement("span"));
            continue;
          }
          // NOTE: The button covers its whole row, so a click anywhere on it opens the flame graph.
          row.classList.add("flame-row");
          const label = doc.createElement("button");
          label.type = "button";
          label.className = "flame-open";
          label.textContent = "Profile";
          label.setAttribute(
            "aria-label",
            `Profile of ${task}, ${row.querySelector(".ops")?.firstChild?.textContent?.trim() ?? ""} operations per second: CPU and memory flame graph for ${scenario.title}`
          );
          row.append(label);
        }
      });
      if (!matched.size) return;
      $("bench-body").classList.add("profiled");
      const link = doc.createElement("a");
      link.href = "./profiles.json";
      link.textContent = "profiles.json";
      const nav = $("links");
      const source = config.repository
        ? [...nav.querySelectorAll("a")].find((item) => item.textContent === "Source")
        : undefined;
      nav.insertBefore(link, source ?? null);
      const jump = doc.createElement("a");
      jump.href = "#benchmarks";
      jump.textContent = "Flame graphs";
      nav.insertBefore(jump, nav.firstChild);
      lede.push("Open a result and click a library for its CPU and memory flame graph.");
      writeLede();
      peek = (index) => {
        const profile = matched.get(index);
        const task =
          profile?.tasks.find((item) => item.name === subject && item.cpu) ??
          profile?.tasks.find((item) => item.cpu);
        return task?.cpu?.stacks.length ? peekOf(report, task.name, task.cpu, subject) : "";
      };
      for (const item of doc.querySelectorAll<HTMLElement>(".card.open"))
        drawDetail(Number(item.dataset["scenario"]), item);

      const setHash = (hash: string) => {
        if (!win) return;
        const url = `${win.location.pathname}${win.location.search}${hash}`;
        win.history.replaceState(null, "", url);
      };
      let current: number | undefined;
      const show = profileViewer(
        doc,
        report,
        subject,
        (task) => {
          const id = current === undefined ? undefined : idOf.get(current);
          setHash(
            task === null || id === undefined
              ? ""
              : `#profile=${encodeURIComponent(id)}/${encodeURIComponent(task)}`
          );
        },
        reveal
      );
      const open = (index: number, task: string, from: HTMLElement | null) => {
        const profile = matched.get(index);
        if (!profile) return false;
        current = index;
        reveal(from);
        show(scenarios[index]!.title, profile, task, from);
        return true;
      };
      const openRow = (row: HTMLElement) =>
        open(
          Number(row.closest<HTMLElement>(".card")?.dataset["scenario"]),
          row.dataset["task"] ?? "",
          row.querySelector<HTMLElement>(".flame-open")
        );
      $("bench-body").addEventListener("click", (event) => {
        const from = (event.target as HTMLElement).closest<HTMLElement>(".flame-row, .peek");
        if (from) openRow(from);
      });

      // NOTE: `#profile=<benchmark>/<library>` opens that flame graph, e.g. from a shared link.
      const fromHash = () => {
        const match = win?.location.hash.match(/^#profile=([^/]*)\/(.*)$/);
        if (!match) return;
        try {
          const index = ids.get(decodeURIComponent(match[1]!));
          const task = decodeURIComponent(match[2]!);
          if (index === undefined) return;
          const row = doc.querySelector<HTMLElement>(
            `.card[data-scenario="${index}"] .flame-row[data-task="${CSS_ESCAPE(task)}"] .flame-open`
          );
          reveal(row);
          row?.scrollIntoView?.({ block: "center" });
          open(index, task, row);
        } catch {
          // NOTE: A malformed link opens nothing.
        }
      };
      fromHash();
      win?.addEventListener("hashchange", fromHash);
    };
  }

  // Bundle size
  if (sizes) {
    $("size").hidden = false;
    $("to-size").hidden = false;
    $("two").classList.add("split");
    // NOTE: Per-item brotli sizes are estimates, each item's share of the minified bytes.
    const brotliOf = (bytes: number) => Math.round((bytes / sizes.total) * sizes.brotli);
    // NOTE: Tints of the accent, strongest for the largest file.
    const TINTS = [42, 34, 27, 21, 16, 12, 9];
    const files = sizes.files
      .map(([name, items], index) => {
        const kids = items
          .map(([label, bytes]) => ({ label, bytes }))
          .toSorted((a, b) => b.bytes - a.bytes);
        return {
          name,
          kids,
          bytes: kids.reduce((sum, kid) => sum + kid.bytes, 0),
          color: `color-mix(in srgb, var(--mine) ${TINTS[Math.min(index, TINTS.length - 1)]}%, var(--sheet))`,
        };
      })
      .filter((file) => file.bytes > 0);

    $("size-body").innerHTML =
      `<p class="sub"><b>${kb(sizes.brotli)}</b> minified and brotlied, <b>${kb(sizes.total)}</b> minified.</p>
      <div class="treemap" id="treemap" role="group" aria-label="${escape(`Treemap of ${sizes.bundle} by source file and declaration`)}"></div>
      <p class="note" id="size-tip">Hover, tap or use the arrow keys for a piece's exact size.</p>
      <table>
        <thead><tr><th scope="col">File</th><th scope="col">Minified</th><th scope="col">≈ Brotli</th><th scope="col">Largest piece</th></tr></thead>
        <tbody>${files
          .map(
            (file) => `<tr><td><code>${escape(file.name)}</code></td>
              <td>${count(file.bytes)} B</td><td>${count(brotliOf(file.bytes))} B</td>
              <td><code>${escape(file.kids[0]?.label ?? "")}</code> ${count(file.kids[0]?.bytes ?? 0)} B</td></tr>`
          )
          .join("")}</tbody>
      </table>`;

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
        const head = region.w > 60 && region.h > 44 ? 20 : 0;
        for (const tile of squarify(
          file.kids.map((kid) => ({ value: kid.bytes, kid })),
          region.x,
          region.y + head,
          region.w,
          region.h - head
        )) {
          const { kid } = tile;
          const labelled = tile.w > 48 && tile.h > 36;
          const tip = `${file.name} › ${kid.label}: ${kid.bytes.toLocaleString("en")} B minified, about ${brotliOf(kid.bytes)} B brotli (${((kid.bytes / sizes.total) * 100).toFixed(1)}%)`;
          html += `<div class="tile" role="img" aria-label="${escape(tip)}" tabindex="${html ? -1 : 0}" style="left:${tile.x.toFixed(1)}px;top:${tile.y.toFixed(1)}px;width:${tile.w.toFixed(1)}px;height:${tile.h.toFixed(1)}px;background:${file.color}">${
            labelled ? `<b>${escape(kid.label)}</b><span>${kid.bytes} B</span>` : ""
          }</div>`;
        }
        if (head)
          html += `<div class="region" aria-hidden="true" style="left:${region.x.toFixed(1)}px;top:${region.y.toFixed(1)}px;width:${region.w.toFixed(1)}px">${escape(file.name)}</div>`;
      }
      treemap.innerHTML = html;
    };
    if (win && "ResizeObserver" in win) new win.ResizeObserver(draw).observe(treemap);
    else draw();
    const showTip = (event: Event) => {
      const tile = (event.target as HTMLElement).closest<HTMLElement>(".tile");
      if (tile) $("size-tip").textContent = tile.getAttribute("aria-label");
    };
    for (const type of ["pointerover", "focusin", "click"]) treemap.addEventListener(type, showTip);
    arrows(treemap, ".tile");
  }

  // Footer
  const links = [
    ...(config.vitestHtml
      ? [{ label: "Open the full Vitest report", href: config.vitestHtml }]
      : []),
    ...config.links,
    ...(tests ? [{ label: "tests.json", href: "./tests.json" }] : []),
    ...(benchmarks ? [{ label: "benchmarks.json", href: "./benchmarks.json" }] : []),
    ...(sizes ? [{ label: "sizes.json", href: "./sizes.json" }] : []),
    ...(config.repository ? [{ label: "Source", href: config.repository }] : []),
  ];
  const logo = config.logo
    ? `<img src="${escape(config.logo.src)}" alt="${escape(config.logo.alt)}" height="40" />`
    : "";
  $("footer").innerHTML = `<div class="about">${
    config.logo?.href && logo
      ? `<a href="${escape(config.logo.href)}" aria-label="${escape(config.logo.alt)}">${logo}</a>`
      : logo
  }<p>${escape(config.footer)}</p></div><div class="data"><nav class="links" id="links" aria-label="Links">${links
    .map(({ label, href }) => `<a href="${escape(href)}">${escape(label)}</a>`)
    .join(
      ""
    )}</nav>${meta ? `<p>Node ${escape(meta.node)}, Vitest ${escape(meta.vitest)}</p>` : ""}</div>`;

  doc.body.classList.remove("loading");
  // NOTE: The browser looked for a link's target before there was one, so the page goes there now. A
  // reader who already moved stays where they are.
  if (!data.moved) openTarget()?.scrollIntoView?.();
  if (profiles) attachProfiles?.(profiles);
  return { attachProfiles: (report) => attachProfiles?.(report) };
};

/**
 * Moves the focus between the pieces of a drawing with the arrow keys, so it is one stop for Tab.
 */
const arrows = (area: HTMLElement, pieces: string) =>
  area.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const at = (event.target as HTMLElement).closest<HTMLElement>(pieces);
    if (!step || !at) return;
    const all = [...area.querySelectorAll<HTMLElement>(pieces)];
    const next = all[all.indexOf(at) + step];
    if (!next) return;
    event.preventDefault();
    at.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });

/**
 * The caliper around how many times faster the subject is, or slower, on a logarithmic ruler.
 */
const gaugeOf = ({ factor, outcome }: Duel): string => {
  const times = Math.max(factor, 1 / factor);
  const tens = Math.max(1, Math.ceil(Math.log10(times) - 0.001));
  const at = (value: number) => 9 + (68 * Math.log10(value)) / tens;
  let ruler = "";
  for (let ten = 0; ten <= tens; ten++) {
    const x = at(10 ** ten);
    // NOTE: No number where the sliding jaw would cover it.
    const covered = x - at(times) > -9 && x - at(times) < 14;
    ruler += `<i style="left:${x}%;height:.65rem"></i>${covered ? "" : `<b style="left:${x}%">${count(10 ** ten)}×</b>`}`;
    if (ten === tens) continue;
    for (let part = 2; part < 10; part++) ruler += `<i style="left:${at(part * 10 ** ten)}%"></i>`;
  }
  return `<div class="gauge paper" aria-hidden="true"><div class="rule">${ruler}</div><div class="gap ${outcome}" style="left:${at(1)}%;width:${at(times) - at(1)}%"></div><img src="./assets/jaw-a.png" alt="" style="right:${100 - at(1)}%" /><img src="./assets/jaw-b.png" alt="" style="left:${at(times)}%" /></div>`;
};

/**
 * A library's own code runs as a package of its name when its benchmarks import the built one.
 */
const groupOf = (node: FlameNode, subject: string | null): FrameGroup =>
  node.group === "dependency" && subject && node.label.startsWith(`${subject}/`)
    ? "own"
    : node.group;

/**
 * A small flame graph of a task's CPU time in an opened result. The whole of it opens the dialog.
 */
const peekOf = (
  report: ProfilesReport,
  task: string,
  flame: Flame,
  subject: string | null
): string => {
  const root = flameTree(flame, report.frames, task);
  let html = "";
  let depth = 0;
  const layout = (node: FlameNode, x: number) => {
    const w = (node.value / root.value) * 100;
    if (w < 1.5 || node.depth > 9) return;
    depth = Math.max(depth, node.depth);
    html += `<span class="fr ${node === root ? "root" : `${groupOf(node, subject)} h${hash(node.label)}`}" style="left:${x.toFixed(2)}%;width:${w.toFixed(2)}%;top:${node.depth * 22}px">${w > 8 ? escape(node.label) : ""}</span>`;
    let left = x;
    for (const child of [...node.children.values()].toSorted((a, b) => b.value - a.value)) {
      layout(child, left);
      left += (child.value / root.value) * 100;
    }
  };
  layout(root, 0);
  return `<div><button type="button" class="peek" data-task="${escape(task)}"><span>Where ${escape(task)} spends ${escape(microseconds(root.value / flame.calls))} a call. <span class="flame-open">Open the profile</span></span><span class="graph" aria-hidden="true" style="height:${(depth + 1) * 22}px">${html}</span></button></div>`;
};

/**
 * Escapes a value for a double-quoted CSS attribute selector.
 */
const CSS_ESCAPE = (value: string): string => value.replace(/["\\]/g, "\\$&");

const GROUP_NAMES: Record<FrameGroup, string> = {
  own: "your code",
  dependency: "other packages",
  runner: "the benchmark and its runner",
  node: "Node.js and V8",
};

const HINT =
  "Hover or focus a frame for its share and time per call. Click to zoom in, click it again to zoom out.";

const microseconds = (value: number): string =>
  value >= 1000
    ? `${(value / 1000).toPrecision(3)} ms`
    : value >= 1
      ? `${value.toPrecision(3)} µs`
      : `${(value * 1000).toPrecision(3)} ns`;
const bytes = (value: number): string =>
  value >= 1e6
    ? `${(value / 1e6).toPrecision(3)} MB`
    : value >= 1000
      ? `${(value / 1000).toPrecision(3)} kB`
      : `${value.toPrecision(3)} B`;

/**
 * One of three shades for a frame, the same for the same label everywhere.
 */
const hash = (text: string): number => {
  let value = 0;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(value) % 3;
};

/**
 * The tooltip text of the frame an event is on.
 */
const tipOf = (target: EventTarget | null): string | undefined =>
  (target as HTMLElement | null)?.closest?.<HTMLElement>(".fr")?.getAttribute("aria-label") ??
  undefined;

interface FlameNode {
  label: string;
  group: FrameGroup;
  value: number;
  self: number;
  depth: number;
  parent: FlameNode | null;
  children: Map<number, FlameNode>;
}

/**
 * Builds the tree of a folded profile, the benchmark function's name at its root.
 */
export const flameTree = (
  flame: Flame,
  frames: ProfilesReport["frames"],
  name: string
): FlameNode => {
  const root: FlameNode = {
    label: name,
    group: "own",
    value: 0,
    self: 0,
    depth: 0,
    parent: null,
    children: new Map(),
  };
  for (const [stack, weight] of flame.stacks) {
    let at = root;
    at.value += weight;
    for (const index of stack.split(";").map(Number)) {
      let next = at.children.get(index);
      if (!next) {
        const [label, group] = frames[index] ?? ["(unknown)", "node"];
        next = {
          label,
          group,
          value: 0,
          self: 0,
          depth: at.depth + 1,
          parent: at,
          children: new Map(),
        };
        at.children.set(index, next);
      }
      next.value += weight;
      at = next;
    }
    at.self += weight;
  }
  return root;
};

/**
 * Sets up the profile dialog: an icicle graph of one benchmark function, CPU or memory, with the
 * other profiled functions of the benchmark a click away. Returns the function that opens it.
 */
const profileViewer = (
  doc: Document,
  profiles: ProfilesReport,
  subject: string | null,
  onChange: (task: string | null) => void = () => {},
  reveal: (element: HTMLElement | null) => void = () => {}
) => {
  const $ = (id: string) => doc.getElementById(id) as HTMLElement;
  const dialog = $("flame") as HTMLDialogElement;
  const graph = $("flame-graph");
  const hover = $("flame-hover");
  const ROW = 22;
  let state: {
    title: string;
    profile: BenchmarkProfile;
    task: string;
    kind: "cpu" | "memory";
    focus: FlameNode | null;
    root: FlameNode | null;
  } | null = null;
  let nodes: FlameNode[] = [];
  let returnTo: HTMLElement | null = null;

  const draw = () => {
    if (!state) return;
    const { profile, task, kind } = state;
    const entry = profile.tasks.find((item) => item.name === task);
    const flame = entry?.[kind];
    $("flame-title").textContent = state.title;
    $("flame-tasks").innerHTML = profile.tasks
      .filter((item) => item.cpu || item.memory)
      .map(
        (item) =>
          `<button type="button" data-task="${escape(item.name)}" aria-pressed="${item.name === task}">${escape(item.name)}</button>`
      )
      .join("");
    for (const button of $("flame-kinds").querySelectorAll<HTMLElement>("button"))
      button.setAttribute("aria-pressed", String(button.dataset["kind"] === kind));
    if (!flame || !flame.stacks.length) {
      $("flame-total").textContent = !flame
        ? `${task} has no ${kind === "cpu" ? "CPU" : "memory"} profile.`
        : kind === "memory"
          ? `${task} allocated nothing the sampler caught.`
          : `${task} spent no time the sampler caught outside the runner.`;
      graph.innerHTML = "";
      graph.style.height = "0px";
      nodes = [];
      return;
    }
    const root = (state.root ??= flameTree(flame, profiles.frames, task));
    const perCall = (value: number) =>
      kind === "cpu" ? microseconds(value / flame.calls) : bytes(value / flame.calls);
    $("flame-total").innerHTML = `<b>${escape(perCall(root.value))}</b> ${
      kind === "cpu" ? "of CPU time" : "allocated"
    } per call, sampled over ${flame.calls.toLocaleString("en")} calls${
      kind === "cpu" && !profiles.settings.inlining ? " with inlining off" : ""
    }.`;

    const focus = state.focus ?? root;
    nodes = [];
    const width = graph.clientWidth || 800;
    let html = "";
    let depth = 0;
    const box = (node: FlameNode, x: number, w: number) => {
      const index = nodes.push(node) - 1;
      depth = Math.max(depth, node.depth);
      const share = root.value ? (node.value / root.value) * 100 : 0;
      const name =
        node === root
          ? node.label
          : node.label === "(benchmark overhead)"
            ? `${node.label}: the bench function's own code, outside the measured library`
            : `${node.label} (${GROUP_NAMES[groupOf(node, subject)]})`;
      const tip = `${name}: ${share.toFixed(1)}%, ${perCall(node.value)} per call${
        node.children.size && node.self ? `, ${perCall(node.self)} in itself` : ""
      }`;
      html += `<button type="button" class="fr ${node === root ? "root" : `${groupOf(node, subject)} h${hash(node.label)}`}${
        node === focus && node !== root ? " focus" : ""
      }" data-node="${index}" aria-label="${escape(tip)}" style="left:${x.toFixed(1)}px;top:${node.depth * ROW}px;width:${Math.max(w - 1, 1).toFixed(1)}px">${
        w > 36 ? escape(node.label) : ""
      }</button>`;
    };
    for (let at: FlameNode | null = focus.parent; at; at = at.parent) box(at, 0, width);
    const layout = (node: FlameNode, x: number, w: number) => {
      box(node, x, w);
      let left = x;
      for (const child of [...node.children.values()].toSorted((a, b) => b.value - a.value)) {
        const cw = node.value ? (child.value / node.value) * w : 0;
        if (cw >= 2) layout(child, left, cw);
        left += cw;
      }
    };
    layout(focus, 0, width);
    graph.innerHTML = html;
    graph.style.height = `${(depth + 1) * ROW}px`;
    state.focus = focus;
  };

  graph.addEventListener("pointermove", (event) => {
    const tip = tipOf(event.target);
    if (!tip) {
      hover.hidden = true;
      return;
    }
    hover.textContent = tip;
    hover.hidden = false;
    const box = dialog.getBoundingClientRect();
    const x = Math.min(event.clientX - box.left + 14, box.width - hover.offsetWidth - 8);
    hover.style.left = `${Math.max(x, 8)}px`;
    hover.style.top = `${event.clientY - box.top + dialog.scrollTop + 18}px`;
  });
  graph.addEventListener("pointerleave", () => (hover.hidden = true));
  graph.addEventListener("focusin", (event) => {
    $("flame-tip").textContent = tipOf(event.target) ?? "";
  });
  graph.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>(".fr");
    const node = button && nodes[Number(button.dataset["node"])];
    if (!node || !state) return;
    // NOTE: Clicking the zoomed frame again zooms back out one level.
    state.focus = node === state.focus ? node.parent : node;
    $("flame-tip").textContent = tipOf(button) ?? "";
    draw();
    graph.querySelector<HTMLElement>(`.fr[data-node="${nodes.indexOf(node)}"]`)?.focus();
  });
  $("flame-tasks").addEventListener("click", (event) => {
    const task = (event.target as HTMLElement).closest<HTMLElement>("button")?.dataset["task"];
    if (task !== undefined && state) {
      state.task = task;
      onChange(task);
      state.focus = null;
      state.root = null;
      $("flame-tip").textContent = HINT;
      draw();
    }
  });
  $("flame-kinds").addEventListener("click", (event) => {
    const kind = (event.target as HTMLElement).closest<HTMLElement>("button")?.dataset["kind"];
    if ((kind === "cpu" || kind === "memory") && state) {
      state.kind = kind;
      state.focus = null;
      state.root = null;
      $("flame-tip").textContent = HINT;
      draw();
    }
  });
  const close = () => {
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else {
      dialog.removeAttribute("open");
      dialog.dispatchEvent(new (doc.defaultView?.Event ?? Event)("close"));
    }
  };
  $("flame-close").addEventListener("click", close);
  dialog.addEventListener("close", () => {
    hover.hidden = true;
    onChange(null);
    reveal(returnTo);
    returnTo?.focus();
  });
  // NOTE: A click on the backdrop (the dialog itself, outside its content) closes it.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  const win = doc.defaultView;
  if (win && "ResizeObserver" in win) new win.ResizeObserver(() => draw()).observe(graph);

  return (title: string, profile: BenchmarkProfile, task: string, from: HTMLElement | null) => {
    const kind = state?.kind ?? "cpu";
    state = { title, profile, task, kind, focus: null, root: null };
    returnTo = from;
    onChange(task);
    $("flame-tip").textContent = HINT;
    if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
    else dialog.setAttribute("open", "");
    draw();
  };
};

/**
 * Reads a data file. A file that isn't there is null: a report has only the kinds of its runs.
 */
const load = async <T>(name: string, unread: string[]): Promise<T | null> => {
  try {
    const response = await fetch(`./${name}`, { cache: "no-store" });
    // NOTE: Some hosts, S3 for one, answer 403 for a file that isn't there.
    if (response.status >= 500) throw new Error(response.statusText);
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    unread.push(name);
    return null;
  }
};

/**
 * Loads the data files next to the page and renders them.
 */
export const start = async (doc: Document = document): Promise<void> => {
  const config = JSON.parse(doc.getElementById("report-config")?.textContent ?? "{}") as PageConfig;
  const unread: string[] = [];
  let moved = false;
  for (const type of ["wheel", "touchmove", "pointerdown", "keydown"])
    doc.addEventListener(type, () => (moved = true), { once: true, passive: true });
  const profiles = load<ProfilesReport>("profiles.json", []);
  const [meta, tests, benchmarks, sizes] = await Promise.all([
    load<Meta>("meta.json", unread),
    load<TestsReport>("tests.json", unread),
    load<BenchmarksReport>("benchmarks.json", unread),
    load<SizesReport>("sizes.json", unread),
  ]);
  const view = render(doc, { config, meta, tests, benchmarks, sizes, unread, moved });
  const report = await profiles;
  if (report?.schema === "vitest-report/profiles") view.attachProfiles(report);
};

if (typeof document !== "undefined" && document.getElementById("report-config")) await start();
