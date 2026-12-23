# Runbook: the bootstrap

The bootstrap (`development/scripts/bootstrap/bootstrap.sh`) is the one command Stephen runs on his own machine to give the deploy pipeline everything a machine can make (D-47, INFRA-0004). It never runs on CI, and it refuses without a terminal. It is idempotent: run it again at any time, and it keeps whatever already exists and says what it changed, or that there was nothing to do. `bootstrap.sh --dry-run` lists the steps without touching anything, and fails if this machine's Node can't make the recovery keys.

Stephen's human steps are exactly: create the agents' GitHub account and its token (once), run the bootstrap, and approve production deploys. The Profile is edited through Tonic's own Owner Tools (TON-0007, D-351), so there is no content source to create and no publish to approve here.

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
       "staging-live": { "POLYPHONY_STAGING_HOST": "...", "POLYPHONY_PRODUCTION_HOST": "..." },
       "production-plan": { "the four host and zone variables": "..." },
       "drift": { "the four host and zone variables": "..." },
       "repo": { "POLYPHONY_UPSTREAM_OWNER_NAMES": "...", "POLYPHONY_AGENT_LOGIN": "the agents' login" }
     },
     "secrets": {
       "staging": { "POLYPHONY_OWNER_EMAIL": "...", "POLYPHONY_ACCESS_OWNER_IDENTITY": "...", "TF_VAR_access_owner_emails": "[\"...\"]", "TF_VAR_alert_emails": "[\"...\"]" },
       "production-plan": { "TF_VAR_alert_emails": "[\"...\"]", "TF_VAR_budget_alert_limit": "...", "TF_VAR_cadence_mcp_rate_limit": "..." },
       "production": { "POLYPHONY_OWNER_EMAIL": "...", "POLYPHONY_ACCESS_OWNER_IDENTITY": "...", "TF_VAR_alert_emails": "[\"...\"]", "TF_VAR_budget_alert_limit": "...", "TF_VAR_cadence_mcp_rate_limit": "..." },
       "drift": { "TF_VAR_access_owner_emails": "[\"...\"]", "TF_VAR_alert_emails": "[\"...\"]", "TF_VAR_budget_alert_limit": "...", "TF_VAR_cadence_mcp_rate_limit": "...", "GH_SETTINGS_READ_TOKEN": "..." }
     }
   }
   ```
   `TF_VAR_cadence_mcp_rate_limit` is the same whole number in all three: the production root's zone rate limiting rule on Cadence's `/mcp` (requests per address per 10 seconds, D-365). The production deploy token gets Zone WAF Write for it, and the plan and drift tokens Zone WAF Read.

   There is no `POLYPHONY_OWNER_SUBJECT_ID` and no `POLYPHONY_SUBJECT_PEPPER`: the bootstrap makes both (INFRA-0006, D-206). A config that fills in either is refused before anything changes; an empty `POLYPHONY_OWNER_SUBJECT_ID` left in an old config is ignored, and the run says so. `POLYPHONY_OWNER_EMAIL` goes in `staging` and `production` only, as you type it: the bootstrap stores it in its normalised form (D-197).

   `GH_SETTINGS_READ_TOKEN` is a fine-grained token Stephen creates for this repository only, with Administration, Environments, Secrets, Dependabot secrets and Variables: Read, and an expiry (GitHub can't mint one by API). The names each environment must end up with are in `development/scripts/repo-settings/settings.json`; the weekly drift check fails on any missing or extra name.
8. **`cargo`**, from the workspace's pinned toolchain (`rust-toolchain.toml`; the same one the gate uses), to derive the Owner SubjectId. The bootstrap builds the small `subject-id` tool with only `PATH`, `HOME`, `CARGO_HOME` and `RUSTUP_HOME` in its environment, so no proxy variable reaches it: the first build downloads crates, so on a machine that needs a proxy, run `cargo fetch --locked` in the repo yourself first.
9. **FU-132's precondition:** remove any Bulk Redirect rule on the account that covers Polyphony's hosts, or the zone check fails the first plan.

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
5. Mints the four API tokens, each with an expiry: `polyphony-deploy-staging`, `polyphony-deploy-production` (staging's without Access, plus Zone WAF Write for the zone's rate limiting rule, D-365; it keeps Notifications Write for the shared root's alerts, OPS-0004), `polyphony-plan-readonly-production` (the Read form of production's: no Access reads) and `polyphony-drift-readonly` (the Read form of staging's, plus Zone WAF Read). An existing token whose GitHub secret is missing is rolled, not duplicated. An existing token whose permissions differ from its spec (one minted before a spec change) is updated in place first, its value and secret kept, and the run says so. A pull request that changes these specs (`development/scripts/bootstrap/lib/bootstrap.mjs`, `tokenSpecs`) is bootstrapped from its own branch before it merges: main's bootstrap doesn't know the new permissions, and the next production plan after the merge would fail without them. Its notes' Owner step says so.
6. Writes each environment's secrets and variables, from the run and the config file. The Owner email is not written here: step 7 is its only writer.
7. **The Subject pepper** (INFRA-0006, D-206), for `staging` and `production`, each on its own:
   - **Fresh** (no pepper, no `POLYPHONY_OWNER_SUBJECT_ID`): makes 32 random bytes, derives the Owner SubjectId from them and your Owner email with the `subject-id` tool (D-207), then writes, in this order, the Owner email in its normalised form, `POLYPHONY_SUBJECT_PEPPER` (both as secrets, on stdin) and the variable `POLYPHONY_OWNER_SUBJECT_ID`.
   - **Both exist:** keeps both and says so. The pepper can't be read back; the deploy checks that it, the stored email and the SubjectId agree.
   - **Half-made** (one without the other, for example after a run that stopped part-way): refuses, changing nothing. See "A half-made environment" below.
   - Before writing anything it checks that staging's and production's Owner SubjectIds differ: each environment's pepper is its own.
   The pepper is never shown, printed or logged, and it is in no argument or environment variable: it exists only in the bootstrap's memory, the tool's stdin and `gh secret set`'s stdin. The tool is built with only `PATH`, `HOME` and the Rust tool homes in its environment (no token), into the repo's `target/` whatever your own cargo config says, and runs with an empty environment.

   **What the Subject pepper is.** The key under which every person's email becomes their SubjectId (D-11): Fermata will derive every Visitor's SubjectId with it, so it can never be rotated without orphaning every Subject (D-142). Fermata's story puts it into Fermata's Worker secret from this GitHub secret (FU-367); no Worker makes one of its own.
8. **What the retired Tonic step made** (TON-0003, retired by TON-0007; D-351), wherever it finds it: removes the variables `TF_VAR_tonic_publish_keys` (in `staging`, `production-plan` and `production`) and the drift environment's `STAGING_TF_VAR_tonic_publish_keys` and `PRODUCTION_TF_VAR_tonic_publish_keys`, and deletes the API tokens `polyphony-tonic-publish-staging` and `polyphony-tonic-publish-production`, naming each one it removes. A `content_source` left in the config is ignored, and the run says to remove it. Tonic's signing key is now a generated secret the deploy makes (the `tonic-profile` pair), never the bootstrap's.
9. Deletes `POLYPHONY_OWNER_BACKUP_CODES` from `production` if an older run left it there, and says so. Fermata makes every set of backup codes (FER-0008, D-355), so the bootstrap keeps none.
10. Generates each environment's Owner TOTP secret, staging's and production's, stores each as that environment's secret (production's behind the approval), and shows each once. Enrol each in your authenticator then and there, named for its environment. Once the next deploy of that environment has put it into Fermata, make your backup codes on that environment's Grants page (`/oauth/grants`, under "Backup codes") and keep them offline. Staging's secret is random like production's and no longer derived from staging's passphrase, so a staging state rotation leaves it alone (FER-0012, D-374).
11. **The recovery keys** (OPS-0005, D-397), for `staging`, then `production`. If an environment has none, the run makes yours, shows it once and asks you to paste it back; the paste doesn't show. Nothing about it is stored until the paste matches. Then it writes the backup signing root (`POLYPHONY_BACKUP_SIGNING_ROOT`, a secret, never shown), the public halves as the variables `POLYPHONY_BACKUP_RECIPIENTS` and `POLYPHONY_BACKUP_VERIFYING_KEYS` (`drift` gets a copy of the second), and GitHub's own key (`POLYPHONY_RECOVERY_KEY`, a secret, never shown) last. A re-run keeps them all. Keys of the older kind are replaced once (D-437). See "The recovery keys" below.
12. **Copies production's variables to `production-plan`** (PLAT-0021, D-373), last, after every production write above. For each of production's variables in `settings.json`, it reads `production`'s live value (never the config file) and makes `production-plan`'s copy match: set when missing, overwritten when it differs, deleted when `production` doesn't have it. It logs each name it changes, never a value, and touches no other environment. This is the one place the bootstrap overwrites an existing variable. `production-plan` runs the release dry run with these before your approval, and `production` refuses a run whose variables don't give the fingerprint `production-plan` showed you. **After changing a production variable, run the bootstrap before the next release**; otherwise that release refuses after your approval, naming the variable. The change itself is a `gh variable set`, since step 6 keeps existing values (see "Changing a variable that already exists").

## Changing a variable that already exists

The limits, caps and other private settings aren't variables (D-428): `deploy.md`, "The private settings", says how to change one. A name of theirs left in an older config's `variables` is skipped, and the run says so.

Step 6 writes a variable only when it is missing: it keeps any value already there, so editing a variable in your bootstrap config and running the bootstrap again changes nothing in GitHub. To change one (a new `POLYPHONY_OVERTURE_SITE`, say):

1. Set it in the environment, from your config, with `gh variable set <NAME> --env <environment> --repo <owner>/<repo>` (the value on stdin, for example `gh variable set POLYPHONY_OVERTURE_SITE --env production --repo <owner>/<repo> < site.json`). Edit your bootstrap config to match, so the two don't drift.
2. For a `production` variable, run the bootstrap: step 12 copies `production`'s live value to `production-plan`. Skip it and the next release refuses after your approval, naming the variable.
3. Start a fresh deploy run on `main` (a push, or "Run workflow" on the deploy workflow), and approve that one. A run that started before the change carries the old value; cancel it.

## Rotating

`bootstrap.sh --rotate <name>` replaces one thing:

- a token by its name (`polyphony-deploy-staging`, ...): rolled with a fresh expiry (its policies kept), and its secret rewritten;
- an environment secret by its name;
- `owner-totp-staging`: a new staging TOTP secret, shown once, the same way as `owner-totp` below; the next staging deploy puts it into Fermata (no approval), and production's is untouched.
- `owner-totp`: a new production TOTP secret, shown once. Your backup codes keep working: they are Fermata's, not the bootstrap's (D-355). Enrol the new secret as a second authenticator entry. The next production deploy puts it into Fermata, because its source fingerprint changed (FU-703). Until you approve that deploy, Fermata takes codes only from the old secret, and after it only from the new one, so remove the old entry once the deploy is done.
- `staging-state`: rotates staging's state passphrase and read-only state credential together and shows both once (OPS-0009, D-317); re-run it to resume, `--abort` to undo. The steps are in `development/runbooks/secret-rotation.md`.
- `staging-mail`: checks staging's mail set-up again even though `POLYPHONY_STAGING_MAIL_HOST` names the host (for example after routing was turned off in the dashboard). It enables only what is missing.

### Tonic's signing key (TON-0007, D-351)

Tonic signs Profile versions with its own key, the deploy's generated `tonic-profile` pair (`TONIC_SIGNING_KEY`, with its public half in `PUBLISH_VERIFYING_KEYS`). The bootstrap neither makes nor rotates it, and `--rotate tonic-publish:<env>`, `--rotate tonic-publish-key:<env>` and `--rotate polyphony-tonic-publish-<env>` are refused. The deploy only makes a missing pair and never replaces one, so rotating it waits for FU-270 (and FU-714, the re-sign step).

- **If Tonic's signing key may have leaked** (or Tonic serves a version nobody published): until FU-270 there is no rotation, the same gap as every generated pair (D-351). Withdraw any stored version you don't want pointed back to (`tonic.withdraw_version`), and publish the document you intend again with `tonic.publish_profile`, so the pointer names it.

The Subject pepper is never rotated, and `--rotate POLYPHONY_SUBJECT_PEPPER`, `--rotate POLYPHONY_OWNER_EMAIL` and `--rotate POLYPHONY_OWNER_SUBJECT_ID` are refused: the Owner email and SubjectId can't change without the pepper (FU-367). A leaked pepper is a re-key, the Owner's decision (D-142; FU-368).

### The Owner's authenticator: re-enrol first, reset last (FER-0012, D-374)

The bootstrap's TOTP secret is each environment's *starting* authenticator. After that, change your authenticator on that environment's Grants page (`/oauth/grants`, under "Authenticator", "Set up a new authenticator"): it takes a code from your current authenticator or a backup code, works during Lockdown, and needs no deploy. Fermata then checks codes against the secret it holds, sealed under its `OWNER_TOTP_KEY`, and the bootstrap's secret stops working. Steps: [the Owner's inbox or authenticator compromised](incidents/owner-inbox-or-authenticator-compromised.md#contain).

`--rotate owner-totp` (or `owner-totp-staging`) is the last resort: a new bootstrap secret, once its deploy has put it, outranks whatever was set up on the Grants page (D-374 rule 4), with nothing in D1 to clear. Use it when no code you trust is left, when the page says setting up is unavailable, or when an authenticator was set up that you didn't set up. Enrol the new secret, then remove the entries for the old ones. The reset doesn't touch backup codes: after an authenticator you didn't set up, make a new backup set on the Grants page as soon as the deploy is done, because a setup begun with a backup code replaced your set with one the other person saw.

`OWNER_TOTP_KEY` is not a bootstrap secret and has no `--rotate`. **Don't replace it like other random secrets**; see [secret rotation](secret-rotation.md#fermatas-owner-totp-seal-key).

## Production's sign-in mail (CAD-0005, FU-135)

`bootstrap.sh --config <file> --onboard-production-mail` runs on its own, not the whole bootstrap. It onboards production's host (`POLYPHONY_PRODUCTION_HOST`, from the config or the `production` environment) to Email Sending, so Fermata can send sign-in links from `sign-in@<host>`. Run it once, before the release. The host is your zone's apex, which carries your own mail, so it:

- reads the host's MX, SPF and `_dmarc` records from public DNS first, and refuses, changing nothing, when there is no DMARC record (Cloudflare would add one with `p=reject`);
- skips Cloudflare entirely when the host's Email Sending records (`cf-bounce._domainkey.<host>` DKIM, `cf-bounce.<host>` MX) are already in public DNS;
- otherwise mints a one-off token, `polyphony-bootstrap-email-production` (Email Sending Write on the account only, for a day), onboards the host, and deletes the token on every path. It never asks for routing DNS and writes no DNS record itself; Cloudflare's onboarding adds only the `cf-bounce` records;
- reads MX, SPF and DMARC again and stops with "STOP" if any changed; check your mail at once if it ever does;
- records the host as `production`'s variable `POLYPHONY_PRODUCTION_MAIL_HOST`.

If Cloudflare refuses the host, the run says what it answered and changes nothing else. The `cf-bounce` records can take some minutes to appear; the production deploy's pre-flight refuses until they do, and a fresh run after that goes ahead. A re-run is safe.

## A half-made environment

If an environment has a Subject pepper but no `POLYPHONY_OWNER_SUBJECT_ID`, or the variable but no pepper, the bootstrap refuses and changes nothing. This happens when a run stopped between writing the pepper and the variable. Every deploy refuses without both, so no deploy can have used that pepper, and it is safe to remake: run `bootstrap.sh --config <file> --rotate subject-pepper:staging` (or `:production`) and type the environment's name when asked. The flag is refused for an environment that has both. If the variable was deleted by hand after Fermata had run, don't remake: Fermata's Worker still holds the old pepper, and its startup check refuses (FU-323); that is a re-key (FU-368).

Staging's state passphrase is rotated only with `--rotate staging-state`, which re-encrypts the state first (`development/runbooks/secret-rotation.md`). Never replace a passphrase secret on its own: a new passphrase without the re-encryption leaves the state unreadable. Production's and the shared root's passphrases aren't rotated yet (FU-272).

## The recovery keys

Each environment has two keys that open its backups (D-397): yours, which is stored nowhere but where you save it, and GitHub's, which restores use so that nothing has to be pasted.

- **It worked** when each environment has a line ending "yours checked, GitHub's stored (never shown); ...". A second run says "recovery keys: kept" for both.
- **Save yours when it is shown**, in your password store, as "Polyphony recovery key, staging" and "Polyphony recovery key, production". They are different keys. Copy it from the terminal straight into the password store, never into a chat, a file or a pull request. Clear the terminal's scrollback afterwards.
- **You didn't paste it back** (three wrong pastes, or the run stopped there): nothing about it was stored and it opens nothing. Delete what you saved and run the bootstrap again for a new one.
- **The run says "incomplete; your saved key finishes them"**: an earlier run stopped part-way, or a new Worker has joined the backups. Paste the key you saved for that environment; everything missing is worked out from it. A key that doesn't match what is stored is refused and changes nothing.
- **You no longer have the key**, whether or not a run asks for it. If no backup of that environment exists yet, delete its four values (`POLYPHONY_RECOVERY_KEY`, `POLYPHONY_BACKUP_SIGNING_ROOT`, `POLYPHONY_BACKUP_RECIPIENTS`, `POLYPHONY_BACKUP_VERIFYING_KEYS`) from its GitHub environment and `drift`'s copy (`STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS` or `PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS`), then run the bootstrap again. If backups exist, leave them all: GitHub's key still opens them, and replacing yours is a later part of OPS-0005.
- **"its four recovery values are gone, but drift still holds ..."**: that environment had keys before, and its backups may need them, so the run made no new one. With no backup of it yet, delete `drift`'s copy as above and run again. With backups, stop. Ask an agent to put `POLYPHONY_BACKUP_VERIFYING_KEYS` back from `drift`'s copy; the next run then finishes from your saved key.
- **A repair can replace GitHub's key.** GitHub's secret can't be read back, so when it or `POLYPHONY_BACKUP_RECIPIENTS` is gone the run makes a new one. Copies made before that open only with your saved key, until they are 30 days old and newer ones have replaced them.
- **A deploy or a run names a backup value that doesn't read, or says two don't belong together.** A run keeps what exists, so delete the named value from that GitHub environment first (`POLYPHONY_BACKUP_SIGNING_ROOT` when two don't belong together), then run the bootstrap and paste your saved key. It works the value out again.
- **"a saved key can't be checked"**: both public variables and `drift`'s copy are gone. With no backup of that environment yet, delete its remaining values as above and start afresh. With backups, stop: a wrong key here would make them all fail their signature check. Ask an agent to rebuild `POLYPHONY_BACKUP_VERIFYING_KEYS` from an earlier copy first.
- `--rotate` for a recovery key is refused until that part ships.
- **"this Node can't make the post-quantum recovery keys"**: nothing was changed. Install the Node version the message names and run it again.

### Replacing the older recovery keys, once (OPS-0010)

Recovery keys are post-quantum hybrid keys (D-437). The first ones were of an older kind, and one bootstrap run replaces them, before production makes its first copy. **An older key starts `AGE-SECRET-KEY-1`; a new one starts `AGE-SECRET-KEY-PQ-1`.**

From the run until the merge, every deploy from `main` is refused, production's included. Nothing served is affected.

**Before the run**, the agent shows that all of these hold:

- the pull request's code review is APPROVE, `main` is merged into its branch, and CI is green on that exact head;
- no deploy is running, no production run waits for approval, and other merges to `main` are held;
- `development/scripts/bootstrap/bootstrap.sh --dry-run`, from the branch, passes on your machine;
- you have about half an hour, to run it and merge in one sitting.

**The run**

1. **In your password store, rename both older entries first:** "Polyphony recovery key, staging, older" and "Polyphony recovery key, production, older". The new keys are saved under the names those have now, and a password store may offer to write over an entry of the same name. That would lose the last key to staging's older copies.
2. Check out the pull request's branch and run the bootstrap as usual. It shows staging's new key, then production's. Save each as a **new** entry, "Polyphony recovery key, staging" and "Polyphony recovery key, production", and paste it back.
3. The run ends with "yours checked" for both. Merge the pull request.
4. After the merge, **keep three keys**: both new ones, and staging's older one. Note on that one the date it can go: 90 days after the first staging deploy with the new keys. Production's older key opens nothing, so delete it now. **Look at how it starts first:** the one to delete starts `AGE-SECRET-KEY-1`, never `AGE-SECRET-KEY-PQ-1`.

**If the run stops part-way**, run it again from the same branch. It either asks for the new key you saved and finishes, or shows another new key. **When it shows another, any new key it showed before for that environment is void**, whether or not the run says so: delete that entry and save the one just shown. Never delete an older key for this. A run that finishes an earlier one may not repeat the advice about the older keys; step 4 holds all the same.

**If the merge can't follow**, either fix and merge, when that takes an hour or two, or go back:

```sh
for env in staging production; do
  gh secret delete POLYPHONY_RECOVERY_KEY --env "$env"
  gh secret delete POLYPHONY_BACKUP_SIGNING_ROOT --env "$env"
  gh variable delete POLYPHONY_BACKUP_RECIPIENTS --env "$env"
  gh variable delete POLYPHONY_BACKUP_VERIFYING_KEYS --env "$env"
done
gh variable delete STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS --env drift
gh variable delete PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS --env drift
```

Then check out `main` and run its bootstrap. It makes keys of the older kind again, which you save; the new ones are void. Staging's copies made so far no longer count, and those from before the first run still open with the older key you kept. After the merge, going back is a revert and then the same steps, and you also keep the new staging key until the copies it opens have gone.

**This way back ends when production has copies.** Never delete these values then. From then on the bootstrap doesn't replace older keys either: it stops and changes nothing. Only an old checkout still would, so run the bootstrap from an up-to-date `main`, or from the pull request that asks for it.

## If it fails

Every failure names what is missing or refused, never a value. A run that failed part-way is safe to run again. "permission group not found" means Cloudflare's API names a permission differently from `bootstrap/lib/bootstrap.mjs`: fix the name in a PR (the dashboard says "Edit" where the API says "Write").
