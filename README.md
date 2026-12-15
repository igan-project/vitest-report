<a href="https://vitest.igan.dev"><img src="https://vitest.igan.dev/og.png" alt="vitest-report: tests, benchmarks and size of every commit" width="100%"></a>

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

The [docs](https://vitest.igan.dev/docs/) cover benchmarks, profiles, bundle size, the options and publishing from CI. Every igan package's reports are on [vitest.igan.dev](https://vitest.igan.dev).

<br>

<a href="https://igan.dev"><img src="https://raw.githubusercontent.com/igan-project/atmospherics/main/brand/logo/igan-banner.svg" alt="igan" height="40"></a>

vitest-report is an [igan](https://igan.dev) library, MIT licensed.

## Benchmark baselines

A benchmark task named `baseline` (an empty function run the same way as the others) measures the harness itself. The report then compares the other tasks by net time per operation, `1 / hz` minus the baseline's, and shows "At the harness floor" when every task is within noise of it. A task's noise is the baseline's absolute error plus its own (`1 / hz` times `rme`), or 2% of the baseline's time if larger; two tasks whose net times are within their combined noise read "about as fast". A `baseline` task that is not the fastest (or within noise of it) is a normal task. Scenarios without a `baseline` task are compared by `hz`, as before.
