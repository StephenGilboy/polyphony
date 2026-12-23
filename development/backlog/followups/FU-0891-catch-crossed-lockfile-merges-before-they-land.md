---
id: FU-891
picked_up_by: "Its own fix PR"
status: "done: merged-lockfile.sh checks the lockfiles as main would hold them, in every merge through the script and before a merge by hand"
---

FU-890: two PRs, each green on its own, broke `main`'s `edge/pnpm-lock.yaml` together. One added a package with the old pins, and the other bumped those pins and dropped the old entries. The "branch up to date" rule is off (D-310 era), so neither PR ran against the other. A cheap check before a merge: `review-and-merge.sh` (and the by-hand path for non-story PRs) applies the PR's diff to the current `main` and runs `pnpm install --frozen-lockfile --lockfile-only --ignore-scripts` in `edge/` and in each spike. That takes a few seconds and needs no network beyond the store. Run it only when the PR, or anything merged since the PR's last CI run, touches a `package.json` or a lockfile. A second, cheaper guard: when CI on `main` turns red at `fetch`, the lane already stops (exit 4), so the cost today is the time until someone fixes it, not a cascade of bad merges.

Built as `development/scripts/merged-lockfile.sh`. It checks only when the PR itself changes a `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml`: if it changes none, the merged files are `main`'s own, so it can't be what breaks them. A merge from GitHub's own button still doesn't run it (runbook `development/runbooks/merge-lane.md`).
