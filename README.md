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

On the page, the test files are grouped into collapsible folders by their relative paths, and each benchmark section is collapsible too. Everything starts collapsed, except a folder with a failing test or a file that failed to load, so a failure is never hidden. Typing in the benchmark search (library or benchmark names, case-insensitive) opens the matching sections and hides the rest.

The [docs](https://vitest.igan.dev/docs/) cover benchmarks, profiles, bundle size, the options and publishing from CI. Every igan package's reports are on [vitest.igan.dev](https://vitest.igan.dev).

<br>

<a href="https://igan.dev"><img src="https://raw.githubusercontent.com/igan-project/atmospherics/main/brand/logo/igan-banner.svg" alt="igan" height="40"></a>

vitest-report is an [igan](https://igan.dev) library, MIT licensed.

## Benchmark floor

Every benchmark run pays for the harness itself, which hides the difference between very fast tasks. Add a task that measures it, an empty function run the same way as the others, and name it in the `floor` option (off by default):

```ts
// vitest.config.ts
reporters: ["default", vitestReport({ floor: "baseline" })],
```

```ts
// a.bench.ts
bench("baseline", () => {});
bench("yugajs", () => yuga(date));
```

A scenario with a task of that name is then compared by net time per operation, `1 / hz` minus the floor's, and its row reads "harness floor". The page says "At the harness floor" when every task is within noise of it. A task's noise is the floor's absolute error plus its own (`1 / hz` times `rme`), or 2% of the floor's time if larger. Two tasks are "about as fast" when their net times differ by no more than their own errors added, or 2% of the floor's time. The task named by the option is never ranked as a library, best, rival or counted in a verdict. When it is slower than another task beyond noise (or has no usable rate) it is not used as the floor, its row stays labeled and the other tasks are compared by `hz`. Without the option every scenario is compared by `hz`, whatever its tasks are called.
