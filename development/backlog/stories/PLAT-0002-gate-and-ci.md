---
id: PLAT-0002
context: Platform
epic: PLAT
title: The gate (check.sh) and CI on hosted runners
status: done
type: platform
wave: 1
branch: story/PLAT-0002-gate
model_tier: mid
paths:
  - development/scripts/check.sh
  - development/scripts/lib/**
  - development/scripts/tests/**
  - .github/workflows/**
  - .github/zizmor.yml
  - edge/package.json
  - edge/pnpm-lock.yaml
  - edge/.oxlintrc.json
  - development/backlog/followups.md
  - development/backlog/stories/PLAT-0002-gate-and-ci.md
  - development/backlog/stories/PLAT-0005-open-source-hygiene.md
  - development/backlog/plans/PLAT-0002.md
  - development/backlog/pr-notes/PLAT-0002.md
  - requirements/decisions.md
  - requirements/development.md
depends_on: [PLAT-0001]
decisions: [D-15, D-16, D-06, D-21, D-35, D-40, D-42, D-45]
blocked_by_oq: []
acceptance:
  - "check.sh runs fmt check, clippy -D warnings, cargo test, cargo doc, the wasm32 build, the edge typecheck and Vitest, and fails if any step fails"
  - "check.sh --fast skips cargo doc and the wasm32 build only"
  - "check.sh runs offline after the fetch step, proven with the network removed (a network namespace) and nothing pre-set by the caller"
  - "check.sh fails when a committed file contains a string the secret scanner flags"
  - "the CI workflow runs check.sh on pull requests and on main using GitHub-hosted runners only"
  - "no workflow uses pull_request_target or a self-hosted runner label"
  - "workflow actions are pinned to full commit SHAs"
  - "the gate runs the import-boundary lint (no-restricted-imports) that forbids src/domain from importing src/shell, cloudflare:* or SDK packages"
  - "the gate fails when a workflow checks out without persist-credentials: false, grants more than contents: read, or interpolates github.event into a run step"
  - "check.sh refuses a gitleaks, shellcheck or zizmor download whose sha256 doesn't match the pin"
  - "check.sh fails when Node or pnpm differs from the pinned version"
  - "the gate fails when an edge package has no typecheck or test script"
security:
  - "Given a pull request from a fork, when its workflows run, then they have a read-only token and no repository secrets"
  - "Given a change that adds a third-party action not pinned to a full SHA, when the gate runs, then it fails"
  - "Given a pull request whose title or branch name contains shell syntax, when the workflow runs, then it is never interpolated into a run step"
  - "Given a commit that adds a self-hosted or non-allowlisted runner label, a pull_request_target or workflow_run trigger, or broader permissions, when the gate runs, then it fails"
  - "Given a change that adds a local, reusable or Docker action, job-level permissions, a container or service image, an unlisted trigger or a ${{ in a run step, when the gate runs, then it fails"
  - "Given a secret committed in one commit and removed in a later one on the branch, when the gate runs in CI, then it fails"
  - "Given a change that tries to silence the secret scan (an inline allow comment, its own gitleaks config or ignore file, GITLEAKS_CONFIG) or puts the secret where gitleaks' defaults don't look (node_modules/, a lockfile, an image, a file named gitleaks.toml, inside an archive), when the gate runs, then it still fails"
  - "Given domain code that imports the shell, a platform module or an SDK, and tries to hide it (a lint directive, an ignore file, a force-added ignored path, a symlink, require() or a dynamic import()), when the gate runs, then the boundary lint still fails"
  - "Given a workflow file with an unusual name or extension under .github/workflows/, or a workflow lockfile, when the gate runs, then it is refused, not skipped"
  - "Given domain code that imports the allowed package after planting it in a force-added node_modules/, or a source file with an upper-case extension, when the gate runs, then it fails"
  - "Given a tracked binary file that gitleaks cannot read (an Office document, a jar, a zip or gzip under any name), when the gate runs, then it fails unless its path is on the reviewed binary allowlist"
tasks:
  - check.sh with set -euo pipefail, named steps, timing per step, --fast
  - gitleaks, shellcheck and zizmor binaries pinned by version and sha256, fetched by the gate; gitleaks over tracked files and every branch commit
  - shell test suite for check.sh (plain bash, as PLAT-0001) under development/scripts/tests/gate
  - ".github/workflows/check.yml with contents: read and SHA-pinned actions (GitHub's own two only)"
  - "workflow checks: zizmor (no ignores, strict collection, explicit config) plus a small fail-closed allowlist policy"
  - Oxlint import-boundary rule (D-45)
---

## Intent
One command decides whether code may merge, and it runs the same locally and in CI, from the same pinned versions.

## Notes
- D-15: hosted runners only. A test greps the workflows for `self-hosted` and `pull_request_target` and fails if found.
- PLAT-0001 added `development/scripts/tests/workspace/workspace.test.sh` (one scenario per PLAT-0001 acceptance line). The gate runs it; it needs `rustup`, `cargo` and pnpm at the `packageManager` version on the runner, and network for its fetch step. Node 25+ reportedly ships without Corepack, so install pnpm by version rather than `corepack enable`.
- Steps that don't apply yet (no Workers) must be present and succeed on an empty edge workspace, so later stories don't have to edit check.sh.

## Out of scope
Deploy workflows (none until FER epic), backlog lint (PLAT-0003).
