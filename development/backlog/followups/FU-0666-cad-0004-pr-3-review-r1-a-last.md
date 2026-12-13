---
id: FU-666
picked_up_by: "CAD-0004 follow-up or FER-0010"
status: "open"
---

CAD-0004 PR 3 (review r1): a last-used report racing a revoke or expiry can stamp `last_used_at` after the Grant's end entry. Add `AND NOT EXISTS` (the Grant's end entry) to Fermata's `recordLastUsed` UPDATE, with a storage test.
