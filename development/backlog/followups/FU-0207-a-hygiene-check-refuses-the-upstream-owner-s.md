---
id: FU-207
picked_up_by: "PLAT-0006"
status: "closed: PLAT-0006 (PR #45): the gate's `owner-name` step, fed by the repository variable `POLYPHONY_UPSTREAM_OWNER_NAMES`; the `contract.rs` fixture is on the dated allowlist until FU-290"
---

A hygiene check refuses the upstream Owner's name in `crates/**` and `edge/**`, the name coming from a CI variable, not the repo; `crates/counterpoint/tests/contract.rs`'s "Stephen's work" fixture changes to a synthetic name first (D-104).
