---
id: FU-992
status: "open"
---

One changed case in `crates/repertoire-core/tests/poisoning/` makes the gate check every crate and edge package that depends on `repertoire-core`, though only that crate's own tests read the file. Look at whether a change that is only under a crate's `tests/` could select that crate alone, beside PLAT-0023's rules. Some tests read another crate's fixtures (`crates/arpeggio-core/tests/fixtures/pii_vectors.json`, for one), so those readers must still be found.
