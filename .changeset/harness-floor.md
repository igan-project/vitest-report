---
"@igan/vitest-report": minor
---

A benchmark task named `baseline` now measures the harness: when a scenario has one, the report compares the other tasks by net time per operation (`1 / hz` minus the baseline's), picks the rival among them only, labels the baseline row "harness floor", and shows "At the harness floor" when every task is within noise of it (the baseline's and the task's own absolute error added, or 2% of the baseline's time if larger), and calls two tasks "about as fast" when their net times are within their combined noise. A `baseline` task slower than the others is a normal task, not the floor. Scenarios without a `baseline` task are unchanged.
