# @igan/vitest-report

## 0.2.0

### Minor Changes

- f4e9166: Per-benchmark CPU and memory flame graphs. `benchmarkProfiler()` is a benchmark provider that, in an opt-in pass (`VITEST_REPORT_PROFILE=1 vitest bench`), profiles every `bench()` function with `node:inspector` instead of measuring it. The reporter folds the profiles into small stacks named through source maps and writes them to `profiles.json`, keeping the measured `benchmarks.json`. On the page, each benchmark row opens an icicle graph with tooltips, click to zoom and a CPU/memory toggle.

## 0.1.1

### Patch Changes

- 0fb8a61: `--help` and `-h` work on every command (`vitest-report size --help` used to crash), and an unknown option is a usage error instead of a stack trace.
- bfeca72: A benchmark gap that rounds to 1.0× is shown as neutral ("About as fast as …", in gray) instead of a red "1.0× slower".
- b68a7e3: Hide the benchmarks section when there are no benchmark results, instead of showing an empty one. Benchmarks that only failed still show it, with their errors.

## 0.1.0

### Minor Changes

- The first release: the `vitestReport()` reporter (tests, benchmarks and an optional bundle size section on one static page, igan's theme by default), the `vitest-report size` analyzer and the `vitest-report serve`/`open` preview, with version 1 of the data schema.
