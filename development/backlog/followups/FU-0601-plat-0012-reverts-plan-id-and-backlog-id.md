---
id: FU-601
picked_up_by: "PLAT-0012 follow-up story"
status: "open"
---

PLAT-0012: reverts, `plan(<ID>)` and `backlog(<ID>)` PRs are merged by hand (runbook "PRs that are not story PRs"). Teach the lane to merge them: a revert verified as exactly undoing one squash commit on `main`, and plan or backlog PRs with `check` green and no owner path, each pinned to its head.
