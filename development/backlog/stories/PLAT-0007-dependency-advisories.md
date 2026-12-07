---
id: PLAT-0007
context: Platform
epic: PLAT
title: Dependency advisories fail the gate
type: platform
wave: null   # after ACC-0001
branch: story/PLAT-0007-dependency-advisories
model_tier: mid
paths:
  - development/scripts/advisories/**
  - development/scripts/tests/advisories/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/lib/tools.table
  - development/scripts/lib/tools.sh
  - deny.toml
depends_on: [ACC-0001]
decisions: [D-40, D-15, D-42]
blocked_by_oq: []
acceptance:
  - "Given a Cargo.lock that resolves a crate version with a RustSec advisory, when the gate runs, then the advisories step fails and names the advisory"
  - "Given a pnpm lockfile that resolves a package version with a published advisory, when the gate runs, then the advisories step fails and names it"
  - "Given an advisory that does not apply, when it is ignored, then the ignore lives in a reviewed file with the advisory id, the reason and an expiry date, and an expired ignore fails the gate"
  - "Given the advisory database can't be fetched, when the gate runs offline, then the step uses the copy fetched in the fetch step or fails; it never passes without a database"
security:
  - "Given a malicious or vulnerable dependency update, when its pull request runs the gate, then a known advisory against it blocks the merge"
tasks:
  - pin cargo-deny (or cargo-audit) in tools.table; fetch the RustSec database in the fetch step
  - pnpm's audit for the edge workspace, or an equivalent offline-capable check
  - gate step and gate test line
---

## Intent
A dependency with a known advisory can't reach `main`. Today only a PR note guards the curve25519-dalek advisory (FU-110), and nothing checks the TypeScript side.

## Notes
- Picks up FU-110.
- Depends on ACC-0001 only because both change `tools.table` and `tools.sh`.

## Out of scope
Dependabot itself (PLAT-0005), the quarterly research refresh (OPS-0002).
