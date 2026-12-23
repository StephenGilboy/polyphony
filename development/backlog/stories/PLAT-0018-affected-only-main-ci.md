---
id: PLAT-0018
context: Platform
epic: PLAT
title: main's CI checks what each merge affects; a full run nightly and before every production deploy
status: done
type: platform
wave: 9
branch: story/PLAT-0018-affected-only-main-ci
model_tier: top
paths:
  - .github/workflows/check.yml
  - .github/workflows/deploy.yml
  - development/scripts/deploy/require-full-check.sh
  - development/scripts/deploy/lib/full_check.py
  - development/scripts/tests/deploy/full_check_cases.py
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/repo-settings/**
  - development/scripts/tests/deploy/full-check.test.sh
  - development/scripts/tests/gate/**
  - development/scripts/tests/workflow-policy/**
  - development/scripts/tests/deploy/unit/workflow-policy.test.mjs
  - development/scripts/tests/bootstrap/unit/bootstrap.test.mjs
  - development/scripts/lib/workflow-policy.mjs
  - development/runbooks/deploy.md
  - development/backlog/stories/PLAT-0018-affected-only-main-ci.md
  - development/backlog/plans/PLAT-0018.md
  - development/backlog/pr-notes/PLAT-0018.md
  - development/backlog/readiness.md
depends_on: [PLAT-0010, PLAT-0011, PLAT-0012, PLAT-0016, PLAT-0017, INFRA-0004]
decisions: [D-21, D-171, D-270, D-363]
blocked_by_oq: []
acceptance:
  - "Given a push to main, when check.yml runs, then it plans the run with the previous main commit's affected.py against that commit, as a pull request is planned, and skips what the merge can't affect"
  - "Given a push to main that changes the gate's scripts, a lockfile, infra or a workflow, when check.yml runs, then it runs everything"
  - "Given the nightly schedule or a manual run, when check.yml runs on main, then it runs everything"
  - "Given a push to main, when its deploy run reaches production, then no full run starts until the Owner approves; once approved, production can't start until a full check.yml run on exactly that commit has passed: the full-check job uses one that already passed, or starts one and waits for it"
  - "Given a full check that fails or doesn't finish in time, when the full-check job is waiting on it, then it fails and production can't start"
security:
  - "Given a push to main that changes affected.py, when check.yml plans its run, then it uses the previous main commit's copy, so a merge can't narrow its own check"
  - "Given a full check run on a different commit than the one being deployed, when the full-check job looks for one, then it doesn't count"
  - "Given a check run that passed on an affected-only plan, when the full-check job looks for a full run, then it doesn't count"
  - "Given a pull_request run, another workflow's run, a fork's run or another branch's run at the deployed commit, when the full-run check looks, then none counts"
  - "Given the deploy workflow, then only its full-check job, in the secret-free production-gate environment, holds actions: write, and the production environment is used only by a job that needs full-check"
tasks:
  - check.yml plans pushes to main from the previous main commit; schedule and workflow_dispatch run full
  - "a full-check job (no environment, actions: write) running require-full-check.sh; production needs it"
  - a decision narrowing D-270's "main runs everything" to "every production deploy has a full run"
---

## Intent
Every merge to main runs every script suite today (D-270), about 33 to 39 runner-minutes and 7 to 10 minutes of wall clock per merge, even when the merge only touched a crate. Stephen asked on Dec 15 for main to check only what each merge affects, keeping a full run nightly and a full run before production.

## Notes
**Metric:** main `check` minutes per push (wall clock and runner-minutes), split by plan mode; escapes caught only by the nightly or pre-production full run. Baseline: Dec 14 to 15 main pushes, 7 to 10 min wall, 33 to 39 runner-minutes, every one full.

## Out of scope
Changing affected.py's rules. Changing what a pull request runs.
