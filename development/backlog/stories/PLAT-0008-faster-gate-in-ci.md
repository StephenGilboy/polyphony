---
id: PLAT-0008
context: Platform
epic: PLAT
title: The gate in CI well under its time limit, exactly as strict
status: done
type: platform
wave: 6
branch: story/PLAT-0008-faster-gate-in-ci
model_tier: top
paths:
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/lib/lanes.sh
  - development/scripts/tests/lanes/**
  - .github/workflows/check.yml
  - Cargo.toml
  - development/backlog/stories/PLAT-0008-faster-gate-in-ci.md
  - development/backlog/plans/PLAT-0008.md
  - development/backlog/pr-notes/PLAT-0008.md
  - development/backlog/followups.md
  - requirements/decisions.md
depends_on: [INFRA-0004, CTR-0003]   # INFRA-0004 (#47) owns check.yml and tests/gate/**, and already moves a11y to its own job (FU-217); CTR-0003 (merged) last changed Cargo.toml
decisions: [D-15, D-16, D-21, D-27, D-35, D-40, D-42, D-47]
blocked_by_oq: []
acceptance:
  - "Given the gate job ran every offline step in a namespace with no network, when its suites reach the offline scenario, then the scenario counts those passes and runs again only the steps the outer gate did not pass there"
  - "Given a laptop, or any run where the outer gate had network, when the offline scenario runs, then it runs every later step again with no network, a11y included, as before"
  - "Given the suites step, when it runs, then every suite file and every gate-test scenario runs exactly once, in parallel lanes, each unit's output printed whole in a fixed order with its time, and the step fails if any unit fails"
  - "Given GATE_LANES=1, when the suites step runs, then the units run one after another"
  - "Given the suites and gate-test scenarios marked to run alone (those that act on the repository itself), when the suites step runs, then they run one at a time after the lanes, and the step fails if the repository's tracked or untracked files changed"
  - "Given cargo test, when it builds, then only the named crypto dependencies are optimised and workspace crates build exactly as before"
  - "Given the CI workflow, then the gate job fetches the gate's tools without browsers and the a11y job also fetches the browsers"
  - "Given the gate job, whose suites run with no network, when the offline scenario runs, then it leaves out a11y, which the a11y job proves offline; anywhere else it runs a11y unless the record has it"
security:
  - "Given a cache entry planted from a pull request or by code that ran on main, when the check workflow runs, then nothing is restored: no step uses a cache action or a setup action's cache, and the workflow checks fail a change that adds one"
  - "Given a caller environment that sets the gate's offline record, when check.sh runs, then the record is rebuilt from scratch and only steps that passed in this process with no network count, for this tree only; GATE_IN_SUITES grants no trust"
  - "Given a workflow change that drops unshare -rn from a job, or a run with network, when the suites run, then the offline record is empty and the full offline proof runs"
  - "Given a suite that fails, hangs past the unit limit (with a grandchild still running) or is killed in one lane, when the suites step runs, then the step fails naming it, its whole process group is killed, and results are counted per unit name"
  - "Given a change that removes a suite file or a gate-test scenario from what the lanes run, when the gate runs, then it fails because the counts disagree"
  - "Given the test profile, when workspace crates build for cargo test, then they keep debug assertions and overflow checks; only the named dependencies change, and no `.cargo/config`, `CARGO_PROFILE_*` in check.sh or inherited `CARGO_PROFILE_*` can change the test profile (RUSTFLAGS: FU-343)"
tasks:
  - the offline record in check.sh and the offline scenario's use of it
  - lanes.sh, the suites step on it, gate.test.sh --list
  - "[profile.test.package.<crate>] opt-level = 2 in Cargo.toml for curve25519-dalek, ed25519-dalek and sha2 only"
  - a browsers network step; check.yml's a11y job fetches it
  - "D-205 [PROPOSED]: no cache is restored into the gate"
---

## Intent
CI's `check` job spends about 43 of its 45 minutes in the offline gate step, and every story adds crates and suites, so pull requests have started to time out. Bring a pull request's CI well under its limit, with room to grow, without making the gate any less strict: the same steps, the same proof that every later step runs with no network, nothing skipped, no lint relaxed and no untrusted cache in the offline step.

## Interface
- `check.sh` exports `GATE_OFFLINE_PASSED` (the steps that passed in this process with only loopback) and `GATE_OFFLINE_ROOT` (the tree they passed in) to the suites; it never trusts inherited ones.
- `GATE_LANES` (default: the CPU count, at most 4) and `GATE_UNIT_TIMEOUT` (seconds, default 1200; units that run alone get three times that); both must be positive integers. `gate.test.sh --list` prints `lane <scenario>` or `alone <scenario>`.
- `SUITES_ALONE` in `check.sh` and `alone_scenarios` in `gate.test.sh` name the units that run alone, each with its reason.
- New network step `browsers` after `tools`.

## Notes
- Measured timings and the reasoning are in `development/backlog/plans/PLAT-0008.md`.
- INFRA-0004 (#47) is the baseline: it already runs a11y in its own job and stops the suites' offline scenario re-running a11y.
- PLAT-0006 and PLAT-0007 also change `check.sh` and `gate.test.sh` (shared step registry); whoever merges second resolves.

## Out of scope
Making the a11y testkit itself faster or sharding the a11y job (FU-340); a verified download cache for tools and browsers (FU-341).
