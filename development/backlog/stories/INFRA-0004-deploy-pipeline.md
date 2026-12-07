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
  - development/scripts/bootstrap/**
  - development/live/hook/**
  - development/runbooks/deploy.md
  - development/scripts/repo-settings/**
depends_on: [INFRA-0002, INFRA-0003, ACC-0001]   # ACC-0001 first: both edit check.yml; FU-217 then moves a11y to its own job
decisions: [D-46, D-47, D-15, D-20, D-33, D-37, D-06, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given a merge to main, when the deploy workflow runs, then it applies staging's infrastructure, deploys Workers to staging, runs the live-check hook, posts the production plan summary, and stops at the production approval"
  - "Given the live-check hook, then it ships with a minimal probe (each staging host answers through Access with the CI token and refuses without it); OPS-0003 fills it later"
  - "Given Stephen approves the production environment, when the job resumes, then it applies the saved plan he saw, deploys the same commit, and runs production's unauthenticated smoke checks"
  - "Given a commit that failed staging's live checks, or one older than the newest commit that passed staging, then the production job refuses it; production runs in one concurrency group"
  - "Given a Worker whose live version is already tagged with this commit SHA, then the deploy skips it; a run with nothing changed changes nothing and says so"
  - "Generated secrets (claim keys, peppers, staging's TOTP secret and backup codes) are created on first deploy and written to Worker secrets, staging's TOTP secret also to the staging environment for the live checks; a later run leaves them alone"
  - "The local bootstrap command creates the per-environment API tokens and the state key, generates production's TOTP secret and backup codes and shows them once to Stephen; approving production and running bootstrap are the only human steps"
  - "GitHub repo settings live in a committed file; changes are applied by the bootstrap command or a job behind the production approval, and a weekly job with a read-only GitHub token fails if they drift"
security:
  - "Given a pull request (including from a fork), when any workflow runs, then no deploy job runs and no environment secret is available"
  - "Given a branch other than main, when it tries to use the production environment, then GitHub refuses it"
  - "Given the staging job, then it holds only staging's environment secrets; production's are in the production environment, behind approval (the shared-account limit is D-47's accepted risk)"
  - "Given any job not behind the production approval, then it cannot change repo settings, secrets or the production protection rule; drift checks use read-only tokens outside the gated environment"
  - "Given a deploy log, then no secret, token or generated key appears in it"
  - "Given the workflow policy, then a deploy workflow is allowed only with on: push to main (and workflow_dispatch restricted to main), environment-scoped secrets, and every wrangler deploy carrying --env; the gate's other rules are unchanged"
tasks:
  - deploy workflow with staging and production jobs (GitHub Environments, required reviewer on production)
  - workflow policy and zizmor config updated for the deploy workflow; fixtures for each refusal
  - idempotent secret generation; version tagging by commit SHA; repo-settings file, apply path and weekly drift check
  - live-check hook with its minimal probe
  - local bootstrap command; bootstrap and deploy runbooks
---

## Intent
Nobody deploys by hand: every merge goes to staging and is checked there, and production gets exactly what passed, after one recorded approval.

## Notes
- Replaces PLAT-0005's HUMAN repo-settings line with the repo-settings script (the settings themselves are unchanged).
- Research (D-42): GitHub Environments protection rules and secret scoping on public repos, Cloudflare API token scoping, wrangler's non-interactive deploy and secret commands.

## Credentials (names fixed here; values never in the repo)
GitHub *Environment* secrets. Cloudflare API tokens have an expiry and the minimum permissions; "account" means the Polyphony Cloudflare account, "zone" means `stephengilboy.com`.

| Secret | Environment | What it is | Minimum scope | Made by |
|---|---|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | staging, production | account id (D-06 keeps it out of the repo) | n/a | Stephen copies it |
| `CLOUDFLARE_API_TOKEN` | staging | API token `polyphony-deploy-staging` | Account: Workers Scripts Edit, D1 Edit, Workers KV Storage Edit, Workers R2 Storage Edit, Access: Apps and Policies Edit, Access: Service Tokens Edit, Turnstile Sites Edit, Account Settings Read. Zone: Workers Routes Edit, DNS Edit, Email Routing Rules Edit, Zone Read, Zone Settings Read | bootstrap |
| `CLOUDFLARE_API_TOKEN` | production | API token `polyphony-deploy-production` | as staging, without the Access permissions (production has no Access app) | bootstrap |
| `TF_STATE_R2_ACCESS_KEY_ID`, `TF_STATE_R2_SECRET_ACCESS_KEY` | staging, production | R2 S3 credentials | Object Read & Write on `polyphony-tfstate-<root>` only | bootstrap |
| `TF_STATE_PASSPHRASE` | staging, production | OpenTofu state encryption key, one per root | n/a | bootstrap (generated) |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | staging | Access service token `polyphony-ci-staging` | Service Auth on the staging Access app only | OpenTofu (INFRA-0005) |
| `STAGING_TOTP_SECRET` | staging | staging Owner TOTP secret for live checks | n/a | first deploy (generated) |
| `CLOUDFLARE_API_TOKEN_READONLY` | `drift` (no secrets beyond this, no reviewer) | API token `polyphony-drift-readonly` | the Read form of every permission above | bootstrap |
| `GH_SETTINGS_READ_TOKEN` | `drift` | fine-grained GitHub token, this repo only | Administration: Read, Environments: Read | Stephen |

The `shared` root runs in the production job, behind its approval. The bootstrap command needs one short-lived token on Stephen's machine only, from the "Create Additional Tokens" template (User: API Tokens Edit); it is never stored in GitHub. Staging shares the account (D-47's accepted risk, Stephen 2026-12-06), so both deploy tokens are account-wide.

## Out of scope
The live check suite itself (OPS-0003); infrastructure modules (INFRA-0002).
