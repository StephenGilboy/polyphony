---
id: PLAT-0023
context: Platform
epic: PLAT
title: A change to release files or runbooks runs the script suites that read them, not every suite
type: platform
wave: 9
branch: story/PLAT-0023-only-the-suites-that-read-the-change
model_tier: top
paths:
  - development/scripts/affected.py
  - development/scripts/check.sh
  - development/scripts/local-gate.sh
  - development/scripts/lib/local_gate.py
  - development/scripts/tests/affected/**
  - development/scripts/tests/local-gate/**
  - development/scripts/tests/gate/**
  - development/scripts/tests/merge/**
  - development/scripts/tests/hygiene/**
  - development/runbooks/local-gate.md
  - requirements/decisions/**
  - AGENTS.md
  - GLOSSARY.md
  - development/backlog/stories/PLAT-0023-only-the-suites-that-read-the-change.md
  - development/backlog/plans/PLAT-0023.md
  - development/backlog/pr-notes/PLAT-0023.md
  - development/backlog/readiness.md
depends_on: [PLAT-0010, PLAT-0016, PLAT-0017, PLAT-0018, PLAT-0019, PLAT-0022]
decisions: [D-270, D-362, D-363, D-403]
blocked_by_oq: []
acceptance:
  - "Given a change to a runbook and nothing else outside the affected-only rules, when the gate is planned, then it runs the suites that read runbooks and no other suite"
  - "Given a change to a release file (deploy, environment, bootstrap, repo-settings, infra or Lockdown scripts and their suites, the live checks, infra, an edited Wrangler config, or one of the four release workflows), when the gate is planned, then it runs every suite that reads release files, infra, shellcheck and the WASM build those suites load, and every crate and edge package that reads the changed file, by a whole path or one built in pieces"
  - "Given a change that also touches a file that still needs everything, when the gate is planned, then it runs everything"
  - "Given a targeted plan split over CI's suites jobs, when they all run, then together they run each planned unit exactly once, and a job whose part holds none of them passes and says so"
  - "Given a branch whose check.sh is older than targeted plans, or that lacks a suite the plan would name, when main's affected.py plans it, then it runs everything"
  - "Given any run, when it ends, then its summary line says affected, targeted or full, so the runs can be counted apart"
security:
  - "Given a change to affected.py, check.sh, the gate's own library, a tool pin, a lockfile, package.json or package-manager config at any depth, check.yml, an added or deleted Wrangler config, or a path the rules don't place, when the gate is planned, then it runs everything"
  - "Given a suite, or a crate or edge package, that starts to read a file of an area that wouldn't select it, when the affected suite runs, then it fails naming the reader and the file"
  - "Given a targeted plan that names a suite that doesn't exist, or none at all, when check.sh reads it, then it refuses the plan before any step runs"
  - "Given a targeted run that passed, when a production deploy looks for a full check, then it doesn't count (D-363 unchanged)"
tasks:
  - check.sh and affected.py read accept a plan with a suites list
  - affected.py plans areas, with the drift test over the real repository
  - summary line mode, runbook and AGENTS.md
---

## Intent
Agents check only what a change affects, but a change to a runbook, a deploy script or a Worker's config still runs every script suite, because the suites are all or nothing. In the week from Dec 15, 230 of 330 logged local runs were full and took 94% of the hours. Stephen asked on Dec 22 to narrow what forces a full run and to measure whether the effect is negative, neutral or positive. A change should run the suites that read what it changed, with the nightly and pre-production full runs still behind it.

## Notes
**Metric:** see "Measuring it" in the plan. The verdict's thresholds are fixed there before the change lands.

## Out of scope
Lockfiles, `package.json` files, the merge tooling (beyond moving two scenarios to their own file) and the gate's own scripts: they still run everything. Making any suite faster (FU-820). When full runs happen (D-363).
