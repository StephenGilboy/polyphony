---
id: FU-1018
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

CAD-0008's PR notes on `main` hold rounds labelled `(PR1)` and `(PR2)`, with no space (2026-12-24). The merge script read a PR's number only after a space, so each counted as a PR it couldn't name and used up the next free one on the plan's list: it said PR 3 had landed when it hadn't. #613 was refused for its own `(PR2)` label too. Read `(PR2)` as `(PR 2)` wherever labels are compared.
