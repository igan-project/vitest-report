---
"@igan/vitest-report": minor
---

The page's test files are grouped into collapsible folders by their relative paths (a folder whose only child is another folder joins it, like `tests/unit/`), and each benchmark section is collapsible. Everything starts collapsed. The benchmark search now hides what doesn't match instead of graying it out: it opens the sections with a match (library or benchmark names, case-insensitive), hides the others, shows "No benchmarks match." when nothing does, and clearing it restores the collapsed sections plus any the reader opened. The headline verdicts don't change with the search.
