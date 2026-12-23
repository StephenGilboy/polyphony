---
id: REP-0019
context: Library
epic: REP
title: The Shelf Tools open on production
type: edge
wave: null   # after REP-0004 and REP-0006
branch: story/REP-0019-shelves-on-production
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - development/live/production/**
  - development/threat-model.md
depends_on: [REP-0004, REP-0006]
decisions: [D-13, D-345, D-346, D-348, D-434]
blocked_by_oq: []
acceptance:
  - "Given a current live report from REP-0006's reader harness that ran the Sketch cases on the real Sketch Tool, when this story merges and production deploys, then the Shelf Tools are served there, and a production live check sees them in the manifest"
  - "Given this story merged, when production deploys, then repertoire.propose is exactly as open or closed as it was before"
security:
  - "Given no current live report, or one with a failure that no decision answers, when this story is reviewed, then it doesn't merge"
  - "Given production with the Shelf Tools open, when a Grant without repertoire:shelf or a Subject that isn't the Owner calls one, then it is refused and nothing is stored"
tasks:
  - the live report, run with the Owner's approval of its spend
  - production's setting for the Shelf Tools, and the live check
---

## Intent
The Owner's agents can keep working notes on production, once it has been measured what a real reader does with a hostile one.

## Notes
- **Not planned yet.** It came from PR 536's review: REP-0013 was to open both `repertoire.propose` and the Shelf Tools, and is withdrawn (D-434). OVT-0015 opens `propose`; nothing opened the Shelves.
- It doesn't wait for the approval page: nobody approves a Sketch. That is why the report matters here, since one project's agents read what another's wrote (B23).
- On `main`, REP-0004 closes only `propose` on production. REP-0006's reviewed plan, on the planning shelf, closes the Shelf Tools there too, each with its own setting, and says what the report must hold (D-432 there, PROPOSED). Plan this story after that plan is on `main`, and add D-432 to `decisions` then.
- REP-0009 doesn't wait for this: it consults Lessons and proposes them, and needs no Shelf.

## Out of scope
Opening `repertoire.propose` (OVT-0015). The Shelf Tools themselves (REP-0004). The harness (REP-0006).
