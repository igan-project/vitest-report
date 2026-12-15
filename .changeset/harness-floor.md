---
"@igan/vitest-report": minor
---

New `floor` option: the name of a benchmark task that measures the harness itself, e.g. `vitestReport({ floor: "baseline" })`. A scenario with a task of that name is compared by net time per operation (`1 / hz` minus the floor's), the floor row is labeled "harness floor", and the page shows "At the harness floor" when every task is within noise of it. Two tasks are "about as fast" when their net times differ by no more than their own errors added, or 2% of the floor's time. A floor task slower than the others is an ordinary task. Off by default: without the option every scenario is compared by `hz`, whatever its tasks are called.
