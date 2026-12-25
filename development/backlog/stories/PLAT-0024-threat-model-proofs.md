---
id: PLAT-0024
context: Platform
epic: PLAT
title: Each trust boundary names the tests and config that prove its guards
type: security
wave: null   # after PLAT-0023
branch: story/PLAT-0024-threat-model-proofs
model_tier: top
paths:
  - development/threat-proofs.toml
  - development/threat-model.md
  - development/scripts/threat-proofs.py
  - development/scripts/backlog-lint.py
  - development/scripts/affected.py
  - development/scripts/tests/affected/**
  - development/scripts/tests/backlog-lint/**
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/tests/repo-settings/unit/diff.test.mjs
  - edge/workers/cadence/test/security.test.ts
  - crates/repertoire-core/tests/curation.rs
  - development/review/checklist.md
  - development/review/plan-checklist.md
  - development/backlog/followups/FU-*.md
depends_on: [PLAT-0003, PLAT-0022, PLAT-0023]
decisions: [D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given the threat model's boundary table and development/threat-proofs.toml, when the backlog lint runs, then every boundary has at least one entry and every entry names a boundary that exists"
  - "Given a proof, when the lint runs, then it is one of four kinds (a TypeScript or .mjs test's title, a Rust test's name, a live scenario's id, a setting in a wrangler.jsonc or .tf file) and is found exactly once outside comments, or the lint fails naming the boundary, the guard and the file"
  - "Given a wrangler.jsonc setting, when it is a proof, then the entry names the environment and the setting's place in the file, and only that environment's value counts"
  - "Given a guard with no proof, whether untested or not built yet, when it is listed, then it is marked unproven with a follow-up's number, and the lint fails once that follow-up's status no longer starts with open"
  - "Given a PR that changes only threat-proofs.toml, when the gate plans it, then it counts as a document and doesn't force a full run"
  - "The review checklists ask that a change to a boundary's guard updates its proofs in the same PR"
security:
  - "Given a PR that deletes, renames or moves a test named as a proof, when the gate runs, then it fails, whichever files the PR changed"
  - "Given a proof that names a comment, a documentation file or any other kind of file, or a test in a file that skips, focuses or defers any test, when the lint runs, then it is refused"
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
