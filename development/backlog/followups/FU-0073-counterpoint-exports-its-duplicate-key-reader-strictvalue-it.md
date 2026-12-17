---
id: FU-073
picked_up_by: "A `chore(FU-073)` PR after CTR-0004 merges and before ARP-0002"
status: "open"
---

Counterpoint exports its duplicate-key reader (`StrictValue`), its byte-level depth scan and its `string_id!` macro, so `arpeggio-core` can drop its copies (`json.rs`, `ids.rs`, about 150 lines).

Note (REP-0001, 2026-12-16): `repertoire-core` adds another copy of the strict JSON reader (from `fugue-core`'s `json.rs`, with paths built only from schema field names). Fold it in too.
