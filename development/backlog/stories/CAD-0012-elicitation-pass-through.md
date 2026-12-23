---
id: CAD-0012
context: Gateway
epic: CAD
title: Cadence passes MCP elicitation through - the input-required answer and the retried call
status: done
type: edge
wave: null   # after CAD-0007
branch: story/CAD-0012-elicitation-pass-through
model_tier: top
paths:
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/shell/call_motif.ts
  - edge/workers/cadence/src/shell/motifs.ts
  - edge/workers/cadence/src/shell/public_chat.ts
  - edge/workers/cadence/src/shell/log.ts
  - edge/workers/cadence/src/domain/result.ts
  - edge/workers/cadence/src/domain/elicitation/**
  - edge/workers/cadence/src/shell/elicitation/**
  - edge/workers/cadence/test/elicitation/**
  - edge/workers/cadence/test/helpers.ts
  - edge/workers/cadence/test/dev/**
  - edge/workers/cadence/test/node/dev.test.ts
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/cadence/test/security.test.ts
  - development/backlog/followups/FU-0838-*.md
  - development/backlog/followups/FU-0090-*.md
  - GLOSSARY.md
depends_on: [CAD-0007, CTR-0010, CAD-0003]
decisions: [D-24, D-92, D-112, D-113]
blocked_by_oq: []
acceptance:
  - "HUMAN, before PR 2 merges: on PR 2's branch, `pnpm run dev -- --form-stub` (Cadence and a dev-only form stub in Echo's place), a real Claude Code session completes a form round trip through Cadence: the form shows, and the retry reaches the stub with the answer and its request state; if it fails, the builder stops and tells the Owner. (The client half passed in CTR-0010 with Claude Code 2.1.345; the staging check is REP-0007's HUMAN step.)"
  - "Given a client whose 2026-07-28 request declares elicitation in _meta io.modelcontextprotocol/clientCapabilities (an empty object meaning form mode), when a Motif answers input-required, then Cadence returns Counterpoint's rendering of it (mcpInputRequired) as the call's result; the Motif's form and request state reach the client exactly as Counterpoint checked them"
  - "Given a client that does not declare elicitation, when a Motif answers input-required, then Cadence answers the Tool as refused with a plain reason and the Motif's form never reaches the client"
  - "Given the client's retried call with inputResponses and the requestState, when Cadence routes it, then it goes to the same Motif and Tool with fresh claims for the caller, and the requestState and the inputResponses, re-serialised from the request Cadence parsed, reach the Motif as call arguments 5 and 6 (FU-838), unchecked and unfiltered by Cadence"
  - "Given any tools/call, the Motif receives as argument 4 a _meta holding only the request's io.modelcontextprotocol/clientCapabilities, or null when there is none; never the client's name, trace or other keys"
  - "Given a 2025-era request (read from its protocol-version claim) or a public chat call, then the Motif receives null for _meta, requestState and inputResponses, and when it answers input-required the Tool is refused with the same plain reason as for a client that does not declare elicitation"
  - "An input-required answer, shown or refused, counts as an answer for the isolate's breaker, never a failure"
security:
  - "Given a retried call carrying a requestState another Motif issued, when routed, then it goes only to the Motif of the Tool named in the call, Cadence gives the requestState no trust of its own, and that Motif's signature check refuses it"
  - "Given a Motif's form schema that CTR-0010's check refuses, when returned, then Cadence refuses it and the client sees a refusal, never the form, and the log says form:<reason>, never the form's text"
  - "Cadence never logs a form's content, the inputResponses or the requestState"
  - "Given a retried call from a different Subject than the one the Motif asked, when it reaches the Motif, then the fresh claims name the new caller, so the Motif's Subject-bound requestState refuses it"
  - "Given a capability check that errors (malformed or oversized _meta), then forms are not allowed for that request"
tasks:
  - "PR 1: answer mapping (mapMotifAnswer to mcpInputRequired), capability and era read, chat refusal, log outcomes"
  - "PR 2: retry arguments from Cadence's own parsed body, dev form stub and HUMAN steps, FU-838 and FU-090 closed, Glossary"
---

## Intent
A Motif can ask the person in front of the client to confirm or fill in a form, through Cadence, without Cadence or the model being able to answer for them. It's how the Owner approves a Lesson's exact text (REP-0005) and how Antiphon's and Fugue's confirmations (FU-765, FU-771) work.

## Notes
Picks up FU-090's Cadence half; CTR-0010 is its Counterpoint half. Each Motif's own side of the round trip (its signed, single-use requestState, nonces, re-checking the accepted content) stays with that Motif's story: REP-0005, FU-765 (Antiphon), FU-771 (Fugue). The plan checks the MCP spec as it stands on the day (D-92 names the 2026-07-28 shape) and records it under Research.

## Out of scope
Any Motif's form or its handling of the answer. URL-mode elicitation.
