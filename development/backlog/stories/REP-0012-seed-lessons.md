---
id: REP-0012
context: Library
epic: REP
title: The Owner's seed Lessons and the seed runbook
type: infra
wave: null   # after REP-0010 and REP-0009
branch: story/REP-0012-seed-lessons
model_tier: top
paths:
  - development/runbooks/repertoire-seed.md
depends_on: [REP-0010, REP-0009, REP-0014]
decisions: [D-347, D-349, D-401]
blocked_by_oq: []
acceptance:
  - "A runbook development/runbooks/repertoire-seed.md says how a seed batch is prepared outside this repo, privacy-checked and imported"
  - "HUMAN: the Owner reviews this project's seed batch's privacy pass and approves Lessons by their exact text"
  - "The seed runbook says how another of the Owner's projects seeds itself: its coordinator, with an Agent Grant, proposes that project's existing lessons, and the Owner approves them the same way"
  - "Given the seed, when imported, then every Lesson passed both nets and a separate privacy pass; none came from this repo"
security:
  - "Given a seed Proposal that fails the shareable net, when imported, then it is refused and listed for rewriting, never loaded"
tasks:
  - the seed runbook; HUMAN steps for the Owner
---

## Intent
The library fills with the Owner's real Lessons from the Owner's lessons logs, each one checked and approved, and with nothing private.

## Notes
Split from REP-0010 on 2026-12-20 (Owner-only first version): production goes live empty first, and the seed waits for agents to hold a Grant (REP-0008) and the story process to propose Lessons (REP-0009). The seed's raw material is the Owner's lessons logs, which live outside this repo. Converting them is done outside this repo too. Lines moved here word for word from REP-0010.

## Out of scope
Ongoing curation (the weekly sitting, D-350).
