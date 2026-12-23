---
id: FU-854
picked_up_by: "Its own fix PR"
status: "done (fix PR: the entry is gone, because GitHub narrowed the advisory to plist 5.0.0)"
---

FU-853 (2026-12-21) set GHSA-rwwr-mcmf-whxp aside in `development/scripts/advisories/ignores.toml` until 2027-01-31: `@guidepup/guidepup` 0.41.1, its newest release that day, still asks for plist `^4.0.0`, and the advisory covers every plist below 5.0.1.

Before the entry expires (after that day the gate fails on it), look for a Guidepup release that takes plist 5.0.1 or later, bump to it and remove the entry; the gate refuses an entry that matches nothing, so both go in one PR. If there is no such release, either renew the entry with a fresh look at the reason, or force plist with a pnpm `overrides` entry, which first needs `overrides` on `ALLOWED_SETTINGS` in `advisories.py` (and D-185's list of allowed settings, so the Owner's merge). plist 5 parses strings that start with `bplist` as binary, so check that Guidepup still passes it only XML.

If GitHub corrects the advisory's range to start at plist 5.0.0, the entry matches nothing and every pull request fails on `unused-ignore` before the expiry date. The fix then is to delete the entry.

2026-12-23: that happened. GitHub narrowed the range to `>=5.0.0 <5.0.1`, so plist 4.0.0 is no longer covered, and the entry is deleted.
