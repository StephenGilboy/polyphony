---
id: FU-946
picked_up_by: "Its own fix PR"
status: "done: fix(FU-946)"
---

Check that a merge of `main` keeps `main`'s changes. The merge script now compares each merge commit in a PR with the merge git makes of the same two parents, and counts every path that differs as changed by that commit.

The same PR closes what the last review of FU-872 left open in the same files: an approval keeps its round and label once more code came, review rounds are read wherever they stand, a chain PR that landed without a label counts as landed, and one more failed read refuses.
