---
id: REP-0002
context: Library
epic: REP
title: repertoire-wasm and the TS binding the Worker uses
type: domain
wave: null   # after REP-0001
branch: story/REP-0002-repertoire-wasm
model_tier: mid
paths:
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - Cargo.toml
  - Cargo.lock
  - edge/pnpm-lock.yaml
depends_on: [REP-0001, CTR-0003, MOT-0001]
decisions: [D-24, D-343]
blocked_by_oq: []
acceptance:
  - "The Worker reaches every repertoire-core check, rule and renderer through repertoire-wasm, with generated TS types and the wire-type drift check"
  - "Given a refusal in Rust, when it crosses to TS, then it arrives as a typed error naming the same rule, never a thrown string"
security:
  - "Given malformed JSON or a value of the wrong type from TS, when passed to repertoire-wasm, then it is refused as a typed error and never panics across the boundary"
tasks:
  - follow FUG-0002's shape
---

## Intent
Give the Worker the Library's rules without a second copy in TypeScript.

## Out of scope
The Worker (REP-0003).
