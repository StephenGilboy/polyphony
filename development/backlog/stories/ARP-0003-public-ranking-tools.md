---
id: ARP-0003
context: Ranking
epic: ARP
title: Arpeggio Worker - stateless public Tools under arpeggio:rank
type: edge
wave: null   # after ARP-0002 and MOT-0001
branch: story/ARP-0003-public-tools
model_tier: top
paths:
  - edge/workers/motif-arpeggio/**
  - GLOSSARY.md
depends_on: [ARP-0002, MOT-0001]
decisions: [D-02, D-04, D-06, D-10, D-17, D-25, D-27, D-30, D-32, D-35, D-38, D-49, D-70, D-71, D-73]
blocked_by_oq: []
acceptance:
  - "The Tool manifest is built in the domain from code: arpeggio.rank, arpeggio.explain, arpeggio.check_rubric and arpeggio.example, each requiring arpeggio:rank, each with a closed input schema"
  - "Given valid claims with arpeggio:rank, when arpeggio.rank is called with a Rubric and Options, then the Ranking comes back as one text content block of JSON with the Rubric version"
  - "Given valid claims, when arpeggio.explain names an Option, then its Explanation comes back; when it names no Option in the list, then InvalidArguments"
  - "Given valid claims, when arpeggio.check_rubric is called, then the canonical Rubric and its version come back, or every problem with its path"
  - "Given valid claims, when arpeggio.example is called, then a synthetic Rubric and Options come back that rank without error and use every Criterion kind and Must-have kind"
  - "The Rubric version is the base64url SHA-256 of the canonical Rubric bytes, computed in the shell"
  - "wrangler.jsonc has workers_dev false, no routes and no storage bindings"
  - "The Worker logs one JSON line per call with request id, subject, tool, outcome, duration and the Option and Criterion counts, and never the arguments"
security:
  - "Given a caller with a binding but no claims, or claims for another Motif, expired, tampered or with an unknown key id, when it calls any Tool, then the call is refused and nothing is ranked"
  - "Given claims without arpeggio:rank, when any public Tool is called, then the call is refused"
  - "Given a valid call, when it finishes, then nothing the Visitor sent has been written to any storage, cache or log (D-71)"
  - "Given arguments over 64 KiB, or Options and Criteria at the core's limits, when called, then oversized input is refused before parsing and the largest allowed input ranks within the Worker's CPU limit, measured in a test"
  - "Given Option labels or Evidence that tell a model to call another Tool or reveal data, when ranked, then they come back only as JSON string values in their fields, and Arpeggio's own text never addresses a model (B6, D-38)"
  - "Given a Visitor who repeats the same call many times, when it runs, then each call is independent: no state, no cache keyed by their input, and per-Grant limits are Cadence's (OQ-05)"
  - "Given a Tool name not in the manifest, including private Tool names, when called with only arpeggio:rank, then NotFound or refusal, never the Owner's data"
tasks:
  - start from the Motif template (MOT-0001); EchoMotif's claim check unchanged
  - src/domain - manifest, argument schemas, answer builders over the ranking binding
  - src/shell - WorkerEntrypoint manifest() and call(), SHA-256 of canonical bytes, the log line
  - example fixture (laptops) shared with ARP-0001's tests
  - Glossary - Ranking context words introduced here if ARP-0001 didn't
---

## Intent
Let anyone connected to Polyphony with the Public scope rank their own options against their own Rubric and see why, with nothing they send kept anywhere, so the ranking engine is useful and inspectable without Arpeggio holding any Visitor data.

## Notes
- Arpeggio's Tools return the caller's own data and fixed field names. The caller's model writes any prose (as Tonic does, D-49).
- Tool descriptions are code, fixed per deploy, and describe data; they never instruct.
- If FU-011 has landed, use `structuredContent`, `outputSchema` and `readOnlyHint` (every public Tool is read-only and closed-world).
- Overture's chat reads Public-scope Tools through Cadence, so the chat will see these too (OQ-01); nothing here depends on it.

## Out of scope
Saved Shortlists and Private scopes (ARP-0004), deploys (ARP-0005), a UI (epic MUI).
