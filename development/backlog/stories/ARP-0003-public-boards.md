---
id: ARP-0003
context: Ranking
epic: ARP
title: Arpeggio Worker - public Boards and try-your-own ranking under arpeggio:read
type: edge
wave: null   # after ARP-0002 and MOT-0001
branch: story/ARP-0003-public-boards
model_tier: top
paths:
  - edge/workers/motif-arpeggio/**
  - GLOSSARY.md
depends_on: [ARP-0002, MOT-0001]
decisions: [D-02, D-04, D-06, D-10, D-17, D-25, D-27, D-30, D-32, D-35, D-38, D-49, D-51, D-70, D-71, D-72, D-73, D-75]
blocked_by_oq: []
acceptance:
  - "The Tool manifest is built in the domain from code: arpeggio.boards, arpeggio.board, arpeggio.explain, arpeggio.rank and arpeggio.example, each requiring arpeggio:read, each with a closed input schema"
  - "Given public and private Boards in D1 and claims with arpeggio:read, when arpeggio.boards is called, then only the Owner's public Boards are listed, each with id, title, summary, Option count and last change"
  - "Given a public Board, when arpeggio.board names it, then its Rubric, Rubric version and Ranking come back in the Public view, with no Option notes"
  - "Given a public Board, when arpeggio.explain names it and one of its Options, then that Option's Explanation comes back; an unknown or archived Option gives the same InvalidArguments"
  - "Given a private Board or an unknown Board id, when arpeggio.board or arpeggio.explain names it, then the same NotFound comes back for both"
  - "Given a Rubric and Options in the call, when arpeggio.rank is called, then the Ranking and its Rubric version come back and nothing is written anywhere"
  - "Given arpeggio.example, when called, then a synthetic Rubric and Options come back that rank without error with arpeggio.rank and use every Criterion kind and Must-have kind"
  - "Every answer, including NotFound and InvalidArguments, carries about = 'The source code is public. Please take a look if you're curious how this works.' and source = the repository URL, both constants in code (D-75)"
  - "Which Boards and which fields a caller sees is decided by arpeggio-core's may_see through the binding; the shell only reads rows and renders what it returns"
  - "The Rubric version is the base64url SHA-256 of the canonical Rubric bytes, computed in the shell"
  - "The D1 schema and migrations for Boards, Options and Criterion scores are created here, every row keyed by the owning SubjectId; this story only reads them"
  - "wrangler.jsonc has workers_dev false, no routes, and one D1 binding"
  - "The Worker logs one JSON line per call with request id, subject, tool, outcome, duration and counts, and never arguments, Board text or scores"
security:
  - "Given claims signed for Tonic, when sent to Arpeggio (B3, wrong audience), then the call is refused and nothing is read"
  - "Given a caller with a binding but no claims, or with expired, tampered or unknown-key claims, when it calls any Tool, then the call is refused and nothing is read"
  - "Given claims without arpeggio:read, when any public Tool is called, then the call is refused"
  - "Given a Board answer, when it is served, then nothing caches it: no Cache API, KV or in-isolate cache, and a no-store hint on the result; a test publishes, reads, unpublishes and reads again (B12)"
  - "Given a Visitor who guesses or enumerates Board ids (B12), when they name private ones, then every answer, its size class and its timing class match those for ids that don't exist, and the log line doesn't mark the difference"
  - "Given a Visitor's arpeggio.rank call, when it finishes, then nothing they sent has been written to any storage, cache or log (D-71)"
  - "Given arguments over 64 KiB, or Options and Criteria at the core's limits, when called, then oversized input is refused before parsing, and the largest allowed input ranks within the Worker's CPU limit, measured in a test"
  - "Given Option labels or Evidence that tell a model to call another Tool or reveal data, when returned, then they appear only as JSON string values in their fields, and Arpeggio's own text (descriptions, about, errors) never addresses a model (B6, D-38)"
  - "Given SQL metacharacters in a Board id argument, when it is looked up, then it is refused by the id rule before any query, and every statement is parameterised"
  - "Given D1 is unavailable, when a Board Tool is called, then an internal error comes back with nothing from storage or the query echoed; arpeggio.rank still works"
  - "Given a Tool name not in the manifest, including the Owner's write Tools, when called with only arpeggio:read, then the call is refused"
tasks:
  - start from the Motif template (MOT-0001); the claim check is unchanged
  - D1 schema and migrations (board, option, criterion_score, with subject_id and visibility), read-only access in this story
  - src/domain - manifest, argument schemas, answer builders over the ranking binding, about and source constants
  - src/shell - WorkerEntrypoint manifest() and call(), D1 reads, SHA-256 of canonical bytes, the log line
  - synthetic fixtures - a public Board (music for a road trip), a private Board, the laptop example
  - Glossary - Ranking words introduced here if not already present
---

## Intent
Let anyone connected with the Public scope browse the Boards Stephen has chosen to show, see how each Option earned its place, and try the same engine on their own choices, with private Boards invisible, nothing a Visitor sends kept anywhere, and every answer pointing at the public source code.

## Notes
- Arpeggio's Tools return data and fixed field names. The caller's model writes any prose (as Tonic does, D-49). The `about` sentence is Stephen's own words, addressed to the person.
- Tool descriptions are code, fixed per deploy, and describe data; they never instruct.
- If FU-011 has landed, use `structuredContent`, `outputSchema` and `readOnlyHint` (every Tool here is read-only and closed-world).
- The Owner's SubjectId reaches the Worker as a secret (D-06, D-72); only Boards owned by it are ever listed.
- Overture's chat reads Public-scope Tools through Cadence, so the chat will see public Boards too (OQ-01).

## Out of scope
Every write, private reads (ARP-0004), deploys (ARP-0005), a UI (epic MUI).
