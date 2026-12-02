---
"@igan/vitest-report": minor
---

Per-benchmark CPU and memory flame graphs. `benchmarkProfiler()` is a benchmark provider that, in an opt-in pass (`VITEST_REPORT_PROFILE=1 vitest bench`), profiles every `bench()` function with `node:inspector` instead of measuring it. The reporter folds the profiles into small stacks named through source maps and writes them to `profiles.json`, keeping the measured `benchmarks.json`. On the page, each benchmark row opens an icicle graph with tooltips, click to zoom and a CPU/memory toggle.
