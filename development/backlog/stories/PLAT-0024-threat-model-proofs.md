---
id: PLAT-0024
context: Platform
epic: PLAT
title: Each trust boundary names the tests and config that prove its guards
type: security
wave: null   # after PLAT-0022
branch: story/PLAT-0024-threat-model-proofs
model_tier: top
paths:
  - development/threat-proofs.toml
  - development/threat-model.md
  - development/scripts/threat-proofs.py
  - development/scripts/backlog-lint.py
  - development/scripts/tests/backlog-lint/**
  - development/review/checklist.md
  - development/review/plan-checklist.md
  - development/backlog/followups/FU-*.md
depends_on: [PLAT-0003, PLAT-0022]
decisions: [D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given the threat model's boundary table and development/threat-proofs.toml, when the backlog lint runs, then every boundary has at least one entry and every entry names a boundary that exists"
  - "Given a proof, when the lint runs, then its file exists and holds the named text exactly once, or the lint fails naming the boundary, the guard and the file"
  - "Given a guard that is built but has no proof, when it is listed, then it is marked unproven with an open follow-up's number, and the lint fails once that follow-up is closed"
  - "Given a guard for something not built yet, when it is listed, then it is marked planned with its story, and the lint fails once that story has PR notes"
  - "The review checklists ask that a change to a boundary's guard updates its proofs in the same PR"
security:
  - "Given a PR that deletes, renames or moves a test named as a proof, when the gate runs, then it fails, whichever files the PR changed"
  - "Given a proof that names a comment, a skipped test or a documentation file, when the lint runs, then it is refused"
  - "Given a proof path that leaves the repo or follows a link, when the lint runs, then it is refused and not read"
tasks:
  - the reader and its rules, in the backlog step that always runs
  - proofs for the boundaries strangers reach, then the rest
---

## Intent
A line in the threat model is a claim. It has been wrong once: B20 named rate limits that the infrastructure never had (FU-727, LRN-0048). Tie each guard to the test or config that proves it, and let the gate notice when that proof goes away.

## Notes
Closes FU-843. The proofs live in their own file because the threat model's rows are long single lines that many stories edit at once.

## Out of scope
Judging whether a test is a good proof; that stays with the reviewer. New tests for unproven guards; each gets a follow-up.
