# Running your own Polyphony

Whoever deploys Polyphony is its Owner, and nothing of the upstream Owner's is forced on them (D-104): no host, zone, name, email or account id of theirs is in the code or config you deploy. This guide lists every value you fill in, and where each one lives. A gate suite (`development/scripts/tests/self-hosting/`) fails when a deploy variable, a deploy job's secret or variable, or an OpenTofu root variable is added and this guide doesn't name it.

You need a Cloudflare account with one zone (your domain), a GitHub repository (your fork or copy), and the GitHub CLI. The one command you run on your own machine is the bootstrap (`development/runbooks/bootstrap.md`); after that, nobody deploys by hand (D-47, `development/runbooks/deploy.md`).

Status: "built" means it exists on `main`; "comes with <story>" means the story that adds it.

## Deploy config

The hosts and the Owner's identity (built: INFRA-0003). Committed routes hold `{{host}}` and `{{zone}}`; the deploy fills them in from these variables. The names, rules and a synthetic sample (Example Owner on example.com, never deployed) live once in `edge/packages/testkit/src/environments.ts` (`DEPLOY_CONFIG_VARS`, `SAMPLE_DEPLOY_CONFIG`), and `development/scripts/environments/README.md` describes each. The bootstrap writes a variable only when it is missing; to change one that exists, follow "Changing a variable that already exists" in `development/runbooks/bootstrap.md` (`gh variable set`, then the bootstrap for a production variable, then a fresh deploy run). A missing, empty, placeholder, reserved (`.test`, `.example`, `.invalid`, `.localhost`) or sample value refuses the deploy, naming the variable and never printing its value.

| Variable | What it is | Where it lives |
| --- | --- | --- |
| `POLYPHONY_STAGING_HOST` | staging's host, e.g. `staging.<your domain>` | variable in the `staging`, `staging-live`, `production-plan`, `production` and `drift` GitHub Environments |
| `POLYPHONY_STAGING_ZONE` | the zone staging's routes are on | variable in `staging`, `production-plan`, `production`, `drift` |
| `POLYPHONY_PRODUCTION_HOST` | production's host; must differ from staging's (D-46) | variable in `staging`, `production-plan`, `production`, `drift` |
| `POLYPHONY_PRODUCTION_ZONE` | the zone production's routes are on | variable in `staging`, `production-plan`, `production`, `drift` |
| `POLYPHONY_OWNER_DISPLAY_NAME` | how you are named wherever code would name the Owner | variable in `staging`, `production` |
| `POLYPHONY_SITE_NAME` | your site's name | variable in `staging`, `production` |
| `POLYPHONY_STAGING_MAIL_HOST` | the host the bootstrap last enabled Email Routing DNS and the Email Sending subdomain on, through a one-off token (INFRA-0007); set by the bootstrap, not in your config | variable in `staging` |
| `POLYPHONY_OWNER_SUBJECT_ID` | your SubjectId (D-11), derived and set by the bootstrap from the environment's Subject pepper and your email (D-206); not in your config | variable in `staging`, `production` |
| `POLYPHONY_LICENCE_HOLDER` | who holds your content's licence | variable in `staging`, `production` |
| `POLYPHONY_CONTENT_LICENCE` | the licence your content is under (D-119) | variable in `staging`, `production` |
| `POLYPHONY_LICENCE_REQUEST_POINTER` | where to ask you for a commercial licence (D-103) | variable in `staging`, `production` |
| `POLYPHONY_OWNER_EMAIL` | your email (D-06), stored by the bootstrap in its normalised form (D-197) | secret in `staging`, `production` |
| `POLYPHONY_ACCESS_OWNER_IDENTITY` | the identity staging's Access policy lets in | secret in `staging`, `production` |
| `POLYPHONY_FERMATA_LIFETIMES` | Fermata's lifetimes in seconds (D-240), a JSON object with exactly `sign_in_link`, `access_token`, `grant_visitor` and `grant_owner` (OQ-03's working values: `{"sign_in_link":900,"access_token":3600,"grant_visitor":2592000,"grant_owner":604800}`; the Owner's seven days are D-358). The deploy checks its shape and requires it only when a Worker it deploys or prepares uses `{{fermata-lifetimes}}`; Fermata's startup judges the values. Set it in your bootstrap config's `variables.staging` now, and in `variables.production` when Fermata or Overture reaches production (CAD-0005, FU-476; Overture's privacy notice states them, OVT-0009) | variable in `staging` (and `production` with CAD-0005) |
| `POLYPHONY_FERMATA_SIGN_IN_LIMITS` | Fermata's sign-in limits (D-268), a JSON object with exactly `per_email` (`count` links per address in `window_seconds`) and `per_network` (the Rate Limiting binding's `limit` per `period`, 10 or 60 seconds, per Cloudflare location), each a positive whole number. The numbers are yours to choose and never in the repo. The deploy checks the shape and requires it only when a Worker it deploys or prepares uses `{{fermata-sign-in-limits}}` or Fermata's Rate Limiting binding; Fermata judges `per_email`'s bounds when the form is used (`count` 1 to 100, `window_seconds` 60 to 86,400). Set it in your bootstrap config's `variables.staging` now, and in `variables.production` when Fermata reaches production (FU-476) | variable in `staging` (and `production` later) |
| `POLYPHONY_FERMATA_OAUTH_LIMIT` | Fermata's per-network limit on its public OAuth endpoints (D-359), a JSON object with exactly `limit` (requests per endpoint, `/oauth/register`, `/oauth/token` and `/oauth/authorize` each counted apart, per network: IPv4 /24, IPv6 /56) and `period` (10 or 60 seconds), per Cloudflare location: the `OAUTH_NETWORK_LIMIT` Rate Limiting binding's numbers. The numbers are yours to choose and never in the repo; leave room for several MCP clients behind one network refreshing tokens. The deploy checks the shape and requires it only when a Worker it deploys holds that binding. Set it in your bootstrap config's `variables.staging` now, and in `variables.production` when Fermata reaches production (CAD-0005) | variable in `staging` (and `production` with CAD-0005) |
| `POLYPHONY_CADENCE_HEALTH_POLICY` | Cadence's Health policy (D-391), a JSON object with exactly `open_after_failures`, `close_after_successes`, `probe_timeout_ms`, `slow_probe_ms`, `isolate_open_after`, `isolate_cool_down_secs`, `snapshot_fresh_secs` and `snapshot_max_age_secs`, each a positive whole number, with `probe_timeout_ms` at most 30,000 (half the probe's one-minute cron, D-390) and `slow_probe_ms` below it. The numbers are yours to choose and never in the repo. The deploy checks the shape and the cap and requires it in staging and production whenever it deploys Cadence; Counterpoint judges the rest when the probe runs. |
| `POLYPHONY_CADENCE_GRANT_LIMIT` | Cadence's per-Grant limit (D-327), a JSON object with exactly `limit` (calls per Grant, a positive whole number) and `period` (10 or 60 seconds), per Cloudflare location: the `GRANT_LIMIT` Rate Limiting binding's numbers. The numbers are yours to choose and never in the repo. The deploy checks the shape and requires it only when a Worker it deploys holds Cadence's `GRANT_LIMIT` binding. Set it in your bootstrap config's `variables.staging` and `variables.production` (the production job passes it since CAD-0005) | variable in `staging`, `production` |
| `POLYPHONY_MCP_SERVER_NAME` | The name Cadence gives itself to MCP clients (`serverInfo.name`, D-367): 3 to 40 lower-case letters, digits or hyphens, starting with a letter. Give each environment its own (for example `<you>-staging` and `<you>`), so a client never mixes them up. The deploy checks the shape and requires it whenever it deploys Cadence. Set it in your bootstrap config's `variables.staging` and `variables.production` | variable in `staging`, `production` |
| `POLYPHONY_TONIC_FRAME` | What every Tonic answer says about whose profile it is (TON-0005): a JSON object with exactly `owner` (your name as answers give it), `about` (one sentence on what Tonic answers) and `source` (an `https` link to where the code lives), each judged by Tonic's own rules (`parseFrame`). Public text, yours to write, never in the repo. The deploy checks it with Tonic's rules and requires it only when a Worker it deploys holds `{{tonic-frame}}`; a refusal names the field and rule, never the value. Set it in your bootstrap config's `variables.staging` before Tonic deploys to staging, and in `variables.production` before production | variable in `staging`, `production` |
| `POLYPHONY_OVERTURE_SITE` | Overture's site config (FU-480, D-104): a JSON object of `description` (one line), `examples` (1 to 8 questions an agent can ask), `jurisdiction` (where you are, shown as written), `contact` (an `https` link, never an email address) and optional `links` (`[{"label","href"}]`), `hsts` (`on` or `off`, default `on`, D-262) and `showcase` (FU-753: the Home page's "Built here" section, an object of `heading`, `text`, optional `facts`, up to 6, each `{"value","label"}` (a value of at most 12 characters) or `{"count","label"}` with `count` one of `pull-requests` (merged into the deployed history), `rust-tests` (`#[test]` functions in `crates/`) or `decisions`, which the deploy fills from the commit it deploys, and optional `links`, up to 3, the first shown as the main action; left out, no section), each judged by Overture's own rules (`parseSiteConfig`). Public text, yours to write, never in the repo. The deploy requires it only when a Worker it deploys holds one of its placeholders; a refusal names the member, never the value. Set it in your bootstrap config's `variables.staging` and `variables.production` before Overture deploys there | variable in `staging`, `production` |
| `POLYPHONY_OVERTURE_CHAT` | The public chat's numbers (OVT-0007, D-06, D-83): a JSON object of `session_seconds` (60 to 86400), `limits` (`message_chars`, `history_turns`, `history_chars`, `tool_result_chars`, `tool_calls`, `output_tokens`, each in Overture's range), `caps` (exactly the callable models, each `{"requests","tokens"}` per day), `per_network` and `per_session` (each `{"limit","period"}`, `period` 10 or 60, for the chat's two Rate Limiting bindings), judged by Overture's own rules (`parseLimits`, `parseCaps`). Never in the repo. The deploy requires it only when a Worker it deploys holds one of its placeholders and adds the environment's Turnstile sitekey itself; a refusal names the member, never the value. Check your values first with `development/scripts/deploy/chat-config-check.sh`. Set it in your bootstrap config's `variables.staging` and `variables.production` (the bootstrap mirrors production's to `production-plan`) before the chat is wired | variable in `staging`, `production` |
| `POLYPHONY_FUGUE_CONFIG` | Fugue's own settings (FUG-0011, D-06, D-104): a JSON object of Fugue's config sections, holding what only you can say: `notes`, `readers` (the three lengths), `limits`, `moderation`, `flood`, `feed`, `retention`, `owner` (`date_skew_secs` only) and `frame` (`about`, one sentence on what Fugue answers, and `licence` with `url` and `notice`). Never in the repo. The deploy composes the rest and refuses the variable if it names any of it: the licence's `name` (`POLYPHONY_CONTENT_LICENCE`) and `requests` (`POLYPHONY_LICENCE_REQUEST_POINTER`), `frame.source` (`POLYPHONY_TONIC_FRAME`'s `source`), `readers.protected_names` (`POLYPHONY_OWNER_DISPLAY_NAME`, `POLYPHONY_SITE_NAME`), `readers.chat_subject`, and `owner.subject` (Fugue reads `POLYPHONY_OWNER_SUBJECT_ID` from its own `OWNER_SUBJECT_ID` var). The whole is judged by Fugue's own config loader before any Worker deploys; a refusal names the member, rule and source, never the value. The deploy requires it only when a Worker it deploys or prepares holds `{{fugue-config}}`. Check your values first with `development/scripts/deploy/fugue-config-check.sh`. Set it in your bootstrap config's `variables.staging` and `variables.production` (the bootstrap mirrors production's to `production-plan`) before Fugue's deploy wiring merges | variable in `staging`, `production` |
| `POLYPHONY_STATE_ROTATE_MODE` | `forward` or `back`, only while a staging state rotation runs (OPS-0009, D-317): which way `state-rotate.yml` re-encrypts staging's state. The bootstrap's `--rotate staging-state` sets it before each dispatch and deletes it at the end | variable in `staging` (only during a rotation) |

OpenTofu takes its hosts from the same variables: `infra-plan.sh` sets `TF_VAR_host` (and staging's `TF_VAR_production_host`) from `POLYPHONY_<ENV>_HOST` and refuses a `TF_VAR_host` set any other way (PLAT-0006). No `terraform.tfvars` names a host.

The repository variable `POLYPHONY_UPSTREAM_OWNER_NAMES` is the upstream project's, not yours to copy: it holds the upstream Owner's name, one part per line, so the gate's `owner-name` step can keep that name out of `crates/` and `edge/`. In your copy, set it to your own name's parts. If you leave it unset, the `owner-name` step fails your own pushes to `main` and your same-repository pull requests, because CI requires the check there; it reports itself skipped only on fork and Dependabot pull requests and on local runs.

## Secrets

Everything a machine can make, the bootstrap makes and writes into the GitHub Environments (built: INFRA-0004); `development/scripts/repo-settings/settings.json` holds the exact names each environment must have, and the weekly drift check fails on a missing or extra one. You bring only what it can't make: a short-lived Cloudflare token for the run, your account and zone ids, the agents' GitHub token, and the config file described in `development/runbooks/bootstrap.md` (the deploy config above, the Access emails and `GH_SETTINGS_READ_TOKEN`).

Each deploy job's names, from `development/scripts/deploy/lib/config.mjs`:

| Name | What it is | Held by |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | your Cloudflare account id (D-06) | `staging`, `production-plan`, `production`, `drift` |
| `TF_VAR_zone_id` | your zone's id | `staging`, `production-plan`, `production`, `drift` |
| `AWS_ENDPOINT_URL_S3` | your account's R2 endpoint, for OpenTofu's state | every job |
| `CLOUDFLARE_API_TOKEN` | the deploy token: `polyphony-deploy-staging` in `staging`, `polyphony-deploy-production` in `production` | `staging`, `production` |
| `CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION` | the read-only production plan token | `production-plan` |
| `CLOUDFLARE_API_TOKEN_READONLY` | the drift check's read-only token | `drift` |
| `TF_STATE_R2_ACCESS_KEY_ID`, `TF_STATE_R2_SECRET_ACCESS_KEY` | the environment's own root's read-write state credential | `staging`, `production` |
| `TF_STATE_R2_READONLY_ACCESS_KEY_ID`, `TF_STATE_R2_READONLY_SECRET_ACCESS_KEY` | the environment's own root's read-only state credential | `staging-live`, `production-plan` |
| `TF_STATE_PASSPHRASE` | the environment's own root's state passphrase (client-side encryption) | `staging`, `staging-live`, `production-plan`, `production` |
| `TF_STATE_PASSPHRASE_NEXT` | staging's next state passphrase, only while a rotation runs (OPS-0009, D-317): the bootstrap's `--rotate staging-state` writes it, `state-rotate.yml` re-encrypts the state to it, and the bootstrap deletes it once every copy holds it | `staging` (only during a rotation) |
| `SHARED_TF_STATE_R2_ACCESS_KEY_ID`, `SHARED_TF_STATE_R2_SECRET_ACCESS_KEY` | the shared root's read-write state credential | `production` |
| `SHARED_TF_STATE_R2_READONLY_ACCESS_KEY_ID`, `SHARED_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY` | the shared root's read-only state credential | `production-plan`, `drift` |
| `SHARED_TF_STATE_PASSPHRASE` | the shared root's state passphrase | `production-plan`, `production`, `drift` |
| `STAGING_TF_STATE_R2_READONLY_ACCESS_KEY_ID`, `STAGING_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY`, `STAGING_TF_STATE_PASSPHRASE` | staging's read-only state credential and passphrase | `drift` |
| `PRODUCTION_TF_STATE_R2_READONLY_ACCESS_KEY_ID`, `PRODUCTION_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY`, `PRODUCTION_TF_STATE_PASSPHRASE` | production's read-only state credential and passphrase | `drift` |
| `TF_VAR_access_owner_emails` | who staging's Access policy admits, a JSON list (INFRA-0005) | `staging`, `drift` |
| `TF_VAR_alert_emails` | who hears of every alert, a JSON list: staging's Access token expiry, and the account-wide spend and Workers error alerts (OPS-0004, D-305) | `staging`, `production-plan`, `production`, `drift` |
| `TF_VAR_budget_alert_limit` | the month's usage-based spend, in US dollars, at which the budget alert fires (OPS-0004) | `production-plan`, `production`, `drift` |
| `TF_VAR_cadence_mcp_rate_limit` | how many requests one address may make to Cadence's `/mcp` in 10 seconds at one Cloudflare data centre before the zone's rate limiting rule blocks it for 10 seconds (FU-635, D-365): a whole number; leave room for hosted MCP clients that send many people's requests from one address | `production-plan`, `production`, `drift` |
| `GH_SETTINGS_READ_TOKEN` | a read-only GitHub token for the settings drift check, made by you (GitHub can't mint one by API) | `drift` |
| `POLYPHONY_OWNER_TOTP_SECRET` | the environment's Owner TOTP secret, random, shown once by the bootstrap (D-34, D-374). Backup codes are not a secret here: you make them on Fermata's Grants page (D-355) | `staging`, `production` |
| `POLYPHONY_CLAIMS_SEED` | production's claims seed: 32 random bytes made once by the bootstrap and never shown, from which the deploy derives the claims pair Cadence signs with and every Motif verifies (D-388); `--rotate claims` replaces it | `production` |
| `POLYPHONY_RECOVERY_KEY` | GitHub's own key to the environment's backups (OPS-0005, D-397), made once by the bootstrap and never shown. Yours is separate: shown once, pasted back, stored nowhere | `staging`, `production` |
| `POLYPHONY_BACKUP_SIGNING_ROOT` | what the deploy derives each Worker's backup signing key from (D-397); it follows from your recovery key, so the bootstrap can make it again from that | `staging`, `production` |
| `POLYPHONY_BACKUP_RECIPIENTS`, `POLYPHONY_BACKUP_VERIFYING_KEYS` | the public halves: what backups are sealed to, and what their signatures are checked with (D-397). Made by the bootstrap; `drift` holds the second for each environment, as `STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS` and `PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS` | variables in `staging`, `production`, `production-plan` |
| `POLYPHONY_SUBJECT_PEPPER` | the environment's Subject pepper: 32 random bytes made once by the bootstrap and never shown; the deploy checks your Owner SubjectId against it (D-206) | `staging`, `production` |
| `POLYPHONY_REPERTOIRE_CONFIG` | Repertoire's Library config (REP-0007, D-104, D-347): a JSON object of `themes`, `security_themes`, `source_labels`, `evidence_hosts`, `private_terms` and the numbers (`shelf_expiry_days`, `max_open_proposals`, `max_import_batch`, `approval_expiry_minutes`). A **secret**, not a variable: the private terms are words the shareable net refuses and must never show, so the deploy masks each term on its own and puts the config into Repertoire's Worker as a secret. Never in the repo. The deploy composes `content_licence` from `POLYPHONY_CONTENT_LICENCE` and refuses the secret if it names it; the whole is judged by Repertoire's own loader before any Worker deploys, and staging's must hold the Themes and Source labels of staging's seed (`development/live/repertoire/staging-seed/config.json`). A refusal names the member and rule, never a value. Needed only by a run that deploys Repertoire. Don't paste it into GitHub: set it from a file on your machine with `development/scripts/deploy/repertoire-config-set.sh staging <file>` (`--check` judges only). Production's comes with REP-0010 | secret in `staging` |

The repository also needs the variable `POLYPHONY_AGENT_LOGIN` (the agents' GitHub account, D-172) if agents work in it.

## OpenTofu

Three roots under `infra/roots/` (built: INFRA-0002, INFRA-0005). Run them only through `development/scripts/infra/` (`infra/README.md`). Where each root variable comes from:

| Root variable | Root | Where it comes from |
| --- | --- | --- |
| `environment` | staging, production | `terraform.tfvars` (the same for every Owner) |
| `storage` | staging, production | `terraform.tfvars` (each component's storage; the same for every Owner) |
| `host` | staging, production | the deploy config's `POLYPHONY_<ENV>_HOST`, as `TF_VAR_host` (set by `infra-plan.sh`) |
| `production_host` | staging | the deploy config's `POLYPHONY_PRODUCTION_HOST`, as `TF_VAR_production_host` |
| `account_id` | all three | `TF_VAR_account_id`, mapped from `CLOUDFLARE_ACCOUNT_ID` |
| `zone_id` | staging, production | `TF_VAR_zone_id` (a secret) |
| `state_passphrase` | all three | `TF_VAR_state_passphrase`, mapped from the root's passphrase secret |
| `access_owner_emails` | staging | `TF_VAR_access_owner_emails` (a secret) |
| `alert_emails` | staging, shared | `TF_VAR_alert_emails` (a secret; required, at least one address) |
| `budget_alert_limit` | shared | `TF_VAR_budget_alert_limit` (a secret) |
| `cadence_mcp_rate_limit` | production | `TF_VAR_cadence_mcp_rate_limit` (a secret) |
| `access_expiry_warning_days`, `access_agent_expiry_warning_days`, `access_disabled_tokens`, `access_secret_versions`, `access_previous_secret_expires_at`, `access_generations` | staging | `terraform.tfvars`, edited only by `access-rotate.sh` through a pull request (`development/runbooks/staging-access.md`) |

## Generated secrets

Worker secrets the deploy makes itself and never shows, per Worker, from `development/scripts/deploy/secrets.json` (built: INFRA-0004, `deploy/lib/generated.mjs`; the Workers that use them come with their stories):

- **Claim signing keys** (D-04): an Ed25519 pair per environment, the private key to Cadence and the public key to each Motif (comes with CAD-0002). Staging's pair is derived from staging's state passphrase and written to Cadence and every deployed Motif whenever a staging run changes any of them, so a Motif that joins later gets the same public key (D-328, TON-0005); production's is random, made once.
- **The Subject pepper** (D-11, D-206): not made by the deploy. The bootstrap makes it once per environment (`POLYPHONY_SUBJECT_PEPPER`, above), and the deploy puts it into Fermata's Worker secret through the `subject-pepper` kind (comes with FER-0001, FU-367). A manifest row that would make a Subject pepper is refused.
- **The Owner's email for Fermata** (FER-0004): not made either. The deploy puts `POLYPHONY_OWNER_EMAIL` (above, already checked against the pepper and your SubjectId) into Fermata's `OWNER_EMAIL` through the `owner-email` kind.
- **Tonic's signing pair** (TON-0007, D-351): an Ed25519 pair per environment, random, made once, the private key as Tonic's `TONIC_SIGNING_KEY` and the public key as its `PUBLISH_VERIFYING_KEYS`. Tonic signs the Profile versions you publish through its Owner Tools with it.
- **The Owner TOTP seal key** (D-374): Fermata's `OWNER_TOTP_KEY`, 32 random bytes made once by the deploy, under which Fermata seals (AES-256-GCM) the Owner's TOTP secret after a re-enrolment on the Grants page (FER-0012). If it is deleted or replaced, a re-enrolled secret can't be read: Fermata fails closed and refuses Private scopes until the bootstrap reset (D-374 rule 4) puts a new deploy secret that outranks it.
- **The backup-code pepper** (D-142, D-353): Fermata's `OWNER_BACKUP_PEPPER`, a second random pepper under which Fermata stores the Owner's backup codes as keyed hashes, made by the deploy (FER-0008).
- **Backup signing keys** (OPS-0005, D-397): Fermata's, Tonic's, Fugue's and Repertoire's `BACKUP_SIGNING_KEY`, an Ed25519 key each, derived from `POLYPHONY_BACKUP_SIGNING_ROOT` (above), so a run that changes nothing puts nothing.
- **The Owner TOTP secret**: each environment's is the bootstrap's (above), random, shown once; staging's is no longer derived from its state passphrase (FER-0012, D-374). In both, backup codes are made on Fermata's Grants page (D-355).

A secret already present is never replaced by a deploy; rotating one is `bootstrap.sh --rotate` or OPS-0007's.

## Content sources and samples

What your site says is yours to write; the repo holds only synthetic samples and templates (D-06, D-104).

| What | Sample or template in the repo | Status |
| --- | --- | --- |
| Antiphon's vocabulary (the categories and questions visitors are asked) | `development/samples/antiphon-vocabulary.json` | built (ANT-0001); deployed with ANT-0003 |
| Tonic's Profile document (what agents may say about you) | a synthetic, invented person (TON-0001), which Tonic refuses to store outside local runs | built (TON-0007): with an Owner Grant that holds `tonic:write` ([signing in as the Owner](runbooks/owner-sign-in.md)), write it through Tonic's Owner Tools (`tonic.draft_profile`, read the diff, then `tonic.publish_profile`), once per environment; nothing to fill in here |
| Fugue's posts and notes | `development/templates/posts-content/` | comes with FUG-0004 |
| Arpeggio's boards | none: you make them through its Owner tools | comes with ARP-0004 |
| Overture's site config (description, Server Card, `/llms.txt`, the chat prompt's Owner part, robots and AI-training lines) | a neutral sample | comes with OVT-0001, OVT-0002, OVT-0005 (FU-201) |
| Each Motif's `about` text and `source` repository URL | from config, with the licence-request pointer | Fugue built (FUG-0001); Arpeggio, Antiphon and Tonic come with ARP-0003, ANT-0003, TON-0001 (FU-202) |
| Cadence's and Fermata's Owner-facing text (server name, consent page, sign-in email, alerts) | from config | comes with CAD-0003, FER-0003, FER-0005, FER-0007 (FU-208) |

Your own content is never committed here: Tonic's Profile lives in Tonic's own storage, written through its Owner Tools; posts live in your private storage or a private repository and are published with Fugue's publish command.
