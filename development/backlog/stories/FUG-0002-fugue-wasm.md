---
id: FUG-0002
context: Publishing
epic: FUG
title: fugue-wasm and the TS binding the Worker uses
type: domain
wave: null   # after FUG-0001, FUG-0013, CTR-0003 and MOT-0001
branch: story/FUG-0002-fugue-wasm
model_tier: mid
paths:
  - crates/fugue-wasm/**
  - edge/workers/motif-fugue/src/core/**
  - Cargo.lock
depends_on: [FUG-0001, FUG-0013, CTR-0003, MOT-0001]
decisions: [D-24, D-25, D-30, D-110]
blocked_by_oq: []
acceptance:
  - "fugue-core's checks and rules are callable from TypeScript through fugue-wasm with generated types"
  - "Request text reaches Rust as text; the binding never parses and re-stringifies JSON (FU-075's lesson)"
  - "Errors cross as typed values, never thrown strings"
security:
  - "Given input over the core's byte limits, when passed to the binding, then it is refused before reaching Rust's parser"
  - "Given a production build, when inspected, then no test-only export or fixture is present"
tasks:
  - wasm-bindgen wrapper exposing only the functions the Worker needs
  - generated TS types and a drift check
---

## Intent
Give the Worker the Rust rules without letting any rule drift into TypeScript.

## Out of scope
The Worker's behaviour.
