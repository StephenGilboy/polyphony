---
id: INFRA-0004
context: Platform
epic: INFRA
title: Deploy pipeline - main to staging, live checks, approved promotion to production
status: done
type: infra
wave: 4
branch: claude/project-thread-z21whi-infra-0004
model_tier: top
paths:
  - .github/workflows/**
  - .github/zizmor.yml
  - .gitignore
  - development/scripts/deploy/**
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/deploy/**
  - development/scripts/tests/gate/**
  - development/scripts/tests/hygiene/**
  - development/scripts/tests/repo-settings/**
  - development/scripts/tests/bootstrap/**
  - development/runbooks/bootstrap.md
  - development/scripts/bootstrap/**
  - development/live/hook/**
  - development/runbooks/deploy.md
  - development/scripts/repo-settings/**
  - requirements/decisions.md
  - development/backlog/followups.md
depends_on: [INFRA-0002, INFRA-0003, INFRA-0005, ACC-0001, PLAT-0004]   # ACC-0001 first: both touch the gate; FU-217 moves a11y to its own job. INFRA-0005: access-token.sh and its outputs. PLAT-0004 (merged): the hygiene suite and .gitignore
decisions: [D-46, D-47, D-15, D-20, D-33, D-37, D-06, D-35, D-42, D-126, D-150, D-170, D-171, D-172]
blocked_by_oq: []
acceptance:
  - "Given a merge to main, when the deploy workflow runs, then it applies staging's infrastructure and deploys Workers to staging; a `staging-live` job runs the live-check hook; a `production-plan` job with read-only credentials posts the production plan summary and its digest; the run stops at the production approval"
  - "Given the live-check hook, then it ships with a minimal probe (each staging host answers through Access with the CI token and refuses without it); OPS-0003 fills it later"
  - "Given Stephen approves the production environment, when the job resumes, then it re-plans, and applies only when the plan's digest equals the one he saw (otherwise it refuses and asks for a re-run), deploys the same commit, and runs production's unauthenticated smoke checks"
  - "Given a commit without a passing `staging-live` run, or one older than the newest commit that passed `staging-live`, then the production job refuses it; production runs in one concurrency group"
  - "Given a Worker whose live version is already tagged with this commit SHA, then the deploy skips it; a run with nothing changed changes nothing and says so"
  - "Given an empty `edge/workers/`, then the deploy applies infrastructure, deploys nothing, and says so"
  - "Generated secrets (claim keys, two peppers (D-142), staging's TOTP secret and backup codes) are created on first deploy and written to Worker secrets; a later run leaves them alone. Staging's TOTP secret and backup codes are derived from staging's state passphrase, so the live checks derive the same TOTP secret and no copy is stored (D-170)"
  - "The local bootstrap command creates the per-environment API tokens and the state key, generates production's TOTP secret and backup codes and shows them once to Stephen; creating the agents' GitHub account and its token, running bootstrap, and approving production are the only human steps"
  - "GitHub repo settings live in a committed file; changes are applied only by the bootstrap command, and a weekly job with a read-only GitHub token fails if they drift"
security:
  - "Given a pull request (including from a fork), when any workflow runs, then no deploy job runs and no environment secret is available"
  - "Given a branch other than main, when it tries to use the production environment, then GitHub refuses it"
  - "Given the deploy jobs, then `staging` holds only staging's deploy secrets; `staging-live` holds only staging's read-only state credential and passphrase; `production-plan` holds only read-only production and shared credentials (D-171, accepted by Stephen); production's write credentials are only in `production`, behind approval (the shared-account limit is D-47's accepted risk)"
  - "Given any job not behind the production approval, then it cannot change repo settings, secrets or the production protection rule; drift checks use read-only tokens outside the gated environment"
  - "Given a deploy log, then no secret, token or generated key appears in it"
  - "Given the workflow policy, then a deploy workflow is allowed only with on: push to main (and workflow_dispatch restricted to main), environment-scoped secrets, and every wrangler deploy carrying --env; the gate's other rules are unchanged"
  - "Given the production environment, then only Stephen can approve it: administrators can't bypass it, prevent self-review is on, agents act under their own GitHub identity with write but never reviewer or admin rights, and the drift check fails if those settings change (D-172)"
  - "Given the `production-plan`, `staging-live` and `drift` environments, then they hold only read-only Cloudflare and state credentials, and only `main` may use them"
tasks:
  - deploy workflow with staging, staging-live, production-plan and production jobs (GitHub Environments, required reviewer on production)
  - workflow policy and zizmor config updated for the deploy and drift workflows; fixtures for each refusal; hygiene tripwire for the deployment-approval API (FU-030)
  - idempotent secret generation; version tagging by commit SHA; plan digest; promotion rule
  - repo-settings file, local apply path and weekly drift check
  - live-check hook with its minimal probe
  - local bootstrap command with the agent identity checks; bootstrap and deploy runbooks
  - a11y in its own CI job (FU-217)
---

## Intent
Nobody deploys by hand: every merge goes to staging and is checked there, and production gets exactly what passed, after one recorded approval.

## Notes
- Replaces PLAT-0005's HUMAN repo-settings line with the repo-settings script (the settings themselves are unchanged).
- Research (D-42): GitHub Environments protection rules and secret scoping on public repos, Cloudflare API token scoping, wrangler's non-interactive deploy and secret commands.

## Credentials (names fixed here; values never in the repo)
The approved plan's "Risks and questions" section lists every credential, per GitHub Environment, with its scope and who makes it (it replaces the table first written here: FU-130, FU-150, D-140, D-150, D-170). In short:
- `staging`: the staging deploy token, account and zone ids, the R2 endpoint, staging's read-write state credential and passphrase, the Access e-mail lists.
- `staging-live`: staging's read-only state credential and passphrase, and the endpoint. Nothing else (D-150, D-170).
- `production-plan`: a read-only production token, production's and shared's read-only state credentials and passphrases (D-171).
- `production`: the production deploy token, and production's and shared's read-write state credentials and passphrases.
- `drift`: a read-only token, each root's read-only state credential and passphrase, and `GH_SETTINGS_READ_TOKEN`.
- Not in GitHub at all: the Access service-token pair (read from staging state, D-150) and staging's TOTP secret and backup codes (derived, D-170).

The bootstrap command needs one short-lived token on Stephen's machine only, from the "Create Additional Tokens" template (User: API Tokens Edit); it is never stored in GitHub. Staging shares the account (D-47's accepted risk, Stephen 2026-12-06), so both deploy tokens are account-wide.

## Out of scope
The live check suite itself (OPS-0003); infrastructure modules (INFRA-0002).
