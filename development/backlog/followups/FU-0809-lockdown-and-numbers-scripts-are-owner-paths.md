---
id: FU-809
picked_up_by: "later"
status: "open"
---

FU-804's round 2 review: `development/scripts/lockdown/lockdown.sh` runs on Stephen's machine with his Cloudflare login, and `development/scripts/numbers.sh` is run by `review-and-merge.sh` for the number claims check, but neither is in `merge_lane.OWNER_PATHS`, so a story PR whose plan names them merges through the lane. Add `development/scripts/lockdown/*` and `development/scripts/numbers.sh` to `OWNER_PATHS` with a lane scenario. (Fix PRs can't change either already: they are outside `merge_rules.FIX_ALLOWED`.)
