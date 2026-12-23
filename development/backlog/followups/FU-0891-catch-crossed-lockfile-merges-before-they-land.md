---
id: FU-891
picked_up_by: "Platform backlog"
status: "open"
---

FU-890: two PRs, each green on its own, broke `main`'s `edge/pnpm-lock.yaml` together. One added a package with the old pins, and the other bumped those pins and dropped the old entries. The "branch up to date" rule is off (D-310 era), so neither PR ran against the other. A cheap check before a merge: `review-and-merge.sh` (and the by-hand path for non-story PRs) applies the PR's diff to the current `main` and runs `pnpm install --frozen-lockfile --lockfile-only --ignore-scripts` in `edge/` and in each spike. That takes a few seconds and needs no network beyond the store. Run it only when the PR, or anything merged since the PR's last CI run, touches a `package.json` or a lockfile. A second, cheaper guard: when CI on `main` turns red at `fetch`, the lane already stops (exit 4), so the cost today is the time until someone fixes it, not a cascade of bad merges.
