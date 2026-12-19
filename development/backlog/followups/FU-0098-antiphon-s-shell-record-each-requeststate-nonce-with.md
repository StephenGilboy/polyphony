---
id: FU-098
picked_up_by: "ANT-0003 (the log half, its PR 2); FU-765 (the nonce half)"
status: "open"
---

Antiphon's shell: record each requestState nonce with an atomic insert-if-absent (D1 unique key), so two concurrent replies can't both pass `check_claim`; and never log the 64-character samples in `antiphon-core` errors (D-99), only path and rule.
