---
id: FU-603
picked_up_by: "with FU-600, after the trial"
status: "open"
---

PLAT-0012 code review round 2 notes: one PR whose fetch fails or that shares no history with `main` stops the whole run (skip it instead); a failed lock read before a merge counts as a lost lock; every HTTP 422 counts as "lock held"; the conflict scenario's assertion is loose; no pre-flight for git 2.38+; a dry run and a real run share `refs/merge-lane/*`; `tools.table` has no unit assertion; an end-to-end "head moved after judging" scenario.
