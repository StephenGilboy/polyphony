---
id: FU-666
picked_up_by: "FER-0010 PR 2 (done: recordLastUsed changes nothing once the Grant has an end entry)"
status: "done"
---

CAD-0004 PR 3 (review r1): a last-used report racing a revoke or expiry can stamp `last_used_at` after the Grant's end entry. Add `AND NOT EXISTS` (the Grant's end entry) to Fermata's `recordLastUsed` UPDATE, with a storage test.
