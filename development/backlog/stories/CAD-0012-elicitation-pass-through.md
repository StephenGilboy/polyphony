---
id: CAD-0012
context: Gateway
epic: CAD
title: Cadence passes MCP elicitation through - the input-required answer and the retried call
type: edge
wave: null   # after CAD-0007
branch: story/CAD-0012-elicitation-pass-through
model_tier: top
paths:
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/domain/elicitation/**
  - edge/workers/cadence/src/shell/elicitation/**
  - edge/workers/cadence/test/elicitation/**
depends_on: [CAD-0007, CTR-0010, CAD-0003]
decisions: [D-24, D-92, D-112, D-113]
blocked_by_oq: []
acceptance:
  - "HUMAN, first: against staging's Echo (or a stub Motif), a real Claude Code session completes a form elicitation round trip through Cadence; if no client the Owner uses can, the builder stops and asks the Owner before building on"
  - "Given a client whose request declares elicitation in _meta io.modelcontextprotocol/clientCapabilities (an empty object meaning form mode), when a Motif answers input-required, then Cadence returns it to the client unchanged except for Cadence's own envelope"
  - "Given a client that does not declare elicitation, when a Motif answers input-required, then Cadence answers the Tool as refused with a plain reason and the Motif's form never reaches the client"
  - "Given the client's retried call with inputResponses and the requestState, when Cadence routes it, then it goes to the same Motif and Tool with fresh claims for the caller, and the requestState and answers pass through unchanged"
security:
  - "Given a retried call carrying a requestState another Motif issued, when routed, then it goes only to the Motif of the Tool named in the call, Cadence gives the requestState no trust of its own, and that Motif's signature check refuses it"
  - "Given a Motif's form schema that CTR-0010's check refuses, when returned, then Cadence refuses it and the client sees a refusal, never the form"
  - "Cadence never logs a form's content, the inputResponses or the requestState"
  - "Given a retried call from a different Subject than the one the Motif asked, when it reaches the Motif, then the fresh claims name the new caller, so the Motif's Subject-bound requestState refuses it"
tasks:
  - Cadence's capability read, pass-through in mcp.ts's tools/call step and retried-call routing, using CTR-0010's checks; the spec research recorded in the plan (REP-0005's plan, PR 413, already summarises MCP 2026-07-28 Multi Round-Trip Requests)
---

## Intent
A Motif can ask the person in front of the client to confirm or fill in a form, through Cadence, without Cadence or the model being able to answer for them. It's how the Owner approves a Lesson's exact text (REP-0005) and how Antiphon's and Fugue's confirmations (FU-765, FU-771) work.

## Notes
Picks up FU-090's Cadence half; CTR-0010 is its Counterpoint half. Each Motif's own side of the round trip (its signed, single-use requestState, nonces, re-checking the accepted content) stays with that Motif's story: REP-0005, FU-765 (Antiphon), FU-771 (Fugue). The plan checks the MCP spec as it stands on the day (D-92 names the 2026-07-28 shape) and records it under Research.

## Out of scope
Any Motif's form or its handling of the answer. URL-mode elicitation.
