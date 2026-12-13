---
id: FU-224
picked_up_by: "Orchestrator, with PR #35"
status: "open"
---

For Stephen with PR #35 (D-131): a Response flagged S11 together with a drop-set code (say S1 and S11) is Dropped by FUG-0013's rule, since D-131 overrides only the sorter; if any S11 Response should be Held, move the S11 rule above the drop-set rule (one line and a test). Once PR #35 merges, FUG-0013's `decisions:` gains D-131 and D-132.
