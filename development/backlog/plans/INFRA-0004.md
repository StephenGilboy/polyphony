---
story: INFRA-0004
plan_round: 2
---

# Plan for INFRA-0004: Deploy pipeline - main to staging, live checks, approved promotion to production

## Intent
Nobody deploys by hand. Every merge to `main` goes to staging, gets checked live, and stops. Production gets exactly the commit and the changes Stephen saw, after one recorded approval that only Stephen can give. Everything a machine can create (state credentials, API tokens, generated keys, repo settings) is created by idempotent automation. Stephen has three jobs: create the agents' GitHub account once, run the local bootstrap once, and click approve.

## Round 2 changes (summary)
| Round 1 item | Response |
| --- | --- |
| 1. Q3 and the abuse case | Rewritten. The tripwire only reads committed files and does not cover agent sessions. Closed by the Q-A ruling: agents get their own GitHub identity, never a reviewer, and prevent self-review is on (D-172, closes FU-029). The fallback is written as an accepted risk. |
| 2. Separate live-check job | New `staging-live` job and environment holding only staging's read-only state credential and passphrase. `mayPromote` reads that environment's deployment statuses. |
| 3. Security line 3 | Added to the story-changes table, split per job. |
| 4. `drift` host variables | `drift` and `production-plan` get the `POLYPHONY_*` host variables. The config map never sets `TF_VAR_host`/`TF_VAR_production_host` (PLAT-0006's `infra-plan.sh` refuses them). |
| 5. `check.yml` overlap | Orchestrator ruling: INFRA-0004 owns `check.yml`, and PLAT-0006 adds INFRA-0004 to its `depends_on`. |
| 6. D-150 precondition | D-150 is written by this PR as PROPOSED (text under Decision impacts). The build starts only after the `backlog(INFRA-0004)` commit carries it. |
| Q-A, Q-B | Planned on the rulings: (a) agent identity, with (c) as the fallback; the pre-approval plan is accepted, with the state contents listed. |
| Suggestions | All three taken in spirit. Staging's TOTP secret and backup codes are **derived** from staging's passphrase (no stored copy, no custom vault, no new provider). Access reads are dropped from the read-only production token. The digest ignores refresh-only drift and is tested for it. |

## State of the world
- **`main` at d8a9cb9** (fetched 2026-12-07; unchanged since round 1). PR #22 (shared paths) is merged, so `followups.md` and `readiness.md` are shared paths. PR #50 (serde_json 1.0.157) is assumed merged.
- **This story builds on:**
  - INFRA-0002 (#20): `infra/roots/{staging,production,shared}`, `infra-plan.sh <root> [--drift] [--out <plan>]` and `infra-apply.sh <root> <plan> [--allow-destroy]`.
    - Each run needs `TF_VAR_state_passphrase`, `TF_VAR_account_id`, `TF_VAR_zone_id` (not shared), `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_ENDPOINT_URL_S3` and `CLOUDFLARE_API_TOKEN`.
    - `plan --out` writes `<plan>.tofu-exit` beside the plan, and apply reads it.
    - `lib/state-bootstrap.mjs` has idempotent bucket, R2-token and passphrase steps, waiting for this story's bootstrap to supply the API and S3 clients.
  - INFRA-0003 (#18): the guard `node -- development/scripts/environments/wrangler.mjs <worker> ...`. It allows `deploy`, `versions upload|deploy` and `secret put|bulk|delete|list`, and it needs the full D-104 config in `POLYPHONY_*` variables. `edge/workers/` doesn't exist yet, and `wrangler` isn't installed (FU-102/103). **The first deploy has no Worker to deploy.**
  - ACC-0001 (#33): the `a11y` gate step. `check.yml` is one job of about 26 minutes (FU-217).
  - PLAT-0002/0005: `workflow-policy.mjs` and `hygiene-check.mjs` (already models a deploy shape). PLAT-0005's HUMAN settings checklist becomes this story's settings file (FU-028).
- **In flight, planned against as expected:**
  - **INFRA-0005** (#37, in code review; added to `depends_on`): `access-token.sh ci --github-env` reads CI's Access pair from staging state with only the read-only state credential and passphrase; root outputs `access_aud`, `access_team_domain`, `access_tokens`; `TF_VAR_access_owner_emails`/`TF_VAR_access_alert_emails`; FU-150/151.
  - **PR #44** (D-140..D-144, awaiting Stephen): D-140 feeds the Owner's and CI's client ids to staging Workers; D-142 has two peppers.
  - **PLAT-0006** (plan): `infra-plan.sh` reads the host from `POLYPHONY_<ENV>_HOST` and refuses a preset `TF_VAR_host`/`TF_VAR_production_host`. FU-291 asks this story's settings file to declare the repository variable `POLYPHONY_UPSTREAM_OWNER_NAMES` (name only). PLAT-0006 builds after this story because of `check.yml`.
  - CTR-0003, PLAT-0007, OPS-0006 share `gate.test.sh` (shared path; expect a trivial merge). OPS-0006's runbook check may impose a format on my runbooks.
- **Decisions:** D-46, D-47 (pipeline mechanics PROPOSED), D-15, D-20, D-06, D-104, D-126 (`schedule` for main-only workflows), D-44 (the route table the probe reads).
- **Follow-ups taken:** FU-028, FU-029 (via Q-A), FU-030 (plus the deploy-approval API), FU-105, FU-108, FU-109, FU-130 (a-e), FU-131, FU-132 (on the first approved run), FU-150, FU-151, FU-158 (via D-150), FU-217, FU-291.
  - **Left open:** FU-007..009 (the secrets step is in `check.sh`, not my paths), FU-121, FU-101.
- **Drift between the story and now:**
  1. *Staging's TOTP secret and `CF_ACCESS_CLIENT_*` as staging GitHub secrets* would need an unapproved job to write GitHub secrets, which breaks security line 4. Response: neither is a GitHub secret. CI's Access pair is read from staging state (D-150). Staging's TOTP secret and backup codes are derived from staging's passphrase (D-170). The `staging-live` job holds only the read-only state credential and passphrase.
  2. *"Applies the saved plan he saw."* The production plan must exist before approval. Response: a `production-plan` job with read-only credentials plans with `-lock=false` and posts a summary plus a keyed digest. After approval, `production` re-plans and applies only if the digest matches (D-171).
  3. *Repo settings "applied by the bootstrap command or a job behind the production approval".* Response: bootstrap only. No GitHub admin-write token is stored in GitHub.
  4. *Skip a Worker whose live version carries the SHA.* A secret change creates a new, untagged version. Response: secrets go in with the code version (`versions upload` with a secrets file, then `versions deploy`, both tagged). An untagged live version is redeployed, which is still idempotent.
  5. *No Workers exist.* The deploy is tested against fakes. A real run with an empty `edge/workers/` deploys nothing and says so.
  6. *Paths* and the *credentials table* are out of date (FU-130, FU-150, D-140, D-142). Both are fixed below.
  7. *Branch:* `claude/project-thread-z21whi-infra-0004`, since this session pushes only `claude/` branches.
  8. *Approval.* Stephen's login is shared with agent sessions today, so "one recorded approval" by Stephen isn't guaranteed (FU-029). Response: the Q-A ruling, below.

## Research
Security story (D-42). All sources were read on 2026-12-07 and treated as data. No code was copied.

| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments | stored copy 2026-11-26 | 2026-12-07 | Environment secrets are locked until a required reviewer approves. The branch policy matches `GITHUB_REF`. Admins bypass by default, so the settings file sets `can_admins_bypass: false`. **Prevent self-review** stops the person who started the run from approving it; with agents on their own identity it can be on. |
| https://developers.cloudflare.com/workers/versions-and-deployments/ | modified 2026-11-28 | 2026-12-07 | A secret change creates a new version (Drift 4). Versions carry a tag and a message. |
| INFRA-0005's plan and branch (service tokens, Access, provider 5.30.0; `access-token.sh`) | 2026-12-07 | 2026-12-07 | `access-token.sh ci --github-env` needs only the read-only state credential and passphrase, so `staging-live` needs no API token. Probe responses: 401/403 strict, 302 otherwise. |
| Advisories for the versions pinned | n/a | at build | No new dependency: Node built-ins, the gate's `tofu`, and `gh` on Stephen's machine only. `actions/checkout` and `actions/setup-node` re-checked at their pinned SHAs. |

At build (2026-12-07), re-read: GitHub's environments page (stored copy 2026-11-26): "users who initiate a deployment cannot approve the deployment job" under prevent self-review; it does not say who initiates a re-run or a `workflow_dispatch`, so that stays on FU-132's first-run checklist (`deploy.md`). The remaining reads below were not done in this build and are carried by the first bootstrap run, which fails naming any wrong name (Cloudflare's permission group names, GitHub's settings endpoints). Planned: GitHub REST docs for environments (`prevent_self_review`, `can_admins_bypass`, reviewers), collaborators and invitations, rulesets, Actions permissions and pending-deployment review; who counts as the initiator of a re-run and of a `workflow_dispatch` under prevent self-review; fine-grained token permissions (to confirm "Deployments" is not needed to push, merge or run workflows); Cloudflare's token permission groups and token-creation API; `wrangler versions`/`secret bulk` help; RFC 5869 (HKDF) and RFC 6238 (TOTP).

## Approach
D-30 split: decisions are pure `.mjs` with unit tests, and shell does IO. Build order:

1. **Workflow policy** (`workflow-policy.mjs`, pure, a fixture per refusal). The gate's other rules stay unchanged. New rules:
   - `environment:` is allowed only in `deploy.yml` and `drift.yml`, and only with the names `staging`, `staging-live`, `production-plan`, `production` (deploy) and `drift` (drift).
   - `deploy.yml` must be `on: push: branches: [main]`, optionally `workflow_dispatch`. Every job carries `if: github.ref == 'refs/heads/main'`. `drift.yml` is `schedule` (D-126) and `workflow_dispatch` with the same `if`.
   - `secrets.*` only in a job with an `environment:`; `secrets: inherit` refused.
   - A `run:` in a deploy or drift job may only call `development/scripts/deploy/*`, `development/live/hook/run.sh` and `development/scripts/repo-settings/drift.sh`. No `wrangler` anywhere in a workflow.
   - `concurrency` is required on `production` with `cancel-in-progress: false`.
   - `permissions`: read and none only, as today (`deployments: read` for `production`).
2. **Hygiene check** (FU-030): join continuation lines; add the deployment-approval endpoints (`pending_deployments`, `deployment_protection_rule`) and environment/collaborator writes to the tripwire. This is a tripwire over committed files only. It is not the control against agent sessions; the agent identity is (step 8).
3. **Deploy library** (`development/scripts/deploy/lib/*.mjs`, pure):
   - `config.mjs`: the per-job map from the story's secret names to the `AWS_*`/`TF_VAR_*` names the infra scripts read, with `SHARED_` names for the shared root (FU-130(d)). It never sets `TF_VAR_host`/`TF_VAR_production_host`. It refuses a missing value and names the variable, never the value. It re-uses `readDeployConfig` (D-104, FU-108).
   - `promotion.mjs`: `mayPromote({sha, liveChecked: [shas], ancestry})` refuses unless this commit has a `success` deployment status in environment **`staging-live`** and no newer commit on `main` has one. The data comes from the deployments API and `git merge-base --is-ancestor`.
   - `planDigest.mjs`: canonical JSON of `resource_changes` whose actions aren't `no-op`/`read`, plus `output_changes`, excluding `resource_drift` and `prior_state`. Then HMAC-SHA256 keyed by an HKDF of the production passphrase. The summary holds addresses and actions only, never values.
   - `workers.mjs`: per Worker under `edge/workers/`, read the live version's tag; skip on a match; report "nothing changed" when every Worker is skipped and every plan is empty.
   - `generated.mjs`, secret kinds:
     - `random32`: the Subject pepper and the backup-code pepper (D-142).
     - `ed25519`: the claim key (D-37/D-04): private key to Cadence, public set to Motifs as a secret-typed binding.
     - `derived-totp` and `derived-backup-codes`, **staging only** (D-170): HKDF-SHA256 over staging's state passphrase, with a fixed label and a version (`polyphony/staging/totp/v1`). The deploy derives both and the live-check job derives the TOTP secret only (it never needs the backup codes), so nothing is stored or copied.
     - What exists is read from `secret list` (names only). A present name is never put again.
     - The manifest `development/scripts/deploy/secrets.json` is empty today. Worker stories add rows (FU-270).
4. **Deploy scripts** (`development/scripts/deploy/*.sh`, `set -euo pipefail`, every value `::add-mask::`ed before use):
   - `staging.sh`: config check; `infra-plan.sh staging --out` and `infra-apply.sh`; the FU-105 resource-name check; generated secrets; Workers through the guard only, with INFRA-0005's outputs as deploy-fed secrets (D-140).
   - `staging-live.sh`: `access-token.sh ci --github-env` (D-150); derive the staging TOTP secret (never the backup codes); run the hook. It holds no API token and no write credential.
   - `production-plan.sh`: shared and production plans with `-lock=false`, the summary into `$GITHUB_STEP_SUMMARY`, and the digest as a job output.
   - `production.sh`: `mayPromote`; re-plan and compare digests; apply shared then production; deploy the same SHA; smoke checks.
5. **Live-check hook** (`development/live/hook/run.sh <env>`, the minimal probe OPS-0003 replaces):
   - **Staging:** for each D-44 path on the staging host, a request without a token is refused by Access (401/403, or a 302 to the team domain). With CI's pair, it is not an Access refusal.
   - **Production:** unauthenticated smoke. Each Worker answers its routes, and no `workers.dev` host answers. With no Workers it does nothing and says so.
6. **Workflows:**
   - `deploy.yml`, jobs `staging` → `staging-live` → `production-plan` → `production`, each in its own environment of the same name.
     - `production`: reviewer Stephen only, `main` only, `can_admins_bypass: false`, `prevent_self_review: true`, `concurrency: deploy-production`.
     - Setup steps as in `check.yml`; `tofu` comes from `tools.sh`.
   - `drift.yml` (weekly, environment `drift`): `infra-plan.sh <root> --drift` per root (FU-131), the FU-105 name check, and `repo-settings/drift.sh` with `GH_SETTINGS_READ_TOKEN`.
   - `check.yml`: a11y moves to its own job (FU-217). The nested gate scenario stops re-running a11y. INFRA-0004 owns this file; PLAT-0006 adds its two `env:` lines afterwards.
7. **Repo settings** (`development/scripts/repo-settings/`):
   - `settings.json` holds PLAT-0005's table, the five environments (reviewers, branch policies, `can_admins_bypass: false`, `prevent_self_review` on `production`), the expected secret and variable **names** per environment, the repository variable name `POLYPHONY_UPSTREAM_OWNER_NAMES` (FU-291), and no repository-level or Dependabot secrets.
   - It also holds collaborators by role: Stephen admin, the agent account `write` (never `maintain`/`admin`), and nobody else. Its login is a repository variable, not committed (D-06).
   - The allowed-actions list must equal `ALLOWED_USES` (a gate test).
   - `diff.mjs` is pure. `apply.sh` is local only, through `gh`. `drift.sh` is read-only and fails on any difference, including an extra collaborator, a changed role, or the agent account listed as a reviewer.
8. **Bootstrap** (`development/scripts/bootstrap/bootstrap.sh`, local only, refuses when `CI` is set or stdout isn't a TTY):
   1. Takes Stephen's one short-lived "Create Additional Tokens" token, plus his account id and zone id.
   2. Runs `state-bootstrap.mjs` with real API and S3 clients.
   3. Mints the deploy and read-only API tokens with expiries.
   4. **Agent identity (Q-A (a), FU-029).** Stephen's one manual step, written in the runbook: create the agent GitHub account and, signed in as it, one fine-grained token for this repo only. The token has Contents, Pull requests, Workflows, Issues and Actions write (Actions write starts the runbook's `workflow_dispatch`; it also lets the agent cancel runs and disable or enable workflows, which D-172 says). It has no Administration, Environments, Secrets or Deployments permission, which also covers Q-A (b). Bootstrap then:
      - invites the account with `push`;
      - accepts the invitation with the agent token;
      - checks the account's role is `write` and that it isn't a reviewer on any environment;
      - checks the agent token can't read environment secrets' names;
      - prints the one place Stephen installs the token for agent sessions (outside the repo).
   5. Writes every Environment secret and variable through `gh secret set --env` and `gh variable set --env`.
   6. Applies the settings file, which turns on prevent self-review only after the agent identity checks pass.
   7. Generates production's TOTP secret and backup codes and shows them once.
   8. Hands Stephen staging's read-only state credential and passphrase (FU-151).
   9. Idempotent: an existing secret is kept unless `--rotate <name>` is given. Rotating staging's passphrase also deletes the staging TOTP and backup-code Worker secrets, so the next deploy puts the newly derived values.
9. **Runbooks** `development/runbooks/bootstrap.md` and `deploy.md`:
   - creating the agent account;
   - first run, approving, a refused promotion, a stale plan;
   - a run Stephen started himself, which prevent self-review stops him approving: the agent account starts a `workflow_dispatch` on `main`;
   - the FU-132 checklist;
   - expiring tokens.

Alternatives considered:
- Saved plan as an artifact: needs `download-artifact`, and leaves an encrypted plan in a public artifact.
- Repo settings applied from CI: needs a stored admin-write token.
- GitHub secrets written by the staging job: breaks security line 4.
- A second approval click instead of the pre-approval plan: Stephen declined (Q-B).
- Staging TOTP in OpenTofu state (`random` provider): a new provider, lock-file and `tools.table` entries, and edits to `infra/**`, which INFRA-0005 and PLAT-0006 own.
- A custom encrypted vault object (round 1): more crypto code, and still a stored copy.

## Contexts and paths
- Platform context only. Glossary: none.
- Paths in the story, plus these additions:
  - `development/scripts/tests/hygiene/**` (`hygiene-check.mjs` and its suite; FU-028, FU-030);
  - `.gitignore` (FU-109);
  - `development/scripts/tests/repo-settings/**` and `development/scripts/tests/bootstrap/**`;
  - `requirements/decisions.md` (D-150, D-170..172, so this PR waits for Stephen);
  - `development/backlog/followups.md` (a shared path; closing FU-029/030/105/108/109/130/131/150/151/158/217/291, and filing FU-270/271).
- **Not touched:** `development/scripts/infra/**` and `infra/**` (called, not changed), `development/scripts/environments/**`, `check.sh`, `review-and-merge.sh`.

## Changes to the story
| Item | Before | After | Reason |
| --- | --- | --- | --- |
| depends_on | [INFRA-0002, INFRA-0003, ACC-0001] | add INFRA-0005 | `access-token.sh`, its outputs, FU-150/151 |
| acceptance 1 | "...runs the live-check hook, posts the production plan summary, and stops at the production approval" | "...a `staging-live` job runs the live-check hook; a `production-plan` job with read-only credentials posts the production plan summary and its digest; the run stops at the production approval" | Drift 1, 2 |
| acceptance 3 | "applies the saved plan he saw" | "re-plans, and applies only when the plan's digest equals the one he saw; otherwise refuses and asks for a re-run" | Drift 2 |
| acceptance 4 | "a commit that failed staging's live checks" | "a commit without a passing `staging-live` run" | Item 2 |
| acceptance 6 | "staging's TOTP secret also to the staging environment for the live checks" | "staging's TOTP secret and backup codes are derived from staging's state passphrase, so the live checks derive the same values and no copy is stored (D-170)"; peppers become two (D-142) | Drift 1, PR #44 |
| acceptance 7 | "...approving production and running bootstrap are the only human steps" | "...creating the agents' GitHub account and its token, running bootstrap, and approving production are the only human steps" | Q-A |
| acceptance 8 | "applied by the bootstrap command or a job behind the production approval" | "applied only by the bootstrap command" | Drift 3 |
| new acceptance | none | "Given an empty `edge/workers/`, then the deploy applies infrastructure, deploys nothing, and says so" | Drift 5 |
| security 3 | "Given the staging job, then it holds only staging's environment secrets; production's are in the production environment, behind approval (...)" | "Given the deploy jobs, then `staging` holds only staging's deploy secrets; `staging-live` holds only staging's read-only state credential and passphrase; `production-plan` holds only read-only production and shared credentials (D-171, accepted by Stephen); production's write credentials are only in `production`, behind approval (the shared-account limit is D-47's accepted risk)" | Item 3, Q-B |
| new security | none | "Given the production environment, then only Stephen can approve it: administrators can't bypass it, prevent self-review is on, agents act under their own GitHub identity with write but never reviewer or admin rights, and the drift check fails if that changes" | Q-A, D-172 |
| new security | none | "Given the `production-plan`, `staging-live` and `drift` environments, then they hold only read-only Cloudflare and state credentials, and only `main` may use them" | Drift 2, FU-130(c) |
| Credentials table | as written | replaced by the list under Risks (FU-130, FU-150, D-140, D-150, D-170) | Drift 6 |
| paths | see story | add the items under Contexts and paths | Drift 6 |

## Decision impacts
All are new PROPOSED entries in this PR's `backlog(INFRA-0004)` commit. `requirements/` changes, so **Stephen must merge this PR**.
- **D-150** (orchestrator ruling; closes FU-158): "CI's Access service-token pair for staging is read from encrypted staging state, with staging's read-only state credential and passphrase, in the `staging-live` job only. It is never stored as a GitHub secret." It amends D-47's "the Access service token, each a GitHub Environment secret".
  - **Build precondition:** the build starts only once D-150 is in the branch. If Stephen rejects it, the fallback is D-47 as written: `bootstrap.sh --sync-access` copies the pair into `staging-live`'s secrets after each rotation, a manual step.
- **D-170:** "Staging's TOTP secret and backup codes are derived by HKDF from staging's state passphrase under a fixed, versioned label. The deploy writes them to Worker secrets, and the live checks derive them again. No copy is stored. Production's are random, made by the bootstrap and shown once." It amends D-47's "staging's TOTP secret is also kept as a staging environment secret". *Why:* no unapproved job writes GitHub secrets, and there is no second store to protect. *Cost:* anyone holding staging's passphrase can derive staging's TOTP secret, but they can already read staging state, which holds the Access secrets. So the `staging-live` job, whose credentials are read-only toward Cloudflare and state, can still sign in to staging as the Owner with the derived TOTP: it is read-only toward Cloudflare, not toward staging's data. It derives only the TOTP secret, never the backup codes.
- **D-171:** "The production plan is computed before approval in a main-only `production-plan` environment holding only read-only credentials. Production applies a fresh plan only when its digest matches the one shown." It refines D-47's "applies the saved plan" and extends FU-130(c)'s accepted risk (Q-B, accepted). *What that state holds,* so the risk is concrete:
  - **production, today:** the zone id (sensitive output) and the zone-facts reads (zone settings, ruleset kinds). The `storage` map is empty.
  - **production, as stories land:** D1/KV/R2/queue names and ids (FU-139); DNS and Email Routing records; Turnstile widgets, **including each widget's secret key** (OVT-0007); and TON-0003's **per-environment KV write token**.
  - **shared:** the three state buckets' names and settings. No secrets.
  - **Never in state:** Cloudflare API tokens, R2 credentials, state passphrases, Worker secrets (peppers, claim keys, TOTP).
  - So a malicious change merged to `main` could read the Turnstile secrets and the KV write token without an approval. It still couldn't deploy, change production, or sign content (the publish key isn't in state, TON-0003). Each new secret-bearing resource in production state must be added to this list by its story (FU-271).
- **D-172:** "Repo settings are applied only from Stephen's machine. The production environment has Stephen as its only reviewer, disallows admin bypass, and has prevent self-review on. Agents act under their own GitHub identity, with write but never maintain, admin or reviewer rights, and a token without Deployments, Environments, Secrets or Administration permissions. The agent token has Actions write so it can start a `workflow_dispatch`; that also lets it cancel runs and disable or enable workflows, so every `production-plan` run and the bootstrap check that `drift.yml` is enabled. The weekly drift check fails if the settings change: the reviewers, admin bypass, prevent self-review, branch policies, collaborators and their roles. The agent token's permissions, and whether agent sessions really use the agent identity, are not visible to it; the bootstrap checks the token's scope when it runs." It closes FU-029's identity half.
  - **Fallback (c)**, written into D-172 if Stephen won't create the account: "Accepted risk: agent sessions act under Stephen's GitHub login and could approve a production deployment through the API. Only agent instructions and the committed-file tripwire stand against it, and neither stops a session's direct API call."
- None contradicts a DECIDED entry: D-47's DECIDED part (no manual steps where possible; one recorded approval) is kept, and the agent account is a step automation cannot do.

## Attacker scenarios
Families from `development/review/abuse-cases.md`: CI/supply chain (B8), and credentials and state (B9).
- **Fork PR or PR workflow reaches secrets:** no environment in any PR-reachable job (policy and hygiene). Branch policies refuse every ref but `main`. Fixtures cover `pull_request_target`, `workflow_run`, a branch push and `secrets: inherit`.
- **Another branch uses `production`:** the branch policy (drift-checked) and the job's `if`.
- **Unapproved job changes settings, secrets or the protection rule:** no admin or secrets-write token exists in GitHub. `GITHUB_TOKEN` is read-only.
- **An agent approves its own deploy.** Two cases:
  - *A committed workflow or script:* stopped by the hygiene tripwire on the approval API.
  - *An agent session calling the API directly:* the tripwire can't see this. Under D-172 the session's token isn't Stephen's: the agent account is not a reviewer and its token has no Deployments permission, so GitHub refuses. Prevent self-review also stops Stephen's own login from approving a run he started.
  - Residual: anyone holding Stephen's own credentials. Under fallback (c), this whole case is an accepted risk, stated as such.
  - Tests: settings fixtures, `diff.mjs` cases for a reviewer or role change, and bootstrap's identity checks against a stub API.
- **Malicious merged code reads production state before approval** (D-171): accepted, bounded by the list above, `main` only, CODEOWNERS on `.github/**`, and the read-only credentials.
- **Stale or older commit promoted:** `mayPromote` unit tests (older SHA, failed `staging-live`, unknown SHA, a newer SHA passed) and concurrency.
- **Plan swapped between view and apply:** a digest mismatch refuses (stub `tofu` that changes its plan). A refresh-only drift does **not** change the digest (stub with `resource_drift` only).
- **Secrets in logs:** every suite runs with sentinel values and fails if one appears in output, the step summary, `$GITHUB_OUTPUT` or `$GITHUB_ENV` contents echoed. All values are masked first.
- **Wrangler around the guard:** the policy refuses `wrangler` in workflows, and the fake `pnpm` argv log shows every call goes through the guard.
- **Generated secret overwritten on re-run:** a present name is never put again. Derived values are the same on every run (test vectors).

## Test plan
Tests come first. Every scenario uses stubs and runs offline in the gate's `suites` step.
- `tests/deploy/deploy.test.sh`, with stubs for `tofu`, `pnpm`/`wrangler`, the GitHub API and S3. One scenario per acceptance and security line:
  - the full four-job path;
  - nothing changed;
  - an empty `edge/workers`;
  - refusal without config, naming the variable;
  - promotion refusals keyed on `staging-live`;
  - a digest mismatch;
  - a stable digest under refresh-only drift;
  - a skip by tag;
  - secrets generated once;
  - staging TOTP derived identically in `staging` and `staging-live`;
  - `staging-live` run without any API token present;
  - no sentinel in any output.
- `node --test` for every pure module: digest order independence and drift exclusion, the promotion matrix, HKDF/TOTP test vectors, and the config map never setting `TF_VAR_host`.
- Workflow-policy and hygiene fixtures for each new rule, plus the real `deploy.yml`, `drift.yml` and `check.yml` passing.
- Repo-settings: `diff.mjs` cases (an extra collaborator, the agent account promoted or added as a reviewer, `prevent_self_review` off, admin bypass on), and allowed actions equal to `ALLOWED_USES`.
- Bootstrap: refuses on `CI` or without a TTY; idempotent; refuses when the agent token has an admin role or reviewer rights (stub API); no secret on stdout except the once-shown TOTP block.
- `gate.test.sh`: the a11y job split.
- **Live (FU-132, first approved run):** a checklist in `deploy.md`, including prevent self-review refusing Stephen on a run he started and the agent account being refused approval. Results go in a results PR.

## Risks and questions
- **Stephen (decisions):** D-150 and D-170..172 need his merge. D-150 is a build precondition; the fallback is above.
- **Stephen (manual step):** create the agent GitHub account and its fine-grained token, and switch agent sessions to it. Until then bootstrap leaves prevent self-review off and says so, and D-172's fallback (c) wording holds.
- **Prevent self-review side effect:** a run Stephen starts himself (a direct push or merge) can't be approved by him. The agent account then starts a `workflow_dispatch` on `main`. Who counts as the initiator of a re-run is checked at build (Research) and proven on the first run.
- **Required code-owner review** (FU-029's second half, FU-005) becomes possible once agents have their own identity. It changes Stephen's workload, so it is not turned on here. Filed as a choice for Stephen (FU-271 also carries the D-171 list upkeep).
- **Overlap:**
  - `gate.test.sh` is shared with PLAT-0006, PLAT-0007, OPS-0006 and CTR-0003 (a shared path).
  - `check.yml` is mine; PLAT-0006 builds after this story.
  - OPS-0006's runbook check may impose a format on my runbooks.
  - ACC-0003 later edits `workflow-policy.mjs`; it depends on this story.
- **Wrangler flags** for secrets-with-version are unverified until wrangler is installed (CAD-0002). The fake pins the argv, and FU-102 re-pins it.
- **Follow-ups (FU-270..279):**
  - **FU-270:** Worker stories add their generated-secret rows to `deploy/secrets.json`.
  - **FU-271:** two items. Stephen decides on required code-owner review now that agents have their own identity. Each story adding a secret-bearing resource to production state extends D-171's list.
- **Secrets Stephen will need to provide** (everything else is minted by the bootstrap):
  - **On his machine only, for `bootstrap.sh`:**
    - a short-lived Cloudflare token from the "Create Additional Tokens" template;
    - the account id and zone id;
    - `gh` logged in with admin on the repo;
    - the agent account's fine-grained token (above).
  - **`GH_SETTINGS_READ_TOKEN`** (environment `drift`): a fine-grained token for this repo only, with Administration, Environments, Secrets (names) and Variables read, plus an expiry. GitHub can't mint one by API.
  - **Deploy config values** (D-104, FU-108), prompted for and written by bootstrap:
    - **Variables** on `staging`, `staging-live`, `production-plan`, `production` and `drift`: `POLYPHONY_STAGING_HOST`/`_ZONE`, `POLYPHONY_PRODUCTION_HOST`/`_ZONE`, `POLYPHONY_OWNER_DISPLAY_NAME`, `POLYPHONY_SITE_NAME`, `POLYPHONY_OWNER_SUBJECT_ID`, `POLYPHONY_LICENCE_HOLDER`, `POLYPHONY_CONTENT_LICENCE`, `POLYPHONY_LICENCE_REQUEST_POINTER`.
    - **Secrets:** `POLYPHONY_OWNER_EMAIL`, `POLYPHONY_ACCESS_OWNER_IDENTITY`, and `TF_VAR_access_owner_emails`/`TF_VAR_access_alert_emails` (staging).
    - **Repository variables:** `POLYPHONY_UPSTREAM_OWNER_NAMES` (Stephen's value, FU-291) and the agent account's login.
  - **Approval:** Stephen as the only required reviewer on `production`, and enrolling production's TOTP from the once-shown block.
- **Minted by `bootstrap.sh`** (names fixed; values never in the repo):
  - **`staging`:**
    - `CLOUDFLARE_API_TOKEN` (`polyphony-deploy-staging`). Account permissions: Workers Scripts, D1, Workers KV Storage and Workers R2 Storage Edit; Access: Apps and Policies Edit; Access: Service Tokens Edit; Access: Organizations, Identity Providers, and Groups Read; Turnstile Sites Edit; Notifications Edit; Account Settings Read; Account Mass URL Redirects Read. Zone permissions: Workers Routes Edit, DNS Edit, Email Routing Rules Edit, and Zone, Zone Settings, Zone Transform Rules, Dynamic URL Redirects, Origin Rules and Page Rules Read.
    - `CLOUDFLARE_ACCOUNT_ID`, `TF_VAR_zone_id` and `AWS_ENDPOINT_URL_S3`, all masked.
    - `TF_STATE_R2_ACCESS_KEY_ID`/`_SECRET_ACCESS_KEY` (read-write, staging bucket) and `TF_STATE_PASSPHRASE`.
  - **`staging-live`:** `TF_STATE_R2_READONLY_ACCESS_KEY_ID`/`_SECRET_ACCESS_KEY` (staging bucket), `TF_STATE_PASSPHRASE` (staging) and `AWS_ENDPOINT_URL_S3`. Nothing else.
  - **`production`:** `polyphony-deploy-production`, which is the staging token without the Access and Notifications permissions. Read-write state credentials and passphrases for production, plus `SHARED_`-prefixed ones for the shared root.
  - **`production-plan`:** `CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION`, the Read form of the production token, so no Access reads. Also the read-only state credentials and passphrases for production and shared, `CLOUDFLARE_ACCOUNT_ID`, `TF_VAR_zone_id` and `AWS_ENDPOINT_URL_S3`.
  - **`drift`:** `CLOUDFLARE_API_TOKEN_READONLY`, the Read form of the staging token, because the staging root has Access. Also each root's read-only state credential and passphrase (FU-130(c)), the account and zone ids, and the endpoint.
  - **Not stored anywhere in GitHub:** `CF_ACCESS_CLIENT_ID`/`_SECRET` (D-150) and staging's TOTP secret and backup codes (D-170).

## Changes during build
Applied the round-2 reviewer's three notes: the agent token gets Actions write, and D-172 says what that allows; `production-plan` and the bootstrap check `drift.yml` is enabled; D-172's drift sentence covers the settings only; D-170's cost line names `staging-live`'s Owner sign-in, and `staging-live` derives only the TOTP secret.

Found while building (none changes intent, a trust boundary or an acceptance line):
1. **Secrets with the code.** The guard (`environments/**`, not this story's) has no secrets-file flag for `versions upload`. So a Worker is deployed with `deploy --env <env> --tag <sha>`; missing generated secrets then go in with `secret bulk` (a 0600 file, removed at once), which makes an untagged version, so the tagged code is deployed again. One run still ends with the tag live, and a second changes nothing.
2. **The live tag** is read through Cloudflare's API (deployments, then the version's `workers/tag`), since the guard allows no `versions list` or `deployments status`.
3. **Promotion data.** Main's history comes from GitHub's commits API (the newest 100 commits on `main`) rather than `git merge-base`, so the rule needs no particular checkout.
4. **Production's TOTP secret and backup codes** are kept as `production` environment secrets (behind the approval), so a re-run of the bootstrap can tell they exist, and the Worker story that signs the Owner in can put them (FU-270). Staging's stay derived and unstored (D-170).
5. **The a11y job (FU-217).** `check.yml` has three jobs: `gate` (every offline step but a11y, listed with `--only`, since `check.sh` isn't this story's), `a11y`, and `check`, which needs both, runs `if: always()` and fails unless both succeeded. The required check keeps its name, and a gate test keeps the two lists covering `check.sh --list`.
6. **Permission names.** The token specs use Cloudflare's API names ("Write"), not the dashboard's "Edit"; a name the account doesn't list fails the run, naming it.
7. **Passphrase rotation** (Approach 8.9's last sentence) isn't in the bootstrap: a new passphrase would leave existing state unreadable. Filed as FU-272 (OPS-0007).
8. **The drift check** doesn't repeat FU-105's bound-name check; the deploy does it before each Worker deploy.
9. `workflow_dispatch` and `schedule` are allowed only in `deploy.yml` and `drift.yml`. ACC-0003/ACC-0004 extend the list for their scheduled workflows (D-126).
10. The deployment-approval patterns join the hygiene check's existing `workflow-merge-automation` rule.

## Plan review
<!-- The Plan reviewer writes here: round, verdict (APPROVE / CHANGES / ESCALATE), numbered findings, date. Keep earlier rounds. -->

### Round 1: ESCALATE (2026-12-07)
Survey: `main` d8a9cb9, the story, D-20/D-46/D-47, `followups.md`, INFRA-0005's branch (FU-150..159), PR #44 as expected, and the PLAT-0006, PLAT-0007, OPS-0006 and CTR-0003 plans. Spot-checked GitHub's environments page (no admin bypass when disabled, prevent self-review, secrets locked until approval) and Cloudflare's versions page (a secret change makes a new version). Both match the plan. Blocks are respected (D-170..172, FU-270).

**For Stephen:**
- **Q-A (FU-029, D-20):** any agent session holding your GitHub login can approve a production deployment through the API. The hygiene tripwire only scans committed files, so it can't see a direct `gh api` call from a session. Today, D-20 is kept only because agents are told to keep it. Options:
  - (a) agents get their own write-only GitHub identity, which is never a reviewer, and prevent self-review is turned on (bootstrap step; closes FU-029 here, the story that `followups.md` assigns it to);
  - (b) the agents' credential lacks Deployments write;
  - (c) accept this in D-172 in plain words.
  Recommend (a).
- **Q-B (D-171):** `production-plan` decrypts production and shared state on every merge to main, with no approval, running whatever merged code is on main. That widens security line 3. Accept this, or plan after approval and click twice? Recommend accept, provided the plan lists what that state holds.

**Changes for round 2:**
1. Rewrite Q3 and the abuse case honestly. Say that the tripwire does not cover sessions.
2. Add a separate staging live-check job (its own environment) that holds only the read-only state credential and the passphrase, as Drift 1, FU-150(c) and D-150 already say. `mayPromote` should key on that job's deployment status.
3. Add security line 3's change to the "Changes to the story" table.
4. Give `drift` the `POLYPHONY_*` host variables, which `infra-plan.sh` needs once PLAT-0006 lands.
5. Resolve the `check.yml` overlap with PLAT-0006 through a `depends_on` order.
6. Make D-150 a precondition for the build.

Suggestions:
- Generate staging's TOTP secret and backup codes in OpenTofu state instead of a custom AES-GCM vault.
- Drop the Access reads from the `production-plan` token.
- Test a stable digest across refresh-only changes.

### Round 2: APPROVE (2026-12-07)
Survey: `main` d8a9cb9, INFRA-0005's branch (`access-token.sh` needs only the passphrase, the read-only state pair and the endpoint, so `staging-live` holds exactly what it needs), FU-158, and the remote branches (no other branch writes D-150). Numbers stay in the blocks: D-150 (ruling), D-170..172, FU-270/271.

All six round-1 changes are addressed: Q3 and the abuse case now say the tripwire doesn't cover sessions; `staging-live` exists, holds no API token, and `mayPromote` keys on it; security line 3 is in the table, split per job; `drift` gets the host variables and `TF_VAR_host` is never set; `check.yml` is ruled; D-150 is a build precondition with a fallback. The suggestions were taken: staging TOTP is derived instead of stored in a vault, Access reads are gone from the production read token, and there is a refresh-only digest test. D-150's text matches FU-158. D-171 lists what production and shared state hold. The Q-A design is honest: (a) is primary, (b) is folded into the token scope, and (c) is written out word for word as the fallback.

Notes for the Implementer (apply at build):
1. The agent token has Actions **read**, but the runbook has the agent account start a `workflow_dispatch`, which needs Actions **write**. Grant it, and say in D-172 that it also lets the agent cancel runs and disable workflows. Have `drift.sh` (or bootstrap) check that `drift.yml` is enabled, since a disabled drift check can't report itself.
2. D-172 says the drift check fails "if any of that changes". Drift can see roles, reviewers and settings, but not the agent token's permissions, or whether agent sessions really moved off Stephen's login. Narrow the sentence to the settings, and say the token scope is checked only by bootstrap.
3. D-170's cost line should also say that `staging-live` can sign in as the staging Owner with the derived TOTP. Its credentials are read-only toward Cloudflare and state, but not toward staging's data. `staging-live` doesn't need the backup codes, so derive only the TOTP there.
