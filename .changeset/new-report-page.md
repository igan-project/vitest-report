---
"@igan/vitest-report": minor
---

A new report page.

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
