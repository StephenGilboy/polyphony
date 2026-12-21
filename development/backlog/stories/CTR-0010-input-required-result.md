---
id: CTR-0010
context: Contract
epic: CTR
title: Counterpoint's input-required ToolResult - form elicitation requests and their checks
type: domain
wave: null   # after CTR-0004
branch: story/CTR-0010-input-required-result
model_tier: top
paths:
  - crates/counterpoint/Cargo.toml
  - Cargo.lock
  - crates/counterpoint/src/result.rs
  - crates/counterpoint/src/version.rs
  - crates/counterpoint/src/panels/answer.rs
  - crates/counterpoint/src/panels.rs
  - crates/counterpoint/src/elicitation.rs
  - crates/counterpoint/src/elicitation_answers.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/elicitation*.rs
  - crates/counterpoint/tests/contract.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/tests/panels_answer.rs
  - crates/counterpoint/tests/panels_parity.rs
  - crates/counterpoint/tests/calls_behaviour.rs
  - crates/counterpoint/tests/view_contract.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
depends_on: [CTR-0004]
decisions: [D-24, D-92]
blocked_by_oq: []
acceptance:
  - "HUMAN, first: a real Claude Code session completes an MCP 2026-07-28 form-elicitation input-required round trip (form shown, accepted, retried with inputResponses and the requestState) against a throwaway stub MCP server; if it can't, the builder stops and asks the Owner before building on; the result (Claude Code version, what the form showed, accepted or not) is recorded in CTR-0010's PR notes under Surprises"
  - "Counterpoint's ToolResult gains an input-required variant holding form-mode elicitation requests (keyed, as MCP 2026-07-28 inputRequests) and an opaque requestState, in Contract version 0.2.1 (same compatibility class as 0.2.0); a manifest or result without it serialises exactly as before apart from the version string, and Counterpoint renders a checked one as MCP's InputRequiredResult"
  - "A form request is checked as flat fields only: booleans, integers (within the JavaScript safe range), bounded strings with no format, and titled single-choice options, each with a title; with message and size limits; and no link (`://`, or `www.` or a URL scheme at a token start), control or bidi text anywhere in it"
  - "The retried call's inputResponses and requestState are a closed wire type a Motif reads through the binding; unknown response keys are ignored, as the spec asks, and a decline or cancel without content reads as Declined or Cancelled"
  - "check_answers checks an accepted answer against the form it answers: only the form's fields, each of its type and within its bounds; a missing required field is Missing (re-ask), decline and cancel are their own outcomes, and an optional field left out stays absent"
  - "form_elicitation_declared says whether a request's _meta declares form elicitation ({} or form: yes; url alone, absent or another type: no), for Cadence to apply"
  - "A Panel read that gets an input-required result is refused as InputRequired, a Motif fault that keeps a saved Copy, for every shipped Panel kind"
security:
  - "Given a form request that is nested, over the size limit or carries a URL field, when checked, then it is refused with an error that carries none of its text"
  - "Given a requestState over its size limit or not printable ASCII, when checked, then it is refused"
  - "Given an accepted answer, when checked, then a field the form didn't ask is dropped and never returned, and a choice outside the form's options, a string over its length or with a control or bidi character, an integer out of its bounds, or a value of the wrong type makes the answer Invalid, never Accepted"
  - "Given inputResponses over the size limit, when read, then it is refused before any parse of its entries"
tasks:
  - "PR 1: the input-required variant, the form check and MCP rendering, the Panel refusal, Contract 0.2.1; binding and package exports"
  - "PR 2: the retried call (read_retry), check_answers and form_elicitation_declared; binding and package exports"
---

## Intent
A Motif can answer a Tool call by asking the person for a form, in one checked shape that Cadence (CAD-0012) passes through and every Motif builds the same way, so no form a Motif makes can smuggle links or nested data to the client.

## Notes
FU-090's Counterpoint half, split from CAD-0012 so it can start before CAD-0007 finishes (it touches no Cadence path). REP-0005 builds its approval on it; Antiphon and Fugue follow (FU-765, FU-771).

## Out of scope
Cadence's routing (CAD-0012). Any Motif's own form or requestState.
