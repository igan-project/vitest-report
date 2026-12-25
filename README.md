<a href="https://vitest.igan.dev"><img src="https://raw.githubusercontent.com/igan-project/atmospherics/main/brand/banners/vitest-report.png" alt="vitest-report: tests, benchmarks and bundle size on one page, for every commit" width="100%"></a>

<p align="center">
  <a href="https://vitest.igan.dev/docs/"><b>DOCS</b></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://vitest.igan.dev/vitest-report/"><b>METRICS</b></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://www.npmjs.com/package/@igan/vitest-report"><b>NPM</b></a>
</p>

A [Vitest](https://vitest.dev) reporter that turns a run's tests, benchmarks, CPU profiles and bundle size into one static page, ready to publish from CI.

```sh
pnpm add -D @igan/vitest-report
```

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

[![yuga's report: first in 192 of 230 benchmarks, 6.09 kB, and each benchmark against the best other library](docs/screenshot.png)](https://vitest.igan.dev/yuga/)

The top answers the first question: the benchmarks your library is first in, of all compared, around a caliper that holds the bundle size, or the number of things to fix with every error. Without benchmarks it counts the tests. Below it are the benchmarks against an opponent you pick, the tests by folder and file, and the bundle size. A folder starts closed unless something in it failed.

## How benchmarks are compared

- **Your library** is the task named by the `subject` option, by default the package's name. The others in the same benchmark are its opponents.
- **A task named `subject (variant)`**, for example `yugajs (fr)` or `yugajs (cached)`, is your library in another setting. It is shown, but it is never an opponent. A benchmark with no other library isn't counted.
- **Too close to call** is a difference within the two margins of error, or one that rounds to 1.0×. A tie is never called faster or slower. In the count of firsts it goes to the library that measured faster, and the page says how many firsts were that close.
- **The harness floor**, a task that does nothing, named by the `floor` option (off by default), is taken off every time and is no opponent.

## The banner

<a href="https://vitest.igan.dev/vitest-report/"><img src="https://vitest.igan.dev/vitest-report/banner.svg" alt="The banner of vitest-report's own latest report: its tests that passed, and its bundle size" width="100%"></a>

This one is from vitest-report's own latest run. Every report, merged ones too, has its top as a picture beside the page, `banner.svg`, and the same in one sentence, `summary` in `meta.json`. The picture needs no fonts or scripts, so it also shows in a pull request comment:

```sh
url="https://reports.example.com/$GITHUB_SHA"
printf '[![%s](%s/banner.svg)](%s/)\n' "$(jq -r .summary site/meta.json)" "$url" "$url" > comment.md
gh pr comment "$PR_NUMBER" --body-file comment.md
```

The banner is drawn when a run writes the report, so run `vitest-report size` before the tests to have the size on it. A banner that can't be drawn is a warning and never fails the run. The report then has no `banner.svg`, so check for the file before you link to it.

## Merging

Reports made on several machines (CI shards) merge into one folder, with its page:

```sh
npx vitest-report merge site shard-0 shard-1 --out site
```

A later folder wins where two have the same file (same project and path), and `--out` may be one of the folders. `tests.json`, `benchmarks.json`, `profiles.json` and `meta.json` are merged, and a folder that isn't a valid report is an error, not skipped.

A report is static files that need a web server: a browser blocks the page's script and data when the file is opened from disk. `npx vitest-report open` serves it.

The [docs](https://vitest.igan.dev/docs/) cover benchmarks, profiles, bundle size, the options and publishing from CI. Every igan package's reports are on [vitest.igan.dev](https://vitest.igan.dev).

<br>

<a href="https://igan.dev"><img src="https://raw.githubusercontent.com/igan-project/atmospherics/main/brand/logo/igan-banner.svg" alt="igan" height="40"></a>

vitest-report is an [igan](https://igan.dev) library, MIT licensed.
