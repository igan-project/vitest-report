---
"@igan/vitest-report": patch
---

`--help` and `-h` work on every command (`vitest-report size --help` used to crash), and an unknown option is a usage error instead of a stack trace.
