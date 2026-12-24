---
id: PLAT-0010
context: Platform
epic: PLAT
title: On a pull request the gate checks only what the change affects; main stays full
status: done
type: platform
wave: 7
branch: story/PLAT-0010-affected-only-pull-request-gate
model_tier: mid
paths:
  - development/scripts/affected.py
  - development/scripts/check.sh
  - development/scripts/tests/affected/**
  - development/scripts/tests/gate/gate.test.sh
  - .github/workflows/check.yml
  - crates/counterpoint-wasm/Cargo.toml
  - crates/fugue-wasm/Cargo.toml
  - requirements/decisions.md
  - development/backlog/stories/PLAT-0010-affected-only-pull-request-gate.md
  - development/backlog/plans/PLAT-0010.md
  - development/backlog/pr-notes/PLAT-0010.md
  - development/backlog/followups.md
  - development/backlog/readiness.md
depends_on: [PLAT-0009, CAD-0002, CTR-0005, FER-0002, FER-0004, INFRA-0006, OPS-0003]
decisions: [D-15, D-21, D-127, D-205, D-270]
blocked_by_oq: []
acceptance:
  - "Given a pull request that changes only a crate's or an edge package's own files, when the gate runs, then the Rust steps run only for the changed crates and every crate that depends on them, and the edge steps only for the changed packages and every package that depends on them"
  - "Given a change to a crate whose WASM an edge package loads, when the gate runs, then that edge package and its dependents are checked too"
  - "Given a crate or edge package whose files name another one's path (a shared fixture or source read by a test), when that other one changes, then the reader is checked too"
  - "Given a pull request that changes only crate or edge package source, when the gate runs, then infra, shellcheck and the suites report not affected and pass, and every always-run step runs"
  - "Given a pull request that changes only docs (the backlog, requirements, Markdown outside code), when the gate runs, then no Rust, edge, infra or suites work runs and the always-run steps do"
  - "Given a change to a lockfile, the toolchain or node pins, a workspace-wide config, a workflow, the gate's scripts, infra, an edge package's package.json or wrangler config, a file the gate's scripts name, or any path the rules don't know, when the gate runs, then everything runs"
  - "Given a push to main, a run with no plan, or a plan that can't be made, then everything runs, as before"
  - "Given a base commit that is all zeros or not in the repository, then everything runs"
  - "Given a new or deleted crate or edge package, then everything runs"
  - "Given an affected-only run, then the job summary lists each changed path with the reason it was given, and the crates, packages and steps that were run or skipped"
security:
  - "Given a pull request that edits the selection rules, when the gate plans, then the rules come from the base commit, and a change to the rules, the gate's scripts or the workflows runs everything"
  - "Given a pull request that changes only one crate's Cargo.toml to turn on Counterpoint's edge feature, when the gate runs, then the FU-111 check runs and fails"
  - "Given a plan that names a crate or package that isn't in the workspace, has an unknown key or mode, or is not valid JSON, when check.sh reads it, then it fails before any step runs"
  - "Given a step skipped as not affected, then it is never added to the offline record, and only steps the gate lists as plannable can be skipped or narrowed"
  - "Given a workflow change that drops the plan, plans from the pull request's own rules, skips a job, or lets the check job pass a job that didn't succeed, when the gate runs, then the workflow scenario refuses it"
tasks:
  - "affected.py: path classes, the cargo metadata and pnpm workspace graph, discovered reads, reverse closure, plan JSON"
  - "check.sh: GATE_AFFECTED_PLAN, read and validated once; each plannable step narrows or reports not affected"
  - "check.yml: the plan from the base commit's rules in every job; suites legs do nothing in an affected-only run"
  - tests for affected.py and the new check.sh behaviour; check_ci_workflow updated
---

## Intent
Stephen's .NET monorepos rebuilt and tested only the projects a change touched and the projects that depend on them: a domain change rebuilt everything downstream, an application-layer change skipped the repository and infrastructure projects. Bring that pattern here so a pull request's `check` costs what the change affects, using the real dependency graph (Cargo's and pnpm's), while `main` keeps checking everything and anything uncertain falls back to a full run.

## Interface
- `development/scripts/affected.py plan --base <sha> [--head <rev>] [--root <dir>] [--mode-only] [--cargo-metadata <file>] [--out <file>] [--summary <file>]`: a plan as JSON, either `{"mode": "full", "reasons": [...]}` or `{"mode": "affected", "paths": [[path, class, reason], ...], "crates": [...], "edge": [...]}` (`crates` and `edge` left out with `--mode-only`; both empty for a docs-only change).
- `development/scripts/affected.py read --plan <file> [--root <dir>]`: validates a plan against the current workspace and prints it for `check.sh` (`mode`, `graph`, `crate <name>`, `edge <dir> <package name>` lines); exit 1 naming the problem.
- `GATE_AFFECTED_PLAN=<file>` for `check.sh`: unset or empty runs everything (a laptop, main). `check.sh --explain` prints each selected step as `<step> <run|narrow|skip> [scope]` and exits.
- New always-run gate step `features` (the FU-111 check, moved out of `edge-wasm`).

## Notes
- D-127's a11y skip on pull requests is the precedent; a11y is nightly-only now (D-129) and is untouched.
- The required `check` job stays the fan-in; no job is ever skipped (LRN-0019), the suites legs pass with "not affected" instead.

## Out of scope
Caching (D-205), splitting the gate job's steps further, and per-suite selection inside the suites.
