---
id: FU-639
picked_up_by: "PLAT"
status: "open"
---

`merge_rules.check_order` compares a branch's first commit with the plan verdict "before" it, which is always none, so a chain PR branched from `main` after its plan's APPROVE fails unless its first commit is paperwork (OPS-0004 PR 4a, #159, had to be re-made as #162). Read the plan at the merge base as the verdict before the first commit, with a `merge.test.sh` case. Owner path (`merge_*.py`), so Stephen merges it.
