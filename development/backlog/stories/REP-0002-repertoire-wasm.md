---
id: REP-0002
context: Library
epic: REP
title: repertoire-wasm and the TS binding the Worker uses
status: done
type: domain
wave: null   # after REP-0001
branch: story/REP-0002-repertoire-wasm
model_tier: mid
paths:
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - crates/repertoire-core/src/**
  - crates/repertoire-core/tests/**
  - crates/repertoire-core/schema/**
  - Cargo.toml
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - edge/.oxlintrc.json
  - development/scripts/edge/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - GLOSSARY.md
depends_on: [REP-0001, CTR-0003, MOT-0001]
decisions: [D-24, D-343]
blocked_by_oq: []
acceptance:
  - "The Worker reaches the entry points in crates/repertoire-wasm/exports.txt, each taking text and returning JSON matching the core's or the binding's committed schemas, with generated TS types and the wire-type drift check; no checked value is built in TS"
  - "Given a refusal in Rust, when it crosses to TS, then it arrives as a typed error naming the same rule, never a thrown string"
  - "Given a Lesson, withdrawn Lesson, Proposal or Sketch the core wrote, when its stored bytes are read back without the config, then the same value comes back, a worst case at every cap included, and any other spelling of it is refused"
security:
  - "Given malformed JSON or a value of the wrong type from TS, when passed to repertoire-wasm, then it is refused as a typed error and never panics across the boundary"
  - "Given a stored Lesson whose text or Audience no longer matches its stored hash, when read back, then it is refused and nothing is shown or published from it"
  - "Given a viewer outside a Lesson's Audience, when lessons or lookup is called, then the answer is the same as for a missing id and the framed text holds nothing of it"
  - "Given a stored Proposal, when its summary is built for the Owner's list, then it holds no title, text or review note"
  - "Given an over-cap string from TS, when passed to any export, then it is refused before it is copied into WASM"
  - "Given a Proposal whose security-change flag is set when published, when the Owner's security tick was not given, then it is refused and nothing is published, whatever an earlier approval call answered"
  - "Given a synthetic config, Proposal, Lesson or Sketch, when any export runs with the production environment, then it is refused (D-349)"
  - "Given a Proposal flagged as touching a security control by a security Theme or a contradicts link alone, when listed, shown for Approval or published, then it carries the same flag each time"
tasks:
  - "PR 1a: stored Lessons in the core (read_record, ApprovedText reader, tombstones keep synthetic)"
  - "PR 1b: Stored Proposal envelope and stored Sketch reader in the core"
  - "PR 2a: repertoire-wasm envelope, caps, check_config, themes, limits, oversized"
  - "PR 2b: lessons and lookup over a ViewerWire"
  - "PR 3a: add_sketch, sketches, sketch_expired"
  - "PR 3b: propose, my_proposal, proposal_summary"
  - "PR 3c: proposal_view, approval, publish with the security tick, withdraw"
  - "PR 4a: @polyphony/repertoire package and parity test"
  - "PR 4b: gate wiring and README"
  - "PR 5: boundary tests"
---

## Intent
Give the Worker the Library's rules without a second copy in TypeScript.

## Out of scope
The Worker (REP-0003).
