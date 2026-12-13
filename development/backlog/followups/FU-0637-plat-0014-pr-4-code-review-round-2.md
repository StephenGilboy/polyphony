---
id: FU-637
picked_up_by: "PLAT-0014 follow-up"
status: "open"
---

PLAT-0014 PR 4 code review round 2: the long-list scenario passes with either cap removed (pin a line-length and a section-size limit separately); a notes path that is a symlink or submodule is skipped silently, so a PR whose only notes change is one reads "changes no PR notes" (say it was skipped); the workflow scenario would miss a second `git show "$HEAD_SHA:...merge_rules.py"` line (assert the only `merge_rules.py` source is `$BASE_SHA`).
