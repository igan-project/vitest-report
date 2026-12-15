---
"@igan/vitest-report": minor
---

A benchmark task named `baseline` now measures the harness: when a scenario has one, the report compares the other tasks by net time per operation (`1 / hz` minus the baseline's), picks the rival among them only, labels the baseline row "harness floor", and shows "At the harness floor" when every task is within noise of it (2% of the baseline's time, or its margin of error if larger). Scenarios without a `baseline` task are unchanged.
