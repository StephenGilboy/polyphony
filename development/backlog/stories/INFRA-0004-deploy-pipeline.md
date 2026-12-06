---
id: INFRA-0004
context: Platform
epic: INFRA
title: Deploy pipeline - main to staging, live checks, approved promotion to production
type: infra
wave: 4
branch: story/INFRA-0004-deploy
model_tier: top
paths:
  - .github/workflows/**
  - .github/zizmor.yml
  - development/scripts/deploy/**
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/deploy/**
  - development/scripts/tests/gate/**
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/scripts/repo-settings/**
depends_on: [INFRA-0002, INFRA-0003]
decisions: [D-46, D-47, D-15, D-20, D-06, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given a merge to main, when the deploy workflow runs, then it applies staging's infrastructure, deploys every changed Worker to staging, runs the live checks, and stops at the production approval"
  - "Given Stephen approves the production environment, when the job resumes, then the same commit is applied and deployed to production and the production smoke checks run"
  - "Given a commit that failed staging's live checks, then it cannot be promoted"
  - "Given a deploy run with nothing changed, then it changes nothing and says so"
  - "Generated secrets (claim keys, peppers, staging's TOTP secret and backup codes) are created on first deploy and written only to Worker secrets; a later run leaves them alone"
  - "The remaining human steps (creating the per-environment API tokens and the CI service token, approving production, enrolling production's TOTP secret) are each one documented command in the bootstrap runbook"
  - "GitHub repo settings are applied from a committed file by an idempotent script, and a scheduled check fails if they drift"
security:
  - "Given a pull request (including from a fork), when any workflow runs, then no deploy job runs and no environment secret is available"
  - "Given a branch other than main, when it tries to use the production environment, then GitHub refuses it"
  - "Given the staging job, then it can read only staging's secrets; production's exist only in the production environment"
  - "Given a deploy log, then no secret, token or generated key appears in it"
  - "Given the workflow policy, then a deploy workflow is allowed only with on: push to main (and workflow_dispatch restricted to main), environment-scoped secrets, and the gate's other rules unchanged"
tasks:
  - deploy workflow with staging and production jobs (GitHub Environments, required reviewer on production)
  - workflow policy and zizmor config updated for the deploy workflow; fixtures for each refusal
  - idempotent secret generation; repo-settings script and its drift check
  - bootstrap and deploy runbooks
---

## Intent
Nobody deploys by hand: every merge goes to staging and is checked there, and production gets exactly what passed, after one recorded approval.

## Notes
- Replaces PLAT-0005's HUMAN repo-settings line with the repo-settings script (the settings themselves are unchanged).
- Research (D-42): GitHub Environments protection rules and secret scoping on public repos, Cloudflare API token scoping, wrangler's non-interactive deploy and secret commands.

## Out of scope
The live check suite itself (OPS-0003); infrastructure modules (INFRA-0002).
