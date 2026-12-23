---
id: PLAT-0007
context: Platform
epic: PLAT
title: Dependency advisories fail the gate
status: done
type: platform
wave: null   # after ACC-0001
branch: story/PLAT-0007-dependency-advisories
model_tier: mid
paths:
  - development/scripts/advisories/**
  - development/scripts/tests/advisories/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/lib/tools.table
  - development/scripts/lib/tools.sh
  - development/backlog/stories/PLAT-0007-dependency-advisories.md
  - development/backlog/followups.md
  - requirements/decisions.md
depends_on: [ACC-0001]
decisions: [D-40, D-15, D-42, D-16, D-21, D-27, D-185]
blocked_by_oq: []
acceptance:
  - "Given a Cargo.lock that resolves a crate version with a RustSec advisory, when the gate runs, then the advisories step fails and names the advisory"
  - "Given any tracked pnpm or npm lockfile that resolves a package version with a published advisory, when the gate runs, then the advisories step fails and names it"
  - "Given an advisory that does not apply, when it is ignored, then the ignore lives in a reviewed file with the advisory id, the reason and an expiry date, and an expired ignore fails the gate; an expiry more than 90 days after it was added, or an ignore that matches no advisory, fails the gate"
  - "Given the advisory database can't be fetched, when the gate runs offline, then the step uses the advisory data the gate's network steps fetched, no older than 7 days, for the exact lockfile it checks, or fails; it never passes without it"
  - "Given a tracked lockfile kind the gate can't audit (yarn, bun, shrinkwrap, a nested Cargo.lock), when the gate runs, then the advisories step fails and names it"
security:
  - "Given a malicious or vulnerable dependency update, when its pull request runs the gate, then a known advisory against it blocks the merge"
  - "Given a pull request that weakens the advisory check through config (a deny.toml, audit.toml, audit or auditConfig in pnpm-workspace.yaml, a registry override), when the gate runs, then the step ignores or refuses it; only ignores.toml, a code-owned file, can set an advisory aside"
  - "Given a dependency resolved from git, a tarball URL or a registry other than crates.io or npmjs, when the gate runs, then the advisories step fails, because no advisory database would ever match it"
tasks:
  - pin cargo-deny in tools.table; fetch the RustSec database in the tools step (after cargo-deny is fetched)
  - record the npm registry's audit answer for every tracked pnpm and npm lockfile in the tools step, keyed by the lockfile's sha256, and judge it offline
  - compute the tools step's expected tool count from tools.table
  - gate step and gate test line
---

## Intent
A dependency with a known advisory can't reach `main`. Today only a PR note guards the curve25519-dalek advisory (FU-110), and nothing checks the TypeScript side.

## Notes
- Picks up FU-110.
- Depends on ACC-0001 only because both change `tools.table` and `tools.sh`.

## Out of scope
Dependabot itself (PLAT-0005), the quarterly research refresh (OPS-0002).
