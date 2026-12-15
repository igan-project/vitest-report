---
"@igan/vitest-report": minor
---

New `vitest-report merge <dir...> --out <dir>` command: merges report folders made on several machines (CI shards) into one complete report folder. A file of the same project and path in a later folder replaces the earlier one, the profiles' frame tables are merged into one, `meta.json` keeps the first folder's commit and the latest time of each kind of run, and the page is rewritten. `--out` may be one of the folders. A missing folder, a folder with no data files, invalid JSON or another `schema` is an error.
