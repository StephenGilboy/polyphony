---
id: FU-805
picked_up_by: "A merge lane fix (PLAT)"
status: "open"
---

OVT-0007 (Stephen, 2026-12-20): a needs-owner PR stacked on lane PRs can be merged into a base the lane then abandons. #384 (PR 2, needs-owner) was stacked on #382's branch. Stephen merged it from GitHub's UI, so its squash landed on that branch (35789ef), not on `main`. The lane later re-landed #381/#382 from `main` as #386/#387, and nothing on `main` carried #384's change. Its deploy config was missing from `main` until it was re-landed as a new PR.

Fix candidates: the lane (or a check on needs-owner PRs) refuses or warns when a needs-owner PR's base is not `main`, and asks the builder to retarget it to `main` once its base lands; or, when the lane replaces a stacked base, it lists the PRs already merged into that base's branch and flags any whose change isn't on `main`.
