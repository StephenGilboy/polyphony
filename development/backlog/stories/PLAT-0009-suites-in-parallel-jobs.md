---
id: PLAT-0009
context: Platform
epic: PLAT
title: The gate's suites split over parallel CI jobs, exactly as strict
status: done
type: platform
wave: 7
branch: story/PLAT-0009-suites-in-parallel-jobs
model_tier: mid
paths:
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - .github/workflows/check.yml
  - development/backlog/stories/PLAT-0009-suites-in-parallel-jobs.md
  - development/backlog/plans/PLAT-0009.md
  - development/backlog/pr-notes/PLAT-0009.md
  - development/backlog/followups.md
  - development/backlog/readiness.md
depends_on: [PLAT-0008]
decisions: [D-15, D-21, D-35, D-205]
blocked_by_oq: []
acceptance:
  - "Given GATE_SUITES_PART=alone, when the suites step runs, then only the units that run alone run, and the step passes or fails on their results alone"
  - "Given GATE_SUITES_PART=k/n, when the suites step runs, then only the lane units whose place in the lane list is k-1 modulo n run, and no alone unit"
  - "Given the parts alone, 1/n, ..., n/n, then together they run every suite file and every gate-test scenario exactly once"
  - "Given GATE_SUITES_PART unset, when the suites step runs, then every unit runs, as before (a laptop)"
  - "Given a part that holds no unit, when the suites step runs, then it fails rather than pass on nothing"
  - "Given the CI workflow, then the gate job runs every offline step but a11y with GATE_SUITES_PART=alone, the suites jobs are a matrix of parts 1 to n that each fetch without browsers and run only edge-wasm (whose output the gate-test copies take) and the suites with GATE_SUITES_PART set to their leg over the leg count, failing fast off, and the check job passes only when the gate, every suites leg and a11y passed"
security:
  - "Given a GATE_SUITES_PART that is not empty, alone or k/n with 1 <= k <= n, when the suites step runs, then it fails before any unit runs"
  - "Given a workflow change that skips a suites leg, fixes a leg's part, drops the gate job's alone part, adds matrix legs from elsewhere, sets GATE_SUITES_PART in another step or lets the check job ignore the suites jobs, when the gate runs, then the workflow scenario refuses it"
  - "Given the suites jobs, then they restore no cache (D-205) and run their suites in a namespace with no network, as the gate job does"
tasks:
  - GATE_SUITES_PART in check.sh's suites step, and the expected units taken from the same part
  - a suites matrix job in check.yml (fail-fast off, edge-wasm then suites offline); the gate job runs the alone part; the check job needs all three
  - check_ci_workflow and gate-test scenarios for the parts
---

## Intent
The required `check` takes 14 to 19 minutes, and Stephen wants that cut hard. Most of it is the suites step (9 to 13 minutes on one 4-CPU runner), which runs after every other gate step. Spread the suites' units over parallel jobs so the check finishes in well under half the time, with exactly the same units, the same offline proof and no cache.

## Interface
- `GATE_SUITES_PART`: unset or empty (every unit), `alone`, or `<k>/<n>`; anything else fails the suites step.
- `check.yml`: new `suites` job, `strategy.fail-fast: false`, `strategy.matrix.part: [1, ..., n]`, `GATE_SUITES_PART: ${{ matrix.part }}/${{ strategy.job-total }}`.

## Notes
- The units that run alone stay in the gate job: the offline scenario counts the gate job's own offline record, and workspace.test.sh builds in a target/ the gate job has already warmed.
- The a11y job already runs in parallel (FU-217, D-127) and is not on the critical path.

## Out of scope
Making individual gate-test scenarios cheaper (each copies the repo and builds cold), splitting the gate job's own steps, and caching (D-205, FU-341).
