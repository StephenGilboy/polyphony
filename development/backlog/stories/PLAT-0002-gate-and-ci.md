---
id: PLAT-0002
context: Platform
epic: PLAT
title: The gate (check.sh) and CI on hosted runners
type: platform
wave: 1
branch: story/PLAT-0002-gate
model_tier: mid
paths:
  - development/scripts/check.sh
  - development/scripts/lib/**
  - development/scripts/tests/**
  - .github/workflows/**
  - .gitleaks.toml
depends_on: [PLAT-0001]
decisions: [D-15, D-16, D-06, D-21, D-35]
blocked_by_oq: []
acceptance:
  - "check.sh runs fmt check, clippy -D warnings, cargo test, cargo doc, the wasm32 build, the edge typecheck and Vitest, and fails if any step fails"
  - "check.sh --fast skips cargo doc and the wasm32 build only"
  - "check.sh runs offline after the fetch step"
  - "check.sh fails when a committed file contains a string the secret scanner flags"
  - "the CI workflow runs check.sh on pull requests and on main using GitHub-hosted runners only"
  - "no workflow uses pull_request_target or a self-hosted runner label"
  - "workflow actions are pinned to full commit SHAs"
  - "the gate runs ESLint with a no-restricted-imports rule that forbids src/domain from importing src/shell, cloudflare:* or SDK packages"
security:
  - "Given a pull request from a fork, when its workflows run, then they have a read-only token and no repository secrets"
  - "Given a change that adds a third-party action not pinned to a full SHA, when the gate runs, then it fails"
tasks:
  - check.sh with set -euo pipefail, named steps, timing per step, --fast
  - gitleaks (pinned) over the working tree and the PR diff
  - shell test suite for check.sh (bats or plain bash) under development/scripts/tests
  - .github/workflows/check.yml with permissions read-all and SHA-pinned actions
---

## Intent
One command decides whether code may merge, and it runs the same locally and in CI, from the same pinned versions.

## Notes
- D-15: hosted runners only. A test greps the workflows for `self-hosted` and `pull_request_target` and fails if found.
- PLAT-0001 added `development/scripts/tests/workspace/workspace.test.sh` (one scenario per PLAT-0001 acceptance line). The gate runs it; it needs `rustup`, `cargo` and pnpm at the `packageManager` version on the runner, and network for its fetch step. Node 25+ reportedly ships without Corepack, so install pnpm by version rather than `corepack enable`.
- Steps that don't apply yet (no Workers) must be present and succeed on an empty edge workspace, so later stories don't have to edit check.sh.

## Out of scope
Deploy workflows (none until FER epic), backlog lint (PLAT-0003).
