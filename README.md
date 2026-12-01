# @igan/vitest-report

A [Vitest](https://vitest.dev) reporter that turns your test results, benchmarks and bundle size into one static page, ready for GitHub Pages.

- **Headline:** one sentence on top, e.g. "2,414 tests passing. Fastest in 136 of 177 benchmarks. 5.91 kB brotli." It never calls a run with errors passing: errors outside tests (a hook that throws, an unhandled rejection) show up as "2,414 tests passing, 1 error outside tests."
- **Tests:** one square per test, one strip per file, with every failure listed underneath, including files that fail to load, hooks that throw and unhandled errors.
- **Bundle size:** a squarified treemap of the minified bundle, every byte traced through the source map to the file and declaration that produced it. It sits beside the tests on wide screens.
- **Benchmarks:** one card per scenario, one section per top-level `describe`. Each card ranks the libraries with bars relative to the fastest, highlights yours, and says how much faster or slower it is than the fastest other one. Benchmarks that throw are listed at the top, with errors outside benchmarks counted apart ("1 benchmark failed, 2 errors outside benchmarks"). Filtering moves matches to the front and grays out the rest; it never hides anything.

The page is a single HTML file and a small script with no dependencies (fonts come from Google Fonts). It follows light and dark mode and works on phones. igan's theme is the default, and every color, the logo, the links and the copy can be changed.

> Screenshot: _add one once the first report is published, e.g. `docs/screenshot.png`._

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
    reporters: ["default", vitestReport({ outDir: "site", subject: "my-lib" })],
    benchmark: {
      include: ["benchmarks/**/*.bench.ts"],
    },
  },
});
```

```sh
vitest run      # writes site/tests.json and the page
vitest bench    # writes site/benchmarks.json and refreshes the page
npx vitest-report serve site --open
```

Each run writes only its own data file, so a test run and a benchmark run into the same folder build one page. Every run also writes (or refreshes) `index.html`, `report.js`, the logo and `meta.json`, after the data files.

In watch mode the report covers every file the session has run: a rerun replaces the results of the files it reran, keeps the others, and drops files that were deleted. Unhandled errors are the latest run's.

The reporter never fails the run itself. A `sizes` file that doesn't exist is a warning (the `sizes.json` already in `outDir` is kept, otherwise the page has no size section), and any other error writing the report is logged through Vitest's logger.

The benchmarks compare `bench()` names. Name them after the libraries, and set `subject` to yours:

```ts
import { describe, test } from "vitest";

describe("Parsing", () => {
  test("ISO 8601", async ({ bench }) => {
    await bench.compare(
      bench("my-lib", () => mine.parse(iso)),
      bench("other-lib", () => other.parse(iso))
    );
  });
});
```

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

### GitHub Actions (GitHub Pages)

```yaml
# .github/workflows/report.yml
name: Report
on:
  push:
    branches: [main]
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  report:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      # NOTE: `|| true` so failures are published too, a separate job gates on the tests.
      - run: pnpm vitest run || true
      - run: pnpm vitest bench || true
      - run: pnpm tsdown --sourcemap -d .size && pnpm vitest-report size .size/index.js --out site
      - uses: actions/upload-pages-artifact@v3
        with:
          path: site
      - id: deployment
        uses: actions/deploy-pages@v4
```

Set **Settings → Pages → Source** to **GitHub Actions**. The reporter reads the commit and branch from `GITHUB_SHA` and `GITHUB_HEAD_REF`/`GITHUB_REF_NAME`, and the repository from `GITHUB_REPOSITORY` when package.json has none.

### CircleCI (push to a gh-pages branch)

```yaml
pages:
  executor: node
  steps:
    - checkout
    - node/install-packages:
        pkg-manager: pnpm
    - run:
        name: Test Report 🧾
        command: pnpm vitest run || true
    - run:
        name: Benchmark Report ⏱️
        command: pnpm vitest bench || true
    - run:
        name: Size Map 📦
        command: |
          pnpm tsdown --sourcemap -d .size
          pnpm vitest-report size .size/index.js --out site
    # NOTE: Needs a deploy key with write access (Project Settings → SSH Keys).
    - add_ssh_keys
    - run:
        name: Deploy GitHub Pages 🚀
        command: |
          touch site/.nojekyll
          status=0
          git ls-remote --exit-code --heads "${CIRCLE_REPOSITORY_URL}" gh-pages > /dev/null || status=$?
          if [ "${status}" -eq 0 ]; then
            git clone -q --depth 1 --branch gh-pages "${CIRCLE_REPOSITORY_URL}" gh-pages
          elif [ "${status}" -eq 2 ]; then
            git init -q -b gh-pages gh-pages
          else
            exit "${status}"
          fi
          find gh-pages -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
          cp -R site/. gh-pages/
          cd gh-pages
          git config user.name "CircleCI"
          git config user.email "circleci@users.noreply.github.com"
          git add -A
          git diff --cached --quiet && exit 0
          git commit -qm "chore: reports for ${CIRCLE_SHA1} [skip ci]"
          git push -q "${CIRCLE_REPOSITORY_URL}" gh-pages
```

The commit and branch come from `CIRCLE_SHA1` and `CIRCLE_BRANCH`. GitLab, Buildkite, Travis, Bitbucket, Drone and Vercel variables are read too, with `git` as the fallback.

## Data

The page reads four JSON files next to it. Their types are exported from `@igan/vitest-report` (and `@igan/vitest-report/schema`). Each has a `schema` name and a `version` (now `1`); the version changes only when a field is removed or changes meaning.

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

// meta.json
interface Meta {
  schema: "vitest-report/meta";
  version: 1;
  sha?: string;
  branch?: string;
  date: string; // the last run
  runs: { tests?: string; benchmarks?: string }; // when each file was written
  node: string;
  vitest: string;
}
```

## License

[MIT](./LICENSE) © michaelhazan
