---
id: FU-075
picked_up_by: "ARP-0002"
status: "open: `arpeggio-wasm` exports all seven and takes the Owner's Subject (ARP-0002 PR 2, #118); closes when PR 3 gives the Worker `@polyphony/arpeggio`, which doesn't exist yet"
---

ARP-0002 exposes `check_options` and `check_board` as well as `check_rubric`, `rank`, `explain`, `may_see` and `publish_check` (its "exposes only" list grows by two), and `may_see` takes the configured Owner's SubjectId (`OwnerSubject`). The duplicate-key, `-0`, `1.0` and `1e3` refusals hold only for raw JSON text that reaches Rust: the Worker passes request text through and never `JSON.parse` then re-stringifies, since `JSON.parse` keeps the last duplicate key and turns `1e3` into `1000` and `-0` into `0`.
