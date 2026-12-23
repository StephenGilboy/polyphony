---
id: FU-774
picked_up_by: "fix(FU-774)"
status: "done (#364)"
---

review-and-merge.sh refuses a chain PR once its plan PR has merged: the branch "does not change its plan", and a first commit with code has "no verdict yet" because the plan's APPROVE sits on main, before the branch. Stephen hand-merged OVT-0005 #320/#322/#326 and OVT-0006 #351 for this alone, and Fugue and Repertoire PRs were rebuilt plan-first to get past it. Fix: when main's plan at the merge base already has a Plan review APPROVE, the branch may leave the plan alone if it changes its PR notes, and main at the merge base counts as the commit before the branch's first. Not in scope: histories that carry a closed plan PR's merge commit (the foreign-parent rule) stay refused.
