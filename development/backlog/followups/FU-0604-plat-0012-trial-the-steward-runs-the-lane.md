---
id: FU-604
picked_up_by: "`fix(FU-604)`"
status: "done: `fix(FU-604)` makes the lock the label `merge-lane-locked` on the lane login's own issue `merge-lane lock`, owned by the first run-id claim comment by that login since the label went on; D-315 (Stephen, Dec 10) records it and amends D-314"
---

PLAT-0012 trial: the steward runs the lane from a cloud session whose GitHub proxy refuses git data writes (`POST git/tags`, `POST`/`DELETE git/refs`, HTTP 403; `git push --delete` also fails), so the tag lock `merge-lane-lock` could never be taken there. Use a lock built only on the issues API.
