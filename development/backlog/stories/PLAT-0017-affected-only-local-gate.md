---
id: PLAT-0017
context: Platform
epic: PLAT
title: Agents run the affected-only gate locally; the full run stays in CI on main
status: done
type: platform
wave: 9
branch: story/PLAT-0017-affected-only-local-gate
model_tier: mid
paths:
  - development/scripts/local-gate.sh
  - development/scripts/lib/local_gate.py
  - development/scripts/tests/local-gate/**
  - development/runbooks/local-gate.md
  - development/implementer-brief.md
  - AGENTS.md
  - development/orchestrator.md
  - development/backlog/stories/PLAT-0017-affected-only-local-gate.md
  - development/backlog/plans/PLAT-0017.md
  - development/backlog/pr-notes/PLAT-0017.md
  - development/backlog/readiness.md
depends_on: [PLAT-0010, PLAT-0011, PLAT-0012, PLAT-0016]
decisions: [D-21, D-270, D-362]
blocked_by_oq: []
acceptance:
  - "Given a branch, when an agent runs the local gate, then it plans the run with main's copy of affected.py against the merge base with main, exactly as pull request CI does, and checks only what the change affects"
  - "Given a change that affected.py sends to a full run (the gate's scripts, a lockfile, infra, a workflow), when the local gate runs, then it runs everything"
  - "Given --full, when the local gate runs, then it runs everything, whatever the change"
  - "Given a plan that can't be made (no main, a shallow clone, affected.py fails), when the local gate runs, then it runs everything and says why"
  - "Given any run, then its summary line says whether it was affected-only or full"
security:
  - "Given a branch that changes affected.py, when the local gate plans its run, then it uses main's copy, so a change can't narrow its own check"
  - "Given an affected-only local run that passed, then main's full run is still required before a deploy (D-270 unchanged)"
tasks:
  - local-gate.sh plans with main's affected.py by default; --full
  - AGENTS.md step 5 and a decision recording the new rule
---

## Intent
Since Dec 9 agents run the full gate locally before pushing, which ended "CI as a test runner" but costs about 40 minutes per PR, and a chain of eight PRs pays that eight times. Pull request CI already checks only what a change affects (PLAT-0010) and `main` runs everything before any deploy, so the local run can do the same as pull request CI: check what the change touches, and leave the full run to `main`.

## Notes
**Metric:** local gate minutes per PR (finished runs only), and the escape rate: red `main` runs caused by a change whose local run was green, where a re-run is also red. Flakes are counted apart. Baseline: about 31 to 40 minutes reported per full run (measured from PLAT-0016's log before this lands); 0 escapes and 2 flakes in 65 `main` runs Dec 13 to 15.

**Guard:** if escapes reach 2 in 14 days, go back to full local runs for the paths that escaped, and file a follow-up on affected.py's graph.

## Out of scope
Changing affected.py's rules or CI's plan. Changing what `main` runs.
