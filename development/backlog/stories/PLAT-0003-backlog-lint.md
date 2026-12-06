---
id: PLAT-0003
context: Platform
epic: PLAT
title: Backlog lint, generated wave table
type: platform
wave: 2
branch: story/PLAT-0003-backlog-lint
model_tier: mid
paths:
  - development/scripts/backlog-lint.py
  - development/scripts/tests/backlog-lint/**
  - development/backlog/readiness.md
  - development/scripts/check.sh
depends_on: [PLAT-0002]
decisions: [D-21, D-31, D-35, D-41]
blocked_by_oq: []
acceptance:
  - "lint fails when a story lacks any required frontmatter field"
  - "lint fails when depends_on names a story that does not exist or forms a cycle"
  - "lint fails when a story lists a decision id not present in requirements/decisions.md"
  - "lint fails when two stories in the same wave have overlapping paths globs"
  - "lint fails when a story whose context is Contract, Gateway, Access or Motif has no security list"
  - "lint fails when a story has no context, or a context not named in D-31 or Platform"
  - "lint fails when a story has no Intent section or it is empty"
  - "lint fails when a plan file names a story that does not exist, or lacks any template heading"
  - "lint --write regenerates readiness.md and check.sh fails if the committed file differs"
tasks:
  - backlog-lint.py (stdlib + PyYAML pinned), exit codes 0 ok, 1 findings, 2 usage
  - fixture backlogs for each failure under tests
  - add the lint and the readiness drift check as a step in check.sh
---

## Intent
The plan is checked by the gate like code, so a bad story is caught before an agent starts it.

## Notes
Python is tooling only, never product code. This story may edit `check.sh` only to add its step.
