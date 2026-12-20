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
  - crates/counterpoint/src/result.rs
  - crates/counterpoint/src/elicitation.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/elicitation*.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
depends_on: [CTR-0004]
decisions: [D-24, D-92]
blocked_by_oq: []
acceptance:
  - "HUMAN, first: a real Claude Code session completes an MCP 2026-07-28 form-elicitation input-required round trip (form shown, accepted, retried with inputResponses and the requestState) against a throwaway stub MCP server; if it can't, the builder stops and asks the Owner before building on; the result (Claude Code version, what the form showed, accepted or not) is recorded in CTR-0010's PR notes under Surprises"
  - "Counterpoint's ToolResult gains an input-required variant holding form-mode elicitation requests (keyed, as MCP 2026-07-28 inputRequests) and an opaque requestState, in a minor contract version; a manifest or result without it serialises exactly as before"
  - "A form request is checked as flat primitives (strings, numbers, booleans, titled enums), with a message and schema size limit, and no URL-format field or clickable link"
  - "The retried call's inputResponses and requestState are a closed wire type a Motif reads through the binding; unknown response keys are ignored, as the spec asks"
security:
  - "Given a form request that is nested, over the size limit or carries a URL field, when checked, then it is refused with an error that carries none of its text"
  - "Given a requestState over its size limit or not printable ASCII, when checked, then it is refused"
tasks:
  - the variant, the checks and the wire types in Rust; schemas and generated TS; counterpoint-wasm and @polyphony/counterpoint exports
---

## Intent
A Motif can answer a Tool call by asking the person for a form, in one checked shape that Cadence (CAD-0012) passes through and every Motif builds the same way, so no form a Motif makes can smuggle links or nested data to the client.

## Notes
FU-090's Counterpoint half, split from CAD-0012 so it can start before CAD-0007 finishes (it touches no Cadence path). REP-0005 builds its approval on it; Antiphon and Fugue follow (FU-765, FU-771).

## Out of scope
Cadence's routing (CAD-0012). Any Motif's own form or requestState.
