---
id: FU-970
picked_up_by: "Its own fix PR"
status: "open"
---

Found while catching #556 up after #500 merged. `development/runbooks/merge-lane.md` tells a stacked PR to merge its base's final head, then the squash with `git merge -s ours <squash>`, then `main`. When `main` had commits that the base's final head lacked at the time of the squash, `-s ours` marks those commits as merged without taking their changes. The merge of `main` then brings nothing in for them, so the PR's diff undoes them.

The step that is missing is a merge of the squash's parent (`git merge <squash>^`) before the `-s ours` merge. Add it to the runbook, and say how to check the result: the PR's diff against `main` changes only the PR's own files and reverts nothing. See whether the merge script's stacked check (D-361) already refuses a branch caught up the wrong way, and add a scenario either way. FU-822 mentions the right order in passing.
