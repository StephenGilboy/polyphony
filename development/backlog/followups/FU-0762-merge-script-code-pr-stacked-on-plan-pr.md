---
id: FU-762
status: "done (#364, FU-774: an approved plan on `main` at the merge base comes before the branch's first commit)"
---

FER-0012 (PR 1, #310 replaced by #317): `review-and-merge.sh` has no path for a code PR stacked on a plan-only PR. Once the plan PR squashes and the code PR catches up (the base's history, `-s ours` the squash, then `main`), the script refuses it twice by design: "the branch does not change its plan" (the plan merged in its own PR), and "commit <first code commit> changes ... before the plan's APPROVE (no verdict yet)", because stacked mode leaves the plan branch's history out of the commit walk, so no plan verdict precedes the first code commit. The workaround was a new branch with a plan-only commit first and a fresh review round. Fix: in stacked mode, seed the walk's plan verdict from the reviewed base's plan file, and accept a plan that already changed in the base PR it is stacked on; a test with a plan PR plus a stacked code PR.
