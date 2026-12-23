---
id: FU-969
picked_up_by: "A PLAT story"
status: "open"
---

Twice in three days, a change in GitHub's advisory database failed the `advisories` step on every pull request at once, whatever it changed, and the fix needed the Owner's merge: a new advisory on 2026-12-21 (FU-853), then its range being narrowed on 2026-12-23 so that our exception matched nothing (FU-854).

The second kind is the easy one. An unexpired exception that matches nothing hides nothing today, and its expiry date still bounds it. Let a pull request's gate report `unused-ignore` as a warning, and keep it a failure in the nightly full run. Expired or malformed entries still fail everywhere.

The first kind needs more care: fail a pull request only for advisories against versions it adds or changes, and fail the nightly and the gate before production for all of them. A new advisory must still reach someone the same day.

Both loosen what D-185 says, so the story needs the Owner's OK.
