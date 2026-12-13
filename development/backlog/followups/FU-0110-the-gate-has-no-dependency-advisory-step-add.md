---
id: FU-110
picked_up_by: "PLAT-0007"
status: "closed: PLAT-0007 (PR #48) added the gate's `advisories` step (cargo-deny against RustSec over `Cargo.lock`, and the npm registry's audit over every pnpm and npm lockfile; D-185)"
---

The gate has no dependency-advisory step: add one (`cargo deny check advisories` or `cargo audit`, against the RustSec database, over `Cargo.lock`) so a vulnerable resolved version fails the gate. Motivating case: RUSTSEC-2026-0620 means `Cargo.lock` must keep curve25519-dalek at 5.1.0 or later once CTR-0002 adds Ed25519; today only that PR note guards it.
