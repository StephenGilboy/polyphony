---
id: FU-804
picked_up_by: "Its own fix PR"
status: "done: this PR (review-and-merge.sh and the lane take fix(FU-n) PRs: follow-up filed and done, Code review APPROVE with Not checked, CI green, no owner path, plan or story)"
---

review-and-merge.sh refused every `fix(FU-n)` PR as "not a story PR", since its title rule wants a story's four-digit id (FU-774, FU-801 and FU-802 were refused), and the merge lane listed them "by hand". Agent-reviewed fix PRs that touch no owner path waited on Stephen for that alone. Fix: a `fix(FU-<n>)` title goes through the script with its own checks in place of the story and plan ones: the follow-up file at the head with its id and a done status, the branch changing its PR notes, a last Code review APPROVE with its Not checked list and no code after it, CI and PR state, claimed numbers, and no change to an owner path, a plan or a story. The lane sends such PRs to the script.
