---
id: FU-667
picked_up_by: "CAD-0004 follow-up"
status: "done: this PR"
---

CAD-0004 PR 3 (review r1): Fermata's `recordLastUsed` turns a D1 failure into `false` without a log line, so the story's security line 6 (a failed write is seen) is only half met. Log the failure as a problem (no Grant id).
