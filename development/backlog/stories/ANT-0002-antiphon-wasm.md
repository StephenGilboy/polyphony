---
id: ANT-0002
context: Contact
epic: ANT
title: antiphon-wasm and the TS binding the Worker uses
type: domain
wave: null   # after ANT-0001, CTR-0003 and MOT-0001
branch: story/ANT-0002-antiphon-wasm
model_tier: mid
paths:
  - crates/antiphon-wasm/**
  - edge/workers/motif-antiphon/src/core/**
  - Cargo.lock
depends_on: [ANT-0001, CTR-0003, MOT-0001]
decisions: [D-24, D-30, D-90]
blocked_by_oq: []
acceptance:
  - "antiphon-wasm exposes check_message, intake, check_vocabulary, check_triage, decide_priority, notification_plan, render_owner_email and retention, each taking and returning JSON matching antiphon-core's exported schemas"
  - "The Worker's TS types for those values are generated from the schemas, and a drift test fails when they differ"
  - "Given the same inputs, when called through WASM and natively, then the outputs are byte-identical (a shared test vector file)"
security:
  - "Given input over the core's byte limit, when passed to the binding, then it is refused before it crosses into WASM"
  - "Given a panic or out-of-memory inside WASM, when it happens, then the binding returns an internal error value and the isolate never serves a half-built answer"
  - "Given the built Worker, when inspected, then only the functions above are exported from antiphon-wasm"
tasks:
  - crates/antiphon-wasm wrapper, mirroring arpeggio-wasm's shape
  - generated TS types and the thin TS binding
  - shared test vectors
---

## Intent
Give the Antiphon Worker its rules through one narrow, typed door, so no rule of the switchboard is ever written in TypeScript.

## Notes
- From ANT-0001's build: the Message wire shape is flat (Field ids beside the Message's own keys, money ranges as dotted keys); `check_suggestion` returns a `Triage` value (Suggested, or Untriaged with why), not an option.

## Out of scope
Anything with IO.
