---
"@igan/vitest-report": patch
---

The task named by the `floor` option is never ranked as a contender. Before, a floor task that another task beat (beyond noise) became an ordinary task, so a library could read "1.04× slower than baseline". Now it is never the best, the rival or counted in a verdict, whether or not it is usable as the floor; when it isn't, the other tasks are compared by `hz` and its row stays labeled "harness floor" with an empty bar.
