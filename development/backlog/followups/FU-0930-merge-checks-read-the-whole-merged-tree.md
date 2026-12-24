---
id: FU-930
picked_up_by: "Its own fix PR"
status: "done: both checks write trees out through lib/merge_tree.sh, and a lockfile removed without its workspace is refused"
---

FU-891's code review (round 1, 2026-12-23, non-blocking): make the merge checks see the merged tree exactly as a checkout would.

1. `development/scripts/merged-lockfile.sh` finds workspaces by their lockfile, so it says nothing about a workspace whose lockfile the merge removes. It should refuse when a lockfile `main` has is gone while its `package.json` stays.
2. It reads trees with `git archive`, which applies export attributes and so can differ from a checkout. `review-and-merge.sh` reads trees the same way for a fix PR's reach check (FU-804). Both should write the tree out with a temporary index and `git checkout-index`, through one shared helper.

CI installs from a real checkout, so it stays the backstop for `edge/` until then.
