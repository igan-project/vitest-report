# @igan/vitest-report

A [Vitest](https://vitest.dev) reporter that turns your test results, benchmarks and bundle size into one static page, ready for GitHub Pages.

- **Headline:** one sentence on top, e.g. "2,414 tests passing. Fastest in 136 of 177 benchmarks. 5.91 kB brotli." It never calls a run with errors passing: errors outside tests (a hook that throws, an unhandled rejection) show up as "2,414 tests passing, 1 error outside tests."
- **Tests:** one square per test, one strip per file, with every failure listed underneath, including files that fail to load, hooks that throw and unhandled errors.
- **Bundle size:** a squarified treemap of the minified bundle, every byte traced through the source map to the file and declaration that produced it. It sits beside the tests on wide screens.
- **Benchmarks:** one card per scenario, one section per top-level `describe`. Each card ranks the libraries with bars relative to the fastest, highlights yours, and says how much faster or slower it is than the fastest other one. Benchmarks that throw are listed at the top, with errors outside benchmarks counted apart ("1 benchmark failed, 2 errors outside benchmarks"). Filtering moves matches to the front and grays out the rest; it never hides anything. Without benchmark results the section isn't shown.
- **Profiles:** with a profiling pass, every benchmark row gets a button that opens a CPU flame graph and an allocation flame graph of that function, to see why one library's case is slower than another's. Hover a frame for its share and time (or bytes) per call, click to zoom, switch between CPU and memory and between the libraries of the scenario.

The page is a single HTML file and a small script with no dependencies (fonts come from Google Fonts). It follows light and dark mode and works on phones. igan's theme is the default, and every color, the logo, the links and the copy can be changed.

[![yugajs's report: the headline, the tests and the bundle size treemap](docs/screenshot.png)](https://vitest.igan.dev/yuga/)

[yugajs's report](https://vitest.igan.dev/yuga/), published from its CI. Each benchmark row opens the CPU and memory flame graphs of its function:

![A flame graph of yugajs's isSame by unit, with library, CPU and memory switches](docs/flame-graph.png)

## Install

```sh
pnpm add -D @igan/vitest-report
```

It needs Vitest 5 and Node.js `^22.12.0 || ^24.0.0 || >=26.0.0` (the same range as Vitest 5). It's ESM only.

## Use

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { vitestReport } from "@igan/vitest-report";

export default defineConfig({
  test: {
    reporters: ["default", vitestReport()],
  },
});
```

```sh
vitest run && vitest bench
npx vitest-report open
```

Both runs write into `vitest-report/`, and together they build one page. In benchmarks, name each `bench()` after its library; the one matching your package name is highlighted (see `subject`):

```ts
test("parse", async ({ bench }) => {
  await bench.compare(
    bench("my-lib", () => mine.parse(iso)),
    bench("other-lib", () => other.parse(iso))
  );
});
```

The reporter never fails the run: a missing `sizes` file is a warning, and other write errors are logged. In watch mode the report keeps every file the session has run.

### Profiles

Profiling is a separate, opt-in pass: the sampling profiler skews timings, so it runs instead of measuring, never during it. Set the profiler as the benchmark provider; it's off unless `VITEST_REPORT_PROFILE` is set, so Vitest measures with its own provider otherwise:

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { benchmarkProfiler, vitestReport } from "@igan/vitest-report";

export default defineConfig({
  test: {
    reporters: ["default", vitestReport()],
    benchmark: { provider: benchmarkProfiler() },
  },
});
```

```sh
vitest bench --run                          # measures: benchmarks.json
VITEST_REPORT_PROFILE=1 vitest bench --run  # profiles: profiles.json, benchmarks.json stays
```

For every `bench()` function, the profiler finds how many calls fill the profiling time (100 ms by default), then profiles that many calls with V8's CPU profiler and as many again (half) with its sampling heap profiler, through `node:inspector`. Each profile is folded into stacks cut below the runner, labeled `file:function` and grouped into your code, other packages, and Node.js and V8; frames under 0.5% fold into their parent. The page shows the time or the bytes per call.

- **Graphs start at the measured library.** The benchmark's own frames are stripped: the bench file Vitest is running and every file in its folder or below (other bench files, helpers like a shared `libraries.ts`), unless that folder is the project root. Stacks that become the same merge. The bench function's own time and bytes (its closure, the call) show as one `(benchmark overhead)` frame at the top, so the shares still add up to 100%. If your bench files sit next to the library's source, set `harness: true` to keep those frames.

- **Inlining is off while profiling** (`--no-turbo-inlining --no-maglev-inlining`): V8 doesn't show inlined functions in profiles, and small functions almost always are, so a benchmark would show as one frame. Every call is a frame of its own instead, which adds call overhead to the profile but not to `benchmarks.json`. `inlining: true` profiles the optimized code as is.
- **Names come from source maps.** Vitest's module graph has the maps of the modules it transforms; files that load natively use their `sourceMappingURL` comment or `<file>.map`. A minified bundle without a map shows its minified names (class methods keep theirs), so build the bundle with source maps for the profiling pass, e.g. `tsdown --sourcemap`.
- Builtins that V8 runs inside the calling function (most of `Array.prototype`, `Intl`, `Date`) count as that function's own time in CPU profiles; allocation profiles do show them.
- Async functions are profiled, but time after an `await` shows under the microtask queue rather than under the function.
- `beforeEach` and `afterEach` hooks run around each call and show up beside the function.
- Node.js only: in browser mode the provider measures like Vitest's own and profiles nothing.

| Option      | Environment variable               | Default | Description                                                                |
| ----------- | ---------------------------------- | ------- | -------------------------------------------------------------------------- |
| `enabled`   | `VITEST_REPORT_PROFILE`            | off     | Profile this run.                                                          |
| `time`      | `VITEST_REPORT_PROFILE_TIME`       | `100`   | The CPU profiling time per function in milliseconds, allocations get half. |
| `threshold` | `VITEST_REPORT_PROFILE_THRESHOLD`  | `0.005` | Frames below this share of a profile fold into their parent.               |
| `inlining`  | `VITEST_REPORT_PROFILE_INLINING=1` | `false` | Let V8 inline functions while profiling.                                   |
| `harness`   | `VITEST_REPORT_PROFILE_HARNESS=1`  | `false` | Keep the benchmark's own frames (the bench file's folder).                 |

`benchmarkProfiler()` returns the provider's path when profiling is on and `undefined` otherwise. Its options go to the profiler through the environment variables. A profiling run never writes `benchmarks.json`; its benchmarks still fail when they throw, and a function that throws while profiled just has no profile.

### How a run is classified

Vitest 5 runs benchmarks as tests in a benchmark project (`<project> (bench)`, created for `vitest bench` or `benchmark.enabled`). The reporter looks at each test module's project: modules from benchmark projects go to `benchmarks.json`, all others to `tests.json`. A run that has both kinds (`vitest run` with `benchmark.enabled: true`) writes both files.

Failed tests, benchmarks that throw and files that fail to load are always written, so the page can list them. Keep failing runs from stopping your CI job before the deploy (`vitest run || true`) and let a separate job gate on the tests.

## Options

All options are optional.

| Option         | Type                                     | Default                                      | Description                                                                                                                                                                                                    |
| -------------- | ---------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outDir`       | `string`                                 | `"vitest-report"`                            | The output folder, relative to the Vitest root.                                                                                                                                                                |
| `title`        | `string`                                 | package.json `name`                          | The big title in the header.                                                                                                                                                                                   |
| `subject`      | `string \| false`                        | package.json `name`                          | The `bench()` name to highlight and compare against the fastest other one. `false` compares nothing.                                                                                                           |
| `theme`        | `ThemeOptions`                           | igan's brand                                 | `accent` (`#dd0055`), `accentShade` (`#c2004a`), `highlight` (`#c2004a`), `highlightDark` (`#ff3d85`), `bandText` (`#000000`). Any CSS color. A custom `accent` also sets the highlights unless you give them. |
| `logo`         | `string \| false`                        | the igan banner                              | An image for the footer, relative to the Vitest root.                                                                                                                                                          |
| `logoHref`     | `string`                                 | igan's GitHub for the banner                 | Where the logo links to.                                                                                                                                                                                       |
| `logoAlt`      | `string`                                 | `"igan"`, or the title                       | The logo's alternative text.                                                                                                                                                                                   |
| `links`        | `{ label: string; href: string }[]`      | `[]`                                         | Extra links under the header. Only `http(s):`, `mailto:` and relative URLs are kept.                                                                                                                           |
| `repository`   | `string`                                 | package.json `repository`, or GitHub Actions | The repository's web URL, for commit links and the "Source" link.                                                                                                                                              |
| `footer`       | `string`                                 | `"<title> test, benchmark and size report."` | The footer text.                                                                                                                                                                                               |
| `sizes`        | `string \| false`                        | keep an existing `sizes.json`                | A `sizes.json` (from `vitest-report size`) to copy in on every run; if it's missing, a warning, and an existing `sizes.json` is kept. `false` removes the size section.                                        |
| `vitestHtml`   | `string`                                 | none                                         | A link to a Vitest HTML report, e.g. `"./html/"`.                                                                                                                                                              |
| `descriptions` | `{ tests?; benchmarks?; size?: string }` | generic                                      | The paragraph under each section heading.                                                                                                                                                                      |

## CLI

```text
vitest-report size <bundle.js> [--out <dir>] [--output <file>] [--map <file>] [--fold <names>] [--no-fold-objects]
vitest-report serve [dir] [--port 4173] [--open]
vitest-report open [dir]
```

`size` attributes every byte of a minified bundle to the source file and declaration that produced it, and writes `<out>/sizes.json` (default `vitest-report/sizes.json`). It needs the bundle's source map with `sourcesContent`, found through the `sourceMappingURL` comment or at `<bundle>.map`. With tsdown: `tsdown --sourcemap -d .size`.

- Declarations are top-level `const`, `let`, `function`, `class`, `enum` and `namespace`, assignments like `a.b = …`, and the members of classes and object literals.
- The data members of object literals (`const units = { day: 1, hour: 2 }`) fold into one tile named after the object; methods and functions keep their own tiles. `--no-fold-objects` keeps every member apart.
- `--fold tokens,en` folds every member of the named declarations into one tile, e.g. for lookup tables made of functions or built by assignment.
- The bytes add up to the bundle's UTF-8 size exactly; bytes without a mapping show as `(bundler output)`.

The same analyzer is available as a function:

```ts
import { analyzeFile } from "@igan/vitest-report/size";

const sizes = await analyzeFile("dist/index.js", { fold: ["tokens"] });
```

`serve` serves a report folder on `http://127.0.0.1:4173/`; the page fetches its data files, so it doesn't work from `file://`. `open` also opens it in your browser.

## CI

Publish the report to GitHub Pages (set **Settings → Pages → Source** to **GitHub Actions**):

```yaml
# .github/workflows/report.yml
name: Report
on:
  push:
    branches: [main]
permissions:
  pages: write
  id-token: write
jobs:
  report:
    runs-on: ubuntu-latest
    environment: github-pages
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install
      - run: pnpm vitest run || true # publish failures too
      - run: pnpm vitest bench || true
      # Optional: flame graphs, with `benchmark.provider: benchmarkProfiler()` in the config
      - run: pnpm vitest bench || true
        env:
          VITEST_REPORT_PROFILE: 1
      - uses: actions/upload-pages-artifact@v3
        with:
          path: vitest-report
      - uses: actions/deploy-pages@v4
```

The commit and branch come from the CI's environment variables (GitHub Actions, CircleCI, GitLab and others), with `git` as the fallback.

## Data

The page reads five JSON files next to it. Their types are exported from `@igan/vitest-report` (and `@igan/vitest-report/schema`). Each has a `schema` name and a `version` (now `1`); the version changes only when a field is removed or changes meaning.

```ts
// tests.json
interface TestsReport {
  schema: "vitest-report/tests";
  version: 1;
  date: string; // ISO 8601, when the run ended
  summary: { total: number; passed: number; failed: number; skipped: number };
  files: {
    path: string; // relative to the Vitest root
    project: string; // the Vitest project, "" without projects
    state: "passed" | "failed" | "skipped" | "pending";
    duration?: number; // ms
    errors: string[]; // outside any test: the file failed to load, a hook threw ("Suite: Error: …" for a describe block's)
    tests: {
      name: string;
      suites: string[]; // enclosing describe names, outermost first
      state: "passed" | "failed" | "skipped" | "pending";
      duration?: number; // ms
      errors: string[]; // message, stack and diff as plain text
    }[];
  }[];
  unhandledErrors: string[]; // the latest run's
}

// benchmarks.json: the same, with benchmarks on every test
interface BenchmarksReport {
  schema: "vitest-report/benchmarks";
  version: 1;
  date: string;
  files: (File & {
    tests: (Test & {
      benchmarks: {
        name: string; // "Parsing > ISO 8601"
        tasks: {
          name: string; // the bench() name
          hz: number; // mean operations per second
          rme: number; // relative margin of error, %
          mean: number; // mean ms per operation
          p99: number; // 99th percentile ms per operation
          samples: number;
          rank: number; // 1 is the fastest
        }[];
      }[];
    })[];
  })[];
  unhandledErrors: string[];
}

// sizes.json
interface SizesReport {
  schema: "vitest-report/sizes";
  version: 1;
  bundle: string; // the bundle's file name
  total: number; // minified bytes
  brotli: number; // brotli bytes, maximum quality
  files: [file: string, items: [label: string, bytes: number][]][]; // largest first
}

// profiles.json: from a profiling pass, read after the page is drawn
interface ProfilesReport {
  schema: "vitest-report/profiles";
  version: 1;
  date: string;
  settings: {
    time: number;
    interval: number;
    heapInterval: number;
    threshold: number;
    inlining: boolean;
  };
  frames: [label: string, group: "own" | "dependency" | "runner" | "node"][]; // "src/format.ts:Yuga.format"
  files: {
    path: string;
    project: string;
    benchmarks: {
      name: string; // as in benchmarks.json, which it's matched to by file, project and name
      tasks: {
        name: string; // the bench() name
        // Folded stacks: ";"-separated indexes into frames, outermost measured frame first, with the
        // frame's own weight: microseconds of CPU time or bytes allocated, over `calls` calls.
        cpu?: { calls: number; stacks: [stack: string, weight: number][] };
        memory?: { calls: number; stacks: [stack: string, weight: number][] };
      }[];
    }[];
  }[];
}

// meta.json
interface Meta {
  schema: "vitest-report/meta";
  version: 1;
  sha?: string;
  branch?: string;
  date: string; // the last run
  runs: { tests?: string; benchmarks?: string; profiles?: string }; // when each file was written
  node: string;
  vitest: string;
}
```

## License

[MIT](./LICENSE) © michaelhazan
