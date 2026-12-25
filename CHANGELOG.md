# @igan/vitest-report

## 0.5.0

### Minor Changes

- 272ee72: A new report page.

  - The top shows the benchmarks your library is first in, of all compared, and its bundle size, or what there is to fix with every error.
  - Benchmarks are drawn on one chart, from slower to faster. Pick an opponent, show only what is slower or too close to call, and open a result for its bars and its profile.
  - A difference within the two margins of error is too close to call. It is no longer called faster or slower.
  - A task named `subject (variant)` is the subject in another setting and no longer an opponent, so the count of firsts can change.
  - Test files open to a list of their tests with durations, in place of the squares. The slowest and the skipped tests have lists of their own.
  - A light and dark switch, and fonts and pictures that come with the report, in `assets/`. Publish that folder too.
  - Every report also has `banner.svg`, its top as a picture for a pull request comment, and `summary` in `meta.json`, the same in one sentence.
  - Your logo and `links` are at the foot of the page. The bar at the top has vitest-report's new logo and your title.
  - The browser tab has an icon.
  - A benchmark task without a usable rate shows "no result" and isn't compared. It no longer leaves the page empty.
  - `theme.bandText` has no effect any more.

### Patch Changes

- 95ede2a: The default footer shows igan's redrawn logo.

## 0.4.0

### Minor Changes

- ab52b9e: New `vitest-report merge <dir...> --out <dir>` command: merges report folders made on several machines (CI shards) into one complete report folder. A file of the same project and path in a later folder replaces the earlier one, the profiles' frame tables are merged into one, `meta.json` keeps the first folder's commit and the latest time of each kind of run, and the page is rewritten. `--out` may be one of the folders. A missing folder, a folder with no data files, invalid JSON or another `schema` is an error.

## 0.3.1

### Patch Changes

- c4739f1: The task named by the `floor` option is never ranked as a contender. Before, a floor task that another task beat (beyond noise) became an ordinary task, so a library could read "1.04× slower than baseline". Now it is never the best, the rival or counted in a verdict, whether or not it is usable as the floor; when it isn't, the other tasks are compared by `hz` and its row stays labeled "harness floor" with an empty bar.
- 452b4d9: Clearing the benchmark search puts every section back as it was when the search started, or as you left it by clicking its title during the search. A section opened by find-in-page or the keyboard before a search stays open after it.

## 0.3.0

### Minor Changes

- 7b872cc: New `floor` option: the name of a benchmark task that measures the harness itself, e.g. `vitestReport({ floor: "baseline" })`. A scenario with a task of that name is compared by net time per operation (`1 / hz` minus the floor's), the floor row is labeled "harness floor", and the page shows "At the harness floor" when every task is within noise of it. Two tasks are "about as fast" when their net times differ by no more than their own errors added, or 2% of the floor's time. A floor task slower than the others is an ordinary task. Off by default: without the option every scenario is compared by `hz`, whatever its tasks are called.
- 59f659e: The page's test files are grouped into collapsible folders by their relative paths (a folder whose only child is another folder joins it, like `tests/unit/`), and each benchmark section is collapsible. Everything starts collapsed. The benchmark search now hides what doesn't match instead of graying it out: it opens the sections with a match (library or benchmark names, case-insensitive), hides the others, shows "No benchmarks match." when nothing does, and clearing it restores the collapsed sections plus any the reader opened. The headline verdicts don't change with the search.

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
