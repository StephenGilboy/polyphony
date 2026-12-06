---
id: ARP-0002
context: Ranking
epic: ARP
title: arpeggio-wasm and the TS binding the Worker uses
type: domain
wave: null   # after ARP-0001, CTR-0003 and MOT-0001
branch: story/ARP-0002-arpeggio-wasm
model_tier: mid
paths:
  - crates/arpeggio-wasm/**
  - edge/workers/motif-arpeggio/package.json
  - edge/workers/motif-arpeggio/tsconfig.json
  - edge/workers/motif-arpeggio/src/domain/ranking/**
  - edge/workers/motif-arpeggio/test/domain/**
  - Cargo.lock
depends_on: [ARP-0001, CTR-0003, MOT-0001]
decisions: [D-24, D-25, D-30, D-32, D-35, D-70, D-71, D-73]
blocked_by_oq: []
acceptance:
  - "Given a Rubric and Options as JSON, when ranked through the binding, then the Ranking equals the Rust core's for the shared fixtures, byte for byte"
  - "Given an invalid Rubric, when checked through the binding, then the same problems, paths and rules come back as values, never as a thrown exception"
  - "The generated TS types for Rubric, Options, Ranking and Explanation come from the exported JSON Schemas, and the gate fails when they drift"
  - "The binding is built the same way as counterpoint-wasm (CTR-0003), and its size and per-call cost are recorded in the PR notes"
security:
  - "Given input over the core's byte limit, when passed to the binding, then it is refused before it is copied into WASM memory"
  - "Given a panic or trap inside WASM, when it happens, then the binding returns an internal error value, drops and re-creates the WASM instance before the next call (tested), and echoes nothing from the input"
  - "Given the binding, then it exposes only check_rubric, rank, explain, may_see and publish_check: no allocator or memory export is reachable from domain code"
tasks:
  - crates/arpeggio-wasm with wasm-bindgen, mirroring counterpoint-wasm's build and size budget
  - the Worker package skeleton (domain half only) with src/domain/ranking/ wrapping the WASM in result values
  - shared fixtures run by both cargo test and Vitest
---

## Intent
Let the Arpeggio Worker call the exact same ranking rules the Rust core tests, with no second implementation in TypeScript and no way for a WASM failure to look like a result.

## Notes
- Follow whatever CTR-0003 settles for building, loading and measuring WASM; survey it first.
- No access decision lives here; claims are checked with `@polyphony/counterpoint` in ARP-0003.

## Out of scope
Tools, claims, storage.
