---
group: "2026-12-12 Review evidence (PLAT-0014)"
---

### D-323 Head code runs only in `review-proof`, and its result is evidence, not a gate [PROPOSED 2026-12-12; written by PLAT-0014]
`review-proof` runs the pull request's changed test files on the base code and on the head, read-only, without network after the fetch, with a cleaned environment, and reports each as proved, proved weakly (didn't build before), passed before, fails now or not proved (with why). It always exits 0, has its own time budget, and its summary says the pull request could forge it. The merge lane ignores a `review-proof` run from `github-actions` by name. No result crosses a job boundary.
*Why:* "fails without the change" (review checklist item 1) is the cheap test of a test's strength, but head code can write its own job's files, so it can't be trusted as a gate; `check` stays the gate.
