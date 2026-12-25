---
id: FU-1026
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The list of files a fix PR may change without the Owner is kept by hand, and `merge_reach.py` checks it against what the release scripts load. Have it follow the backup scripts by the same rules, and any script a release script starts by its path, so the list stays right as scripts are added.
