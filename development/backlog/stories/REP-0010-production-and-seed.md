---
id: REP-0010
context: Library
epic: REP
title: Repertoire on production, and the Owner's seed Lessons
type: infra
wave: null   # after REP-0007 and REP-0009
branch: story/REP-0010-production-and-seed
model_tier: top
paths:
  - infra/**
  - development/runbooks/repertoire-seed.md
depends_on: [REP-0007, REP-0009]
decisions: [D-104, D-347, D-349]
blocked_by_oq: []
acceptance:
  - "Repertoire is promoted to production with the Owner's approval, with the Owner's config and an empty library"
  - "A runbook development/runbooks/repertoire-seed.md says how a seed batch is prepared outside this repo, privacy-checked and imported"
  - "HUMAN: the Owner reviews this project's seed batch's privacy pass and approves Lessons by their exact text"
  - "The seed runbook says how another of the Owner's projects seeds itself: its coordinator, with an Agent Grant, proposes that project's existing lessons, and the Owner approves them the same way"
  - "Given the seed, when imported, then every Lesson passed both nets and a separate privacy pass; none came from this repo"
security:
  - "Given a seed Proposal that fails the shareable net, when imported, then it is refused and listed for rewriting, never loaded"
tasks:
  - production promotion; the seed runbook; HUMAN steps for the Owner
---

## Intent
The library goes live with the Owner's real Lessons in it, each one checked and approved, and with nothing private.

## Notes
The seed's raw material is the Owner's lessons logs, which live outside this repo. Converting them is done outside this repo too.

## Out of scope
Ongoing curation (the weekly sitting, D-350).
