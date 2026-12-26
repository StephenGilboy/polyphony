---
id: FU-1054
picked_up_by: null
status: "open"
---

`development/runbooks/motif-switch.md` and `development/runbooks/public-test.md` say when an agent may act on Cloudflare, but `development/runbooks/` isn't in `OWNER_PATHS` (`development/scripts/lib/merge_lane.py`). A story or plan PR could widen either exception and merge without Stephen.

Recommendation: add those two pages and `development/runbooks/README.md` (its "Owner steps" names the exceptions) to `OWNER_PATHS`, not the whole folder, since stories edit the other runbooks often. Found in FU-1052's code review, round 1.
