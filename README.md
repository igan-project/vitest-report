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

[![yuga's report: the headline, the tests and the bundle size treemap](docs/screenshot.png)](https://vitest.igan.dev/yuga/)

On the page, the test files are grouped into collapsible folders by their relative paths, and each benchmark section is collapsible too. Everything starts collapsed, except a folder with a failing test or a file that failed to load, so a failure is never hidden. Typing in the benchmark search (library or benchmark names, case-insensitive) opens the matching sections and hides the rest.

Reports made on several machines (CI shards) merge into one folder, with its page:

```sh
npx vitest-report merge site shard-0 shard-1 --out site
```

A later folder wins where two have the same file (same project and path), and `--out` may be one of the folders. `tests.json`, `benchmarks.json`, `profiles.json` and `meta.json` are merged, and a folder that isn't a valid report is an error, not skipped.

The [docs](https://vitest.igan.dev/docs/) cover benchmarks, profiles, bundle size, the options and publishing from CI. Every igan package's reports are on [vitest.igan.dev](https://vitest.igan.dev).

<br>

<a href="https://igan.dev"><img src="https://raw.githubusercontent.com/igan-project/atmospherics/main/brand/logo/igan-banner.svg" alt="igan" height="40"></a>

vitest-report is an [igan](https://igan.dev) library, MIT licensed.
