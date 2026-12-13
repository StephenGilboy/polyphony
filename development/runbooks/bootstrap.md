# Runbook: the bootstrap

The bootstrap (`development/scripts/bootstrap/bootstrap.sh`) is the one command Stephen runs on his own machine to give the deploy pipeline everything a machine can make (D-47, INFRA-0004). It never runs on CI, and it refuses without a terminal. It is idempotent: run it again at any time, and it keeps whatever already exists and says what it changed, or that there was nothing to do. `bootstrap.sh --dry-run` lists the steps without touching anything.

Stephen's human steps are exactly: create the agents' GitHub account and its token (once), create Tonic's private content source (once, TON-0003), run the bootstrap, and approve production deploys and production Profile publishes.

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
       "staging": { "POLYPHONY_STAGING_HOST": "...", "POLYPHONY_STAGING_ZONE": "...", "POLYPHONY_PRODUCTION_HOST": "...", "POLYPHONY_PRODUCTION_ZONE": "...", "POLYPHONY_OWNER_DISPLAY_NAME": "...", "POLYPHONY_SITE_NAME": "...", "POLYPHONY_LICENCE_HOLDER": "...", "POLYPHONY_CONTENT_LICENCE": "...", "POLYPHONY_LICENCE_REQUEST_POINTER": "..." },
       "production": { "...": "the same nine" },
       "staging-live": { "POLYPHONY_STAGING_HOST": "..." },
       "production-plan": { "the four host and zone variables": "..." },
       "drift": { "the four host and zone variables": "..." },
       "repo": { "POLYPHONY_UPSTREAM_OWNER_NAMES": "...", "POLYPHONY_AGENT_LOGIN": "the agents' login" }
     },
     "secrets": {
       "staging": { "POLYPHONY_OWNER_EMAIL": "...", "POLYPHONY_ACCESS_OWNER_IDENTITY": "...", "TF_VAR_access_owner_emails": "[\"...\"]", "TF_VAR_alert_emails": "[\"...\"]" },
       "production-plan": { "TF_VAR_alert_emails": "[\"...\"]", "TF_VAR_budget_alert_limit": "..." },
       "production": { "POLYPHONY_OWNER_EMAIL": "...", "POLYPHONY_ACCESS_OWNER_IDENTITY": "...", "TF_VAR_alert_emails": "[\"...\"]", "TF_VAR_budget_alert_limit": "..." },
       "drift": { "TF_VAR_access_owner_emails": "[\"...\"]", "TF_VAR_alert_emails": "[\"...\"]", "TF_VAR_budget_alert_limit": "...", "GH_SETTINGS_READ_TOKEN": "..." }
     }
   }
   ```
   There is no `POLYPHONY_OWNER_SUBJECT_ID` and no `POLYPHONY_SUBJECT_PEPPER`: the bootstrap makes both (INFRA-0006, D-206). A config that fills in either is refused before anything changes; an empty `POLYPHONY_OWNER_SUBJECT_ID` left in an old config is ignored, and the run says so. `POLYPHONY_OWNER_EMAIL` goes in `staging` and `production` only, as you type it: the bootstrap stores it in its normalised form (D-197).

   `GH_SETTINGS_READ_TOKEN` is a fine-grained token Stephen creates for this repository only, with Administration, Environments, Secrets, Dependabot secrets and Variables: Read, and an expiry (GitHub can't mint one by API). The names each environment must end up with are in `development/scripts/repo-settings/settings.json`; the weekly drift check fails on any missing or extra name.
8. **`cargo`**, from the workspace's pinned toolchain (`rust-toolchain.toml`; the same one the gate uses), to derive the Owner SubjectId. The bootstrap builds the small `subject-id` tool with only `PATH`, `HOME`, `CARGO_HOME` and `RUSTUP_HOME` in its environment, so no proxy variable reaches it: the first build downloads crates, so on a machine that needs a proxy, run `cargo fetch --locked` in the repo yourself first.
9. **Tonic's content source** (TON-0003, D-231), once, before the run that should make Tonic's publish keys: create the private repository from `development/templates/profile-content` (its README says how), and add `"content_source": "<owner>/<name>"` at the top level of the config file. The content source is named only there, never in this repo. Without it, the run skips the Tonic step and says so. `gh` must have admin on the content source too.
10. **FU-132's precondition:** remove any Bulk Redirect rule on the account that covers Polyphony's hosts, or the zone check fails the first plan.

## What a run does

In order, each step keeping what exists:

1. Checks the config and the `--rotate` names for the Subject pepper (below), and that `POLYPHONY_STAGING_HOST` (from the config, else staging's variable) is a plain lower-case DNS name, then that `drift.yml` is enabled. Then it plans the Subject pepper step and derives everything it needs, so a refusal there changes nothing at all. The staging mail step below is the one exception that may change Cloudflare before a later refusal: what it enables is kept, and a re-run finds it in place.
   **Staging's mail** (INFRA-0007, decided Dec 10), still before any GitHub write, once staging's host is known and only while staging's `POLYPHONY_STAGING_MAIL_HOST` doesn't already name it:
   - Mints a one-off token, `polyphony-bootstrap-email-staging` (Zone Settings Write on the zone and Email Sending Write on the account, the only scope Cloudflare offers it at; expiring in a day, D-316), and deletes it again on every path, failure included. CI's tokens never get these permissions: Zone Settings Write on the shared zone would reach production.
   - Refuses if Email Routing is off on the zone's apex, changing nothing else: onboarding the apex changes your real mail and is yours to do in the dashboard (FU-135).
   - Enables Email Routing's DNS on staging's host and onboards staging's host to Email Sending, each only if missing. After step 3 it records the host as staging's variable `POLYPHONY_STAGING_MAIL_HOST`, so a re-run skips this.
   - OpenTofu then makes only the routing rule to the capture Worker (staging root, `mail-capture.tf`), with the deploy token's Email Routing Rules Write. See `development/runbooks/staging-mail-capture.md`.
2. With an agent login: invites the account with write (and accepts with its token), then refuses unless its role is exactly write, it is no environment's reviewer, its token can't read environment secrets or the repo's Actions settings (Administration), and it can't create deployments (Deployments write; probed with a `POST /deployments` for an invalid ref, which creates nothing). Only a 403 refusing the permission (or a 404) counts as "can't"; an expired token (401), a rate limit (403 or 429) or a server error stops the bootstrap with "couldn't check": fix the token or wait, then run it again.
3. Applies `settings.json` (`repo-settings/apply.sh` does the same on its own). Prevent self-review goes on only once step 2 passed.
4. Runs INFRA-0002's state bootstrap if any state credential is missing from GitHub: the three state buckets, a read-write and a read-only R2 token per root, a passphrase per root, and the fence check. It then shows staging's read-only state credential and passphrase once, for `access-token.sh owner` (FU-151); keep them in your password store. If you didn't, `--rotate staging-state` replaces both and shows them again.
5. Mints the four API tokens, each with an expiry: `polyphony-deploy-staging`, `polyphony-deploy-production` (staging's without Access; it keeps Notifications Write for the shared root's alerts, OPS-0004), `polyphony-plan-readonly-production` (the Read form of production's: no Access reads) and `polyphony-drift-readonly` (the Read form of staging's). An existing token whose GitHub secret is missing is rolled, not duplicated. An existing token whose permissions differ from its spec (one minted before a spec change) is updated in place first, its value and secret kept, and the run says so.
6. Writes each environment's secrets and variables, from the run and the config file. The Owner email is not written here: step 7 is its only writer.
7. **The Subject pepper** (INFRA-0006, D-206), for `staging` and `production`, each on its own:
   - **Fresh** (no pepper, no `POLYPHONY_OWNER_SUBJECT_ID`): makes 32 random bytes, derives the Owner SubjectId from them and your Owner email with the `subject-id` tool (D-207), then writes, in this order, the Owner email in its normalised form, `POLYPHONY_SUBJECT_PEPPER` (both as secrets, on stdin) and the variable `POLYPHONY_OWNER_SUBJECT_ID`.
   - **Both exist:** keeps both and says so. The pepper can't be read back; the deploy checks that it, the stored email and the SubjectId agree.
   - **Half-made** (one without the other, for example after a run that stopped part-way): refuses, changing nothing. See "A half-made environment" below.
   - Before writing anything it checks that staging's and production's Owner SubjectIds differ: each environment's pepper is its own.
   The pepper is never shown, printed or logged, and it is in no argument or environment variable: it exists only in the bootstrap's memory, the tool's stdin and `gh secret set`'s stdin. The tool is built with only `PATH`, `HOME` and the Rust tool homes in its environment (no token), into the repo's `target/` whatever your own cargo config says, and runs with an empty environment.

   **What the Subject pepper is.** The key under which every person's email becomes their SubjectId (D-11): Fermata will derive every Visitor's SubjectId with it, so it can never be rotated without orphaning every Subject (D-142). Fermata's story puts it into Fermata's Worker secret from this GitHub secret (FU-367); no Worker makes one of its own.
8. **Tonic's publish keys** (TON-0003, D-231), with `content_source` in the config, for `staging` and `production`:
   - First it checks that `gh` can write the environments of both repositories (admin on each); if not, it stops before writing anything.
   - Creates the content source's `staging` and `production` environments: `main` only; production with Stephen as its one required reviewer and prevent self-review on.
   - **Fresh:** makes an Ed25519 key pair with kid `tonic-<env>-1` and writes the private key (a 32-byte seed) as the content source's secret `TONIC_PUBLISH_PRIVATE_KEY`, on stdin. Then the public half everywhere it is needed: the content source's variables `TONIC_PUBLISH_KID` and `TONIC_PUBLISH_VERIFYING_KEYS`, Polyphony's `TF_VAR_tonic_publish_keys` (in `staging` for the staging root; in `production-plan` and `production` for the production root; and in `drift` as `STAGING_TF_VAR_tonic_publish_keys` and `PRODUCTION_TF_VAR_tonic_publish_keys`, so the weekly drift check plans each root with its own keys, TON-0005), and for staging also the content source's production variable `TONIC_STAGING_VERIFYING_KEYS`, which production's promotion check reads. It also writes `CLOUDFLARE_ACCOUNT_ID` as a content-source variable.
   - Mints `polyphony-tonic-publish-<env>`, a Workers KV Storage Write token that expires in 90 days, written only as the content source's secret `CLOUDFLARE_KV_TOKEN`.
   - **Both exist:** keeps them. **Half-made** (a private key but no kid or public set, or the reverse): refuses, changing nothing; if that environment has never published, remake it with `--rotate tonic-publish-key:<env>`.
   - It prints key ids only. The private key is never shown, printed, logged or put in an argument.
   - The deploy wiring of the public set into Tonic is TON-0005's (FU-421); until then Tonic stays held from deploys.
9. Generates production's Owner TOTP secret and backup codes, stores them as `production` secrets (behind the approval), and shows them once. Enrol the TOTP secret in your authenticator then and there, and keep the codes offline. Staging's are never stored: they are derived from staging's passphrase (D-170).

## Rotating

`bootstrap.sh --rotate <name>` replaces one thing:

- a token by its name (`polyphony-deploy-staging`, ...): rolled with a fresh expiry (its policies kept), and its secret rewritten;
- an environment secret by its name;
- `owner-totp`: a new production TOTP secret and backup codes, shown once. Enrol the new secret as a second authenticator entry. The next production deploy puts it into Fermata, because its source fingerprint changed (FU-703). Until you approve that deploy, Fermata takes codes only from the old secret, and after it only from the new one, so remove the old entry once the deploy is done.
- `staging-state`: rotates staging's state passphrase and read-only state credential together and shows both once (OPS-0009, D-317); re-run it to resume, `--abort` to undo. The steps are in `development/runbooks/secret-rotation.md`.
- `staging-mail`: checks staging's mail set-up again even though `POLYPHONY_STAGING_MAIL_HOST` names the host (for example after routing was turned off in the dashboard). It enables only what is missing.

### Tonic's publish keys and KV tokens (TON-0003, D-232)

- `--rotate tonic-publish:<env>` replaces the environment's publish key pair and its KV token together. `--rotate tonic-publish-key:<env>` replaces only the key pair, and `--rotate polyphony-tonic-publish-<env>` only the token (rolled with a fresh 90-day expiry, and the content source's secret rewritten).
- **Every 90 days** (D-37's cycle, and the tokens' expiry), and at once on a suspected leak:
  1. Owner: `bootstrap.sh --config <file> --rotate tonic-publish:staging`, then run the content source's workflow by hand with `staging` and `rotate-key`.
  2. Owner: `bootstrap.sh --config <file> --rotate tonic-publish:production`, then run the content source's workflow with `production` and `rotate-key` (it waits for your approval).
  3. Deploy Polyphony, so Tonic's verifying keys become the new set only. Between `rotate-key` and that deploy Tonic is Unavailable in that environment; after it, no version signed by the old key can be served again.
- **Promotion refuses during staging's rotation window.** Rotating staging's key rewrites production's copy of staging's public set (`TONIC_STAGING_VERIFYING_KEYS`) to the new key only, in the same run. Until staging's `rotate-key` has run, staging's pointer is still signed by the retired key, so a production publish refuses with "not staging's current version (staging's pointer doesn't verify ...)". That is expected, not a fault: run staging's `rotate-key`, then promote.
- The content source's own `TONIC_PUBLISH_VERIFYING_KEYS` keeps the previous key beside the new one, so `rotate-key` can check what it re-signs; Polyphony's `TF_VAR_tonic_publish_keys`, and so Tonic, holds the new key only.
- A rotation that stopped part-way (a GitHub write failed) names the copies still stale. Run the same `--rotate` again: it keeps the new key and brings the copies up to date, without making another.
- **If a Tonic publish key or KV token leaks** (or Tonic serves a version nobody published): rotate that environment's key pair and token at once (`--rotate tonic-publish:<env>`, staging first if both). Then, if the current version is one you published, run the content source's workflow with `rotate-key`; if you aren't sure what is current, run it with `publish` instead, which signs the document you intend afresh. Deploy Polyphony so Tonic verifies the new key only. Withdraw any stored version you don't want pointed back to: with the shared Cloudflare account (D-47), someone holding a KV token can repoint production at an older production-signed version until the key is rotated (D-232). The incident page `development/runbooks/incidents/compromised-claim-or-publish-key.md` should link here (FU-422).
- **A 401 or 403 from the publish command** ("KV token expired or revoked") means the token expired or was revoked: `bootstrap.sh --config <file> --rotate polyphony-tonic-publish-<env>`, then run the workflow again.

The Subject pepper is never rotated, and `--rotate POLYPHONY_SUBJECT_PEPPER`, `--rotate POLYPHONY_OWNER_EMAIL` and `--rotate POLYPHONY_OWNER_SUBJECT_ID` are refused: the Owner email and SubjectId can't change without the pepper (FU-367). A leaked pepper is a re-key, the Owner's decision (D-142; FU-368).

## A half-made environment

If an environment has a Subject pepper but no `POLYPHONY_OWNER_SUBJECT_ID`, or the variable but no pepper, the bootstrap refuses and changes nothing. This happens when a run stopped between writing the pepper and the variable. Every deploy refuses without both, so no deploy can have used that pepper, and it is safe to remake: run `bootstrap.sh --config <file> --rotate subject-pepper:staging` (or `:production`) and type the environment's name when asked. The flag is refused for an environment that has both. If the variable was deleted by hand after Fermata had run, don't remake: Fermata's Worker still holds the old pepper, and its startup check refuses (FU-323); that is a re-key (FU-368).

Staging's state passphrase is rotated only with `--rotate staging-state`, which re-encrypts the state first (`development/runbooks/secret-rotation.md`). Never replace a passphrase secret on its own: a new passphrase without the re-encryption leaves the state unreadable. Production's and the shared root's passphrases aren't rotated yet (FU-272).

## If it fails

Every failure names what is missing or refused, never a value. A run that failed part-way is safe to run again. "permission group not found" means Cloudflare's API names a permission differently from `bootstrap/lib/bootstrap.mjs`: fix the name in a PR (the dashboard says "Edit" where the API says "Write").
