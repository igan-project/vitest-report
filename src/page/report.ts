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
  profiles?: ProfilesReport | null;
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
/**
 * A scenario's floor: the task that measures the harness's own cost (the `floor` option) and its
 * time per operation, in seconds.
 */
interface Floor {
  baseline: BenchmarkTask;
  time: number;
}

/**
 * Whether a task has a usable rate and margin of error. A broken task (zero or non-finite `hz` or
 * `rme`) is never compared by net time.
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
export const noiseOf = (task: BenchmarkTask, floor: Floor): number =>
  Math.max(errorOf(floor.baseline) + errorOf(task), floor.time * 0.02);

/**
 * The floor of a scenario's tasks, or null when `name` is unset or the scenario has no usable task
 * of that name (then nothing about the scenario changes). The named task is the floor only when it
 * is the fastest task or within noise of it. Otherwise the scenario has no floor and its tasks are
 * compared by `hz`, but the named task is still not one of them: the `floor` option names a task
 * that measures the harness, so it is never ranked as a contender, usable as the floor or not.
 */
export const floorOf = (tasks: BenchmarkTask[], name: string | null | undefined): Floor | null => {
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
export const netTimes = (tasks: BenchmarkTask[], floor: Floor): Map<BenchmarkTask, number> => {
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
export const atFloor = (tasks: BenchmarkTask[], floor: Floor): boolean =>
  tasks.every((task) => task === floor.baseline || clamped(task, floor));

/**
 * Whether two tasks' net times differ by no more than their own errors added, or 2% of the floor's
 * time if that is more. The baseline's error is not counted: it moves both net times the same way,
 * so it cancels out of their difference.
 */
export const tiedByNoise = (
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
export const bounded = (factor: number, fast: BenchmarkTask, floor: Floor | null): string => {
  return floor && clamped(fast, floor) ? `at least ${times(factor)}` : times(factor);
};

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

    const strip = (file: FileEntry): string => {
      const path = fileLabel(file, projects);
      const base = file.path.slice(file.path.lastIndexOf("/") + 1);
      const name = projects && file.project ? `[${file.project}] ${base}` : base;
      const cells = file.tests
        .map(
          (test) =>
            `<i class="${escape(test.state)}" title="${escape(`${fullName(test)} (${test.state})`)}"></i>`
        )
        .join("");
      return `<div class="strip">
              <div class="name" title="${escape(path)}">${escape(name)}</div>
              <div class="cells" role="img" aria-label="${escape(`${path}: ${plural(file.tests.length, "test")}`)}">${cells}</div>
              <div class="total">${file.tests.length}</div>
            </div>`;
    };

    // NOTE: Files are grouped by the folders of their paths, relative to the project root. A folder
    // whose only child is another folder joins it ("tests/unit"). A folder starts collapsed unless a
    // test or a file inside it failed, so a failure is never hidden.
    type Folder = { folders: Map<string, Folder>; files: FileEntry[] };
    const root: Folder = { folders: new Map(), files: [] };
    for (const file of tests.files) {
      let folder = root;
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
          const failing = inside.filter((test) => test.state === "failed").length;
          const unloaded = files.filter((file) => file.errors.length).length;
          const marks = [
            failing ? `${failing} failing` : "",
            unloaded ? `${plural(unloaded, "file")} failed` : "",
          ].filter(Boolean);
          return `<details class="folder" data-folder${marks.length ? " open" : ""}>
              <summary><span class="folder-name">${escape(name)}/</span><span class="folder-count">${plural(inside.length, "test")}${marks.length ? `, <span class="fail">${marks.join(" · ")}</span>` : ""}</span></summary>
              <div class="folder-body">${group(child)}</div>
            </details>`;
        })
        .join("") + folder.files.map(strip).join("");
    const strips = group(root);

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
    type Scenario = {
      title: string;
      area: string;
      tasks: BenchmarkTask[];
      /**
       * The file, project and name profiles are matched by.
       */
      key: string;
    };
    const areas = new Map<string, Scenario[]>();
    const scenarios: Scenario[] = [];
    const projects = new Set(benchmarks.files.map((file) => file.project)).size > 1;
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
          };
          scenarios.push(scenario);
          areas.get(area)!.push(scenario);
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

    const card = (scenario: Scenario): string => {
      const { title, area, tasks } = scenario;
      // NOTE: A task named by the `floor` option is never a contender, whether or not it is usable
      // as the floor: it is not the best, the rival or counted in the verdicts, and it is shown
      // labeled. With a usable floor the contenders are compared by net time per call and tasks
      // without a usable rate are left out. Otherwise `speed` is `hz`.
      const named = config.floor ? tasks.find((task) => task.name === config.floor) : undefined;
      const floor = floorOf(tasks, config.floor);
      const contenders = named
        ? tasks.filter((task) => task !== named && (!floor || usable(task)))
        : tasks;
      const fastest = Math.max(0, ...contenders.map((task) => task.hz));
      const nets = floor ? netTimes(contenders, floor) : null;
      // NOTE: `speed` is for factors and bar widths. Who is faster always comes from `hz`, which
      // the clamped net times follow but never decide.
      const speed = (task: BenchmarkTask): number => (nets ? 1 / nets.get(task)! : task.hz);
      const own = subject === null ? undefined : contenders.find((task) => task.name === subject);
      const rival = contenders
        .filter((task) => task !== own)
        .reduce<BenchmarkTask | undefined>(
          (best, task) => (!best || task.hz > best.hz ? task : best),
          undefined
        );
      const net = floor ? ", net of the harness floor" : "";

      let ratio = "";
      if (floor && contenders.length && atFloor(contenders, floor)) {
        ratio = `<p class="ratio even">At the harness floor</p>`;
      } else if (own && rival) {
        compared += 1;
        const factor = speed(own) / speed(rival);
        // NOTE: A gap that rounds to 1.0× or sits within the noise is neutral, not a loss. The tie
        // is decided first, and a tie counts as a lead when the subject is not behind (the
        // pre-floor rule), so the verdict agrees with the cards.
        const tie =
          times(Math.max(factor, 1 / factor)) === times(1) ||
          (floor !== null && tiedByNoise(own, rival, floor, nets!));
        const ahead = own.hz >= rival.hz;
        if (ahead) leads += 1;
        ratio = tie
          ? `<p class="ratio even">About as fast as ${escape(rival.name)}${net}</p>`
          : ahead
            ? `<p class="ratio ahead">${bounded(factor, own, floor)} faster than ${escape(rival.name)}${net}</p>`
            : `<p class="ratio behind">${bounded(1 / factor, rival, floor)} slower than ${escape(rival.name)}${net}</p>`;
      } else if (contenders.length > 1) {
        const [first, second] = contenders.toSorted((a, b) => b.hz - a.hz) as [
          BenchmarkTask,
          BenchmarkTask,
        ];
        const tie = floor !== null && tiedByNoise(first, second, floor, nets!);
        ratio = tie
          ? `<p class="ratio even">${escape(first.name)} is about as fast as ${escape(second.name)}${net}</p>`
          : `<p class="ratio even">${escape(first.name)} leads, ${bounded(speed(first) / speed(second), first, floor)} ahead of ${escape(second.name)}${net}</p>`;
      } else ratio = `<p class="ratio even">Single benchmark</p>`;

      const top = Math.max(0, ...contenders.map(speed));
      const best = floor
        ? contenders.reduce<BenchmarkTask | undefined>(
            (fast, task) => (!fast || task.hz > fast.hz ? task : fast),
            undefined
          )
        : undefined;
      const rows = tasks
        .map((task) => {
          const isFloor = named === task;
          const counted = contenders.includes(task);
          const share = floor
            ? counted && top
              ? speed(task) / top
              : 0
            : counted && fastest
              ? task.hz / fastest
              : 0;
          const classes = [
            task === own ? "subject" : "",
            floor ? (task === best ? "best" : "") : counted && task.hz === fastest ? "best" : "",
            isFloor ? "floor" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const label = isFloor ? `${task.name} (harness floor)` : task.name;
          const tip =
            floor && counted
              ? `${task.name}: ${clamped(task, floor) ? "≤ " : ""}${(nets!.get(task)! * 1e9).toFixed(1)} ns net per operation`
              : label;
          return `<li${classes ? ` class="${classes}"` : ""} data-task="${escape(task.name)}"><span class="lib" title="${escape(tip)}">${escape(
            label
          )}</span><span class="bar"><i style="width: ${(share * 100).toFixed(1)}%"></i></span><span class="ops">${ops(
            task.hz
          )}<small>±${task.rme.toFixed(1)}%</small></span></li>`;
        })
        .join("");

      const search = [title, ...tasks.map((task) => task.name)].join(" ").toLowerCase();
      return `<article class="card" data-scenario="${scenarios.indexOf(scenario)}" data-search="${escape(search)}" data-area-name="${escape(area.toLowerCase())}">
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
        return `<details class="area" data-area>
            <summary><h3>${escape(area)}</h3><span class="area-summary">${summary}</span></summary>
            <div class="cards">${cards}</div>
          </details>`;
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
        filter.dispatchEvent(new (win?.Event ?? Event)("input"));
      }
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
    $("filter").addEventListener("input", (event) => {
      const query = (event.target as HTMLInputElement).value.trim().toLowerCase();
      if (query && !before) before = new Map(areaList.map((area) => [area, area.open]));
      let shown = 0;
      for (const area of areaList) {
        const cards = cardLists.get(area) ?? [];
        const hits = cards.filter(
          (item) =>
            !query ||
            item.dataset["areaName"]!.includes(query) ||
            item.dataset["search"]!.includes(query)
        );
        for (const item of cards) item.hidden = !hits.includes(item);
        area.hidden = !hits.length;
        shown += hits.length ? 1 : 0;
        if (query) area.open = hits.length > 0;
        else if (before) area.open = before.get(area) ?? false;
      }
      if (!query) before = null;
      $("bench-none").hidden = !query || shown > 0;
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
          // NOTE: The whole row opens the flame graph, the label says so without hovering.
          row.classList.add("flame-row");
          row.setAttribute("role", "button");
          row.tabIndex = 0;
          row.setAttribute(
            "aria-label",
            `${task}, ${row.querySelector(".ops")?.firstChild?.textContent ?? ""} operations per second. Open its CPU and memory flame graph for ${scenario.title}`
          );
          const label = doc.createElement("span");
          label.className = "flame-open";
          label.setAttribute("aria-hidden", "true");
          label.innerHTML = `${FLAME_ICON}<span>Profile</span>`;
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
      $("bench-lede").textContent =
        `${config.descriptions.benchmarks} Click a library for its CPU and memory flame graph.`;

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
          row
        );
      $("bench-body").addEventListener("click", (event) => {
        const row = (event.target as HTMLElement).closest<HTMLElement>(".flame-row");
        if (row) openRow(row);
      });
      $("bench-body").addEventListener("keydown", (event) => {
        const target = event.target as HTMLElement;
        if (!target.classList?.contains("flame-row")) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openRow(target);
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
            `.card[data-scenario="${index}"] .flame-row[data-task="${CSS_ESCAPE(task)}"]`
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

  if (profiles) attachProfiles?.(profiles);
  return { attachProfiles: (report) => attachProfiles?.(report) };
};

const FLAME_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8.6.5c.4 2.6 3.9 4.3 3.9 8.6a4.5 4.5 0 0 1-9 0c0-2 1-3.4 2.1-4.4.1 1.5.8 2.6 1.9 3.1C7 5.6 7.6 2.6 8.6.5Z"/></svg>`;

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

  const groupOf = (node: FlameNode): FrameGroup =>
    node.group === "dependency" && subject && node.label.startsWith(`${subject}/`)
      ? "own"
      : node.group;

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
            : `${node.label} (${GROUP_NAMES[groupOf(node)]})`;
      const tip = `${name}: ${share.toFixed(1)}%, ${perCall(node.value)} per call${
        node.children.size && node.self ? `, ${perCall(node.self)} in itself` : ""
      }`;
      html += `<button type="button" class="fr ${node === root ? "root" : `${groupOf(node)} h${hash(node.label)}`}${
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
  const profiles = load<ProfilesReport>("./profiles.json");
  const [meta, tests, benchmarks, sizes] = await Promise.all([
    load<Meta>("./meta.json"),
    load<TestsReport>("./tests.json"),
    load<BenchmarksReport>("./benchmarks.json"),
    load<SizesReport>("./sizes.json"),
  ]);
  const view = render(doc, { config, meta, tests, benchmarks, sizes });
  const report = await profiles;
  if (report?.schema === "vitest-report/profiles") view.attachProfiles(report);
};

if (typeof document !== "undefined" && document.getElementById("report-config")) await start();
