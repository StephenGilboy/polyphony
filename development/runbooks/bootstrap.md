# Runbook: the bootstrap

The bootstrap (`development/scripts/bootstrap/bootstrap.sh`) is the one command Stephen runs on his own machine to give the deploy pipeline everything a machine can make (D-47, INFRA-0004). It never runs on CI, and it refuses without a terminal. It is idempotent: run it again at any time, and it keeps whatever already exists and says what it changed, or that there was nothing to do. `bootstrap.sh --dry-run` lists the steps without touching anything.

Stephen's human steps are exactly: create the agents' GitHub account and its token (once), run the bootstrap, and approve production deploys.

## Before the first run

1. **Merge INFRA-0004** (it changes `requirements/`, so it needs Stephen's merge). The bootstrap reads `drift.yml` on `main`.
2. **Create the agents' GitHub account** (D-172; the only step automation can't do). Signed in as that account, create one fine-grained personal access token:
   - Repository access: this repository only.
   - Permissions: Contents, Pull requests, Workflows, Issues and Actions: Read and write. Metadata: Read. Nothing else: no Administration, Environments, Secrets, Variables or Deployments.
   - An expiry.
   Actions write lets the agent start a `workflow_dispatch` (see `deploy.md`, "A run Stephen started himself"). It also lets the agent cancel runs and disable or enable workflows, so every `production-plan` run and every bootstrap run check that `drift.yml` is still enabled.
3. **Switch agent sessions to that token**, outside the repo (wherever agent sessions get their GitHub credential). From then on, agents act under their own identity, with write but never reviewer rights. Until this is done, D-172's fallback holds: agent sessions act under Stephen's login, and only instructions stand between them and a production approval. The bootstrap then leaves prevent self-review off and says so.
4. **A short-lived Cloudflare token** from the "Create Additional Tokens" template (User: API Tokens Edit), with an expiry of a day. It is used only by this run and never stored.
5. **The account id and zone id** (D-06 keeps them out of the repo).
6. **`gh` logged in as Stephen**, with admin on the repo.
7. **A config file outside the repo** (`--config <file>`), holding the values the bootstrap can't make, as JSON:
   ```json
   {
     "variables": {
       "staging": { "POLYPHONY_STAGING_HOST": "...", "POLYPHONY_STAGING_ZONE": "...", "POLYPHONY_PRODUCTION_HOST": "...", "POLYPHONY_PRODUCTION_ZONE": "...", "POLYPHONY_OWNER_DISPLAY_NAME": "...", "POLYPHONY_SITE_NAME": "...", "POLYPHONY_OWNER_SUBJECT_ID": "...", "POLYPHONY_LICENCE_HOLDER": "...", "POLYPHONY_CONTENT_LICENCE": "...", "POLYPHONY_LICENCE_REQUEST_POINTER": "..." },
       "production": { "...": "the same ten" },
       "staging-live": { "POLYPHONY_STAGING_HOST": "..." },
       "production-plan": { "the four host and zone variables": "..." },
       "drift": { "the four host and zone variables": "..." },
       "repo": { "POLYPHONY_UPSTREAM_OWNER_NAMES": "...", "POLYPHONY_AGENT_LOGIN": "the agents' login" }
     },
     "secrets": {
       "staging": { "POLYPHONY_OWNER_EMAIL": "...", "POLYPHONY_ACCESS_OWNER_IDENTITY": "...", "TF_VAR_access_owner_emails": "[\"...\"]", "TF_VAR_access_alert_emails": "[\"...\"]" },
       "production": { "POLYPHONY_OWNER_EMAIL": "...", "POLYPHONY_ACCESS_OWNER_IDENTITY": "..." },
       "drift": { "TF_VAR_access_owner_emails": "[\"...\"]", "TF_VAR_access_alert_emails": "[\"...\"]", "GH_SETTINGS_READ_TOKEN": "..." }
     }
   }
   ```
   `GH_SETTINGS_READ_TOKEN` is a fine-grained token Stephen creates for this repository only, with Administration, Environments, Secrets and Variables: Read, and an expiry (GitHub can't mint one by API). The names each environment must end up with are in `development/scripts/repo-settings/settings.json`; the weekly drift check fails on any missing or extra name.
8. **FU-132's precondition:** remove any Bulk Redirect rule on the account that covers Polyphony's hosts, or the zone check fails the first plan.

## What a run does

In order, each step keeping what exists:

1. Checks `drift.yml` is enabled.
2. With an agent login: invites the account with write (and accepts with its token), then refuses unless its role is exactly write, it is no environment's reviewer, its token can't read environment secrets or the repo's Actions settings (Administration), and it can't create deployments (Deployments write; probed with a `POST /deployments` for an invalid ref, which creates nothing). Only a 403 refusing the permission (or a 404) counts as "can't"; an expired token (401), a rate limit (403 or 429) or a server error stops the bootstrap with "couldn't check": fix the token or wait, then run it again.
3. Applies `settings.json` (`repo-settings/apply.sh` does the same on its own). Prevent self-review goes on only once step 2 passed.
4. Runs INFRA-0002's state bootstrap if any state credential is missing from GitHub: the three state buckets, a read-write and a read-only R2 token per root, a passphrase per root, and the fence check. It then shows staging's read-only state credential and passphrase once, for `access-token.sh owner` (FU-151); keep them in your password store.
5. Mints the four API tokens, each with an expiry: `polyphony-deploy-staging`, `polyphony-deploy-production` (staging's without Access and Notifications), `polyphony-plan-readonly-production` (the Read form of production's: no Access reads) and `polyphony-drift-readonly` (the Read form of staging's). An existing token whose GitHub secret is missing is rolled, not duplicated.
6. Writes each environment's secrets and variables, from the run and the config file.
7. Generates production's Owner TOTP secret and backup codes, stores them as `production` secrets (behind the approval), and shows them once. Enrol the TOTP secret in your authenticator then and there, and keep the codes offline. Staging's are never stored: they are derived from staging's passphrase (D-170).

## Rotating

`bootstrap.sh --rotate <name>` replaces one thing:

- a token by its name (`polyphony-deploy-staging`, ...): rolled, and its secret rewritten;
- an environment secret by its name;
- `owner-totp`: a new production TOTP secret and backup codes, shown once. The next production deploy puts them (FU-270); re-enrol.

State passphrases are not rotated by the bootstrap: a new passphrase would leave the existing state unreadable. Rotating one, and with it staging's derived TOTP, is OPS-0007's (FU-272).

## If it fails

Every failure names what is missing or refused, never a value. A run that failed part-way is safe to run again. "permission group not found" means Cloudflare's API names a permission differently from `bootstrap/lib/bootstrap.mjs`: fix the name in a PR (the dashboard says "Edit" where the API says "Write").
