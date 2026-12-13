---
id: FU-015
picked_up_by: "Whoever breaks the FER epic into stories"
status: "closed: the 2026-12-07 gap review wrote CTR-0005 and FER-0001..0006, and ordered FER-0007..0010 by `depends_on` (FER-0009 after FER-0008, FER-0010 after FER-0009) with Counterpoint's `lib.rs`, WASM and TS paths in each"
---

Unplaced FER-0007..0010 list `crates/counterpoint/src/*.rs` files that CTR-0001's `crates/counterpoint/src/**` covers, ordered only through unwritten CTR-0005. The lint compares a story once it has a wave, so the story that places them must order them by `depends_on`.
