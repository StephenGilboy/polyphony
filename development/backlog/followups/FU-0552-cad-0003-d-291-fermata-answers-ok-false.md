---
id: FU-552
picked_up_by: "After FER-0003 (Fermata's `oauth/` paths)"
status: "done: this PR"
---

CAD-0003 (D-291): Fermata answers `{ ok: false }` when its own startup or D1 read fails, so Cadence shows a Fermata outage as a 401 rather than a 503. Give Fermata's TokenAuthority an `unavailable` answer and map it to Cadence's 503.
