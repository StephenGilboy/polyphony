---
id: FU-809
picked_up_by: "later"
status: "done: this PR"
---

FU-804's round 2 review: `development/scripts/lockdown/lockdown.sh` runs on Stephen's machine with his Cloudflare login, and `development/scripts/numbers.sh` is run by `review-and-merge.sh` for the number claims check, but neither is in `merge_lane.OWNER_PATHS`, so a story PR whose plan names them merges through the lane. Add `development/scripts/lockdown/*` and `development/scripts/numbers.sh` to `OWNER_PATHS` with a lane scenario. (Fix PRs can't change either already: they are outside `merge_rules.FIX_ALLOWED`.)

Added on 2026-12-23: the same holds for the files agents work and review by (`AGENTS.md`, `development/implementer-brief.md`, `development/review/*`) and for the gate's planner (`development/scripts/affected.py`). #437 changed `AGENTS.md` as a story PR and touched no owner path, so the lane could have merged it. The number ledger's rules (`lib/number_ledger.py`) go in with `numbers.sh`.
