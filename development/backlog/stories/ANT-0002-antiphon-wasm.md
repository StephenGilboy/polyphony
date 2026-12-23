---
id: ANT-0002
context: Contact
epic: ANT
title: antiphon-wasm and the TS binding the Worker uses
status: done
type: domain
wave: null   # after ANT-0001, CTR-0003 and MOT-0001
branch: story/ANT-0002-antiphon-wasm
model_tier: mid
paths:
  - crates/antiphon-wasm/**
  - edge/packages/antiphon/**
  - crates/antiphon-core/src/**
  - crates/antiphon-core/tests/**
  - crates/antiphon-core/schema/**
  - Cargo.toml
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - edge/.oxlintrc.json
  - development/scripts/edge/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - GLOSSARY.md
  - development/backlog/followups/**
depends_on: [ANT-0001, CTR-0003, MOT-0001]
decisions: [D-24, D-30, D-90]
blocked_by_oq: []
acceptance:
  - "antiphon-wasm exposes the entry points in crates/antiphon-wasm/exports.txt, each taking text (or safe whole numbers) and returning JSON matching the core's or the binding's committed schemas; no core result is taken back as an input"
  - "Given a Message the core accepted, when its stored bytes are read back without the Vocabulary, then the same Message and sender come back, a worst-case Message at every cap included, and any other spelling of it is refused"
  - "Given a triage result, when later steps (notification, Digest, retention) need it, then they read the stored triage record the core wrote, bound to its Message, and never re-run the model or take a Priority from TS"
  - "The Worker's TS types for those values are generated from the schemas, and a drift test fails when they differ"
  - "Given the same inputs, when called through WASM and natively, then the outputs are byte-identical (a shared test vector file)"
security:
  - "Given input over the core's byte limit, when passed to the binding, then it is refused before it crosses into WASM"
  - "Given a panic or out-of-memory inside WASM, when it happens, then the binding returns an internal error value and the isolate never serves a half-built answer"
  - "Given the built Worker, when inspected, then only the functions above are exported from antiphon-wasm"
  - "Given a chat Sender with a standing, or a verified Sender without one, when Triage facts are passed, then they are refused and no Priority is decided"
  - "Given a confirmation claim issued for one Message, when a reply arrives on a retried call carrying another Message, then it is refused"
  - "Given a model output over its cap, when Triage runs, then the Message is Untriaged at Normal and the output is never copied into WASM"
  - "Given a stored triage record for another Message, or one whose Priority or Tags were edited by hand, when read back, then it is refused and nothing is planned or sent"
  - "Given a caller other than a stored Message's sender, when my_message reads it, then it is refused, and the sender's own view never holds a SubjectId"
  - "Given a model output that is invalid or over its cap, when its triage record is stored, then the record holds only why it was Untriaged and none of the output"
tasks:
  - "PR 1a: Stored Message in antiphon-core"
  - "PR 1a-2: Stored triage record in antiphon-core"
  - "PR 1b: antiphon-wasm, the Vocabulary, intake and the send"
  - "PR 1c: antiphon-wasm, after the send (confirm, my_message, retention)"
  - "PR 2: antiphon-wasm, the triage and notification half"
  - "PR 3: @polyphony/antiphon and the gate"
  - "PR 4: the boundary tests"
---

## Intent
Give the Antiphon Worker its rules through one narrow, typed door, so no rule of the switchboard is ever written in TypeScript.

## Notes
- From ANT-0001's build: the Message wire shape is flat (Field ids beside the Message's own keys, money ranges as dotted keys); `check_suggestion` returns a `Triage` value (Suggested, or Untriaged with why), not an option.

## Out of scope
Anything with IO.
