---
id: FU-365
picked_up_by: "After CTR-0005, CTR-0007 and CTR-0008 merge"
status: "open"
---

FUG-0003: share one Ed25519 key vetter between Counterpoint and `fugue-core` (make Counterpoint's `vetted_key` public, or move it to a small shared module) and delete Fugue's copy. Until then a parity test keeps the copies equal.
