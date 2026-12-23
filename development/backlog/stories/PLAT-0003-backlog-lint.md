---
id: PLAT-0003
context: Platform
epic: PLAT
title: Backlog lint, generated wave table
status: done
type: platform
wave: 2
branch: story/PLAT-0003-backlog-lint
model_tier: mid
paths:
  - development/scripts/backlog-lint.py
  - development/scripts/tests/backlog-lint/**
  - development/backlog/readiness.md
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/backlog/stories/PLAT-0003-backlog-lint.md
  - development/backlog/stories/OPS-0002-security-research-refresh.md
  - development/backlog/stories/PLAT-0001-workspace-and-toolchain.md
  - development/backlog/stories/PLAT-0002-gate-and-ci.md
  - development/backlog/stories/CTR-0003-counterpoint-wasm-and-ts.md
  - development/backlog/stories/TON-0002-tonic-worker.md
  - development/backlog/stories/TON-0003-publish-command.md
  - development/backlog/followups.md
  - development/backlog/plans/PLAT-0003.md
  - development/backlog/pr-notes/PLAT-0003.md
depends_on: [PLAT-0002]
decisions: [D-21, D-31, D-35, D-41]
blocked_by_oq: []
acceptance:
  - "lint fails when a story lacks any required frontmatter field"
  - "lint fails when depends_on names a story that is neither written nor planned in its epic, or forms a cycle"
  - "lint fails when a story lists a decision id not present in requirements/decisions.md"
  - "lint fails when a story lists an open question not in requirements/open-questions.md"
  - "lint fails when two placed stories that could be in flight together (neither depends on the other, directly or through other stories) have overlapping paths globs, unless the only shared path is on the lint's named shared-paths list"
  - "lint fails when a story whose context is Contract, Gateway, Access or Motif has no security list"
  - "lint fails when a story has no context, or a context not named in D-31, Platform or Motif (D-35)"
  - "lint fails when a story has no Intent section or it is empty"
  - "lint fails when a plan file names a story that does not exist, or lacks any template heading"
  - "lint fails when frontmatter uses YAML outside the supported subset or reads differently as YAML than as written"
  - "lint --write regenerates readiness.md and check.sh fails if the committed file differs"
  - "the generated table shows, per story, its wave and what must merge first, readiness.md says that is what binds, and the current backlog passes the lint"
security:
  - "Given a story or plan the lint can't read (no frontmatter, a duplicate key, a misnamed file, a non-Markdown file, folder or symlink in stories/ or plans/), when the gate runs, then it fails naming the file and never skips it"
  - "Given frontmatter with YAML tags, anchors or block scalars, when the lint reads it, then it is refused and nothing in it is evaluated"
  - "Given a paths glob the overlap check can't reason about, when the gate runs, then it fails instead of treating it as no overlap"
  - "Given a hand edit inside the generated table or its markers removed, when the gate runs, then it fails"
tasks:
  - "backlog-lint.py, Python stdlib only, with a strict frontmatter reader; exit codes 0 ok, 1 findings, 2 usage"
  - "fixture backlogs for each failure under tests"
  - "add the lint and the readiness drift check as a step in check.sh, and its name to the gate test's step list"
  - "quote the task lines in OPS-0002, PLAT-0001, PLAT-0002, TON-0002 and TON-0003 that YAML reads differently; CTR-0003 depends on INFRA-0003"
---

## Intent
The plan is checked by the gate like code, so a bad story is caught before an agent starts it.

## Notes
Python is tooling only, never product code. This story may edit `check.sh` only to add its step, and `gate.test.sh` only for one line of its step list.
