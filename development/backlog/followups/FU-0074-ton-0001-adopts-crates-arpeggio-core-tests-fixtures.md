---
id: FU-074
picked_up_by: "TON-0001"
status: "closed: TON-0001 (PR #73) ports `arpeggio_core::pii` to `edge/packages/tonic/src/domain/net.ts`; a Node test reads `pii_vectors.json` in place and runs every `refuse` and `pass` string through the net, a text field and a percent-encoded link URL"
---

TON-0001 adopts `crates/arpeggio-core/tests/fixtures/pii_vectors.json` and the same email and phone rules (`arpeggio_core::pii`): any non-whitespace local part before `@`, `＠` or `﹫` and a dotted domain; digit runs with separator groups of up to two of space `.` `-` `(` `)`, refused at 10 or more digits, or 8 after a `+`. Both nets must agree on every vector.
