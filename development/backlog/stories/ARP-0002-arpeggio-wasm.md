---
id: ARP-0002
context: Ranking
epic: ARP
title: arpeggio-wasm and the TS binding the Worker uses
type: domain
wave: null   # after ARP-0001, CTR-0003 and MOT-0001
branch: story/ARP-0002-arpeggio-wasm
model_tier: top
paths:
  - crates/arpeggio-wasm/**
  - edge/packages/arpeggio/**
  - crates/arpeggio-core/src/board.rs
  - crates/arpeggio-core/src/lib.rs
  - crates/arpeggio-core/tests/ranking.rs
  - Cargo.toml
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - edge/.oxlintrc.json
  - development/scripts/edge/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/backlog/followups.md
depends_on: [ARP-0001, CTR-0003, MOT-0001]
decisions: [D-24, D-25, D-30, D-32, D-35, D-70, D-71, D-73, D-198]
blocked_by_oq: []
acceptance:
  - "Given a Rubric and Options as JSON, when ranked through the binding, then the envelope text equals the Rust crate's for every shared fixture, byte for byte (string equality, the fixture read in place by both), and request text reaches Rust untouched (never parsed and re-stringified)"
  - "Given an invalid Rubric, when checked through the binding, then the same problems, paths and rules come back as values, never as a thrown exception, and a stored Board that fails its check, or is over its cap, gives StoredBoardInvalid with no path, rule or sample"
  - "Given a chat caller, when maySee runs, then at most the Public view of the Owner's public Board, never the Owner view; and a chat caller holding any Scope beyond the Public set gets InvalidScopes"
  - "Given a Board that passes publishCheck, then the result is the checked PublicBoard, which is what the Worker publishes"
  - "The generated TS types for Rubric, Options, Ranking, Explanation, Board, BoardView, PublicBoard, RankingError and the binding's error come from the exported JSON Schemas, and the gate fails when they drift"
  - "The binding is built the same way as counterpoint-wasm (CTR-0003), over the shared runtime `@polyphony/wasm-runtime` (FU-351), not a copy, and its size and per-call cost are recorded in the PR notes"
security:
  - "Given input over the core's byte limit, when passed to the binding, then it is refused before it is copied into WASM memory, including a 4-byte character that crosses the cap"
  - "Given a panic or trap inside WASM, when it happens, then the binding returns an internal error value, resets the module's state with wasm-bindgen's reset function before the next call (tested against the real glue, one export made to throw a RuntimeError), and echoes nothing from the input"
  - "Given the binding, then it exposes only check_rubric, check_options, check_board, rank, explain, may_see, publish_check, limits and oversized, pinned by exports.txt and a public-name list; no allocator, memory, instance or glue internal is reachable from any importer of @polyphony/arpeggio"
  - "Given input text that is not well-formed UTF-16 (a lone surrogate), when passed to the binding, then MalformedInput, never a replaced character"
tasks:
  - crates/arpeggio-wasm with wasm-bindgen, mirroring counterpoint-wasm's build and size budget
  - the `@polyphony/arpeggio` package over `@polyphony/wasm-runtime`; ARP-0003 makes the Worker with `new-motif.mjs`
  - shared fixtures run by both cargo test and Vitest
---

## Intent
Let the Arpeggio Worker call the exact same ranking rules the Rust core tests, with no second implementation in TypeScript and no way for a WASM failure to look like a result.

## Notes
- Follow whatever CTR-0003 settles for building, loading and measuring WASM; survey it first.
- No access decision lives here; claims are checked with `@polyphony/counterpoint` in ARP-0003.

## Out of scope
Tools, claims, storage.
