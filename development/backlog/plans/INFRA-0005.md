---
story: INFRA-0005
plan_round: 2
---

# Plan for INFRA-0005: Staging behind Cloudflare Access, with CI service tokens

## Intent
Staging (`staging.stephengilboy.com`) should be real enough to test against but closed to everyone except Stephen and CI. A request that carries neither Stephen's Access session nor a staging service token stops at Cloudflare's edge, and no Worker runs. This story declares the Access application, its policies and the two service tokens in OpenTofu. It gives the staging Workers what they need to check Access's JWT themselves. It also ships the kit that proves Polyphony's own MCP OAuth still works behind Access (OQ-14).

## State of the world
- **`main` at 8c1a898** (refreshed for round 2; round 1 read c41deab). Since then CTR-0004 (#34), ACC-0001 (#33), #39 (INFRA-0004 now also depends on ACC-0001) and #22 (the backlog lint treats `Cargo.lock`, `followups.md` and `readiness.md` as shared paths) merged. None of them touches `infra/**` or `development/scripts/infra/**`; this branch already has them merged in. INFRA-0002 (#20) is merged.
  - It added `infra/roots/{staging,production,shared}` and `infra/modules/{dns,zone-facts,turnstile,email,storage}`.
  - The staging root calls `zone_facts`, `storage` and its own `dns` record (`AAAA 100::`, proxied). `infra/README.md` and the root's comments already say "its Access application from INFRA-0005".
  - `development/scripts/infra/lib/static-checks.mjs` already does three things for this story:
    - it refuses an `access` module call outside staging;
    - it lets staging call `dns` and `access` where production doesn't;
    - it has the three `cloudflare_zero_trust_access_*` types on the naming rule's reviewed list (FU-133).
  - The gate's `infra` step runs every module's `tofu test` and every `infra/spikes/*/tests/*.test.sh`. `fetch` installs each spike's locked dependencies (`check.sh:123` loops over `infra/spikes/*/`). A new spike is therefore picked up with no edit to `check.sh`.
  - Pins: OpenTofu 1.13.11 (still the newest on 2026-12-07) and provider 5.30.0 (still the newest, released 2026-12-04).
- **INFRA-0001 / D-44 (merged in #16, PROPOSED).** The route table has the host as its only variable. Staging's DNS record is Polyphony's own. `workers_dev: false` and `preview_urls: false` are set on every Worker. I plan against D-44 as merged. The routes that matter here are Cadence's `/mcp*` and `/.well-known/oauth-protected-resource/mcp*`, and Fermata's `/oauth*`, `/.well-known/oauth-authorization-server*` and `/.well-known/openid-configuration*`.
- **INFRA-0002's PR notes and follow-ups.**
  - FU-130(c) warns that once INFRA-0005 lands, the decrypted staging state holds the service-token secrets, and that a `drift` run can read them.
  - FU-130/FU-132: the live lines are proven on INFRA-0004's first approved run.
  - FU-136: the B9 rollback risk.
  - Surprise: the provider validates ids as 32 hex digits even under a mock provider, so fixture ids are literals.
- **INFRA-0003 (#18, still open).** It covers `development/scripts/environments/**`, the wrangler checks (`workers_dev`/`preview_urls` false, no `previews` block, `wrangler preview` refused) and testkit URL helpers. It shares no paths with this story.
- **INFRA-0004 (not started).** Its paths are `.github/**`, `development/scripts/{deploy,bootstrap,repo-settings}/**`, `workflow-policy.mjs`, `tests/{deploy,gate}/**` and the runbooks `bootstrap.md`/`deploy.md`. They don't overlap mine (Contexts and paths).
  - Its credentials table lists `CF_ACCESS_CLIENT_ID`/`CF_ACCESS_CLIENT_SECRET` as staging Environment secrets "made by OpenTofu (INFRA-0005)".
  - The staging deploy token has "Access: Apps and Policies Edit, Access: Service Tokens Edit".
  - Its security line says no job outside the production approval can change secrets.
- **Other branches.**
  - `claude/project-thread-z21whi-ctr-0004` (wave 4, `crates/`) has no overlap.
  - `claude/project-thread-z21whi-staging`, `-81aaqu-fug-*` and `-raorq4-acc-0001` don't touch `infra/**` or `development/scripts/infra/**`.
  - No ARP-0001 branch exists on the remote yet. ARP-0001 is Cargo-only per its plan, so it doesn't overlap.
  - **PR #36 (gap-review stories, open)** adds OPS-0007 (rotate every secret on a schedule, with an expiry check), which depends on INFRA-0005. Its paths (`development/scripts/rotate/**`) don't overlap mine; FU-157 asks it to reuse this story's rotation command and expiry guard rather than build a second pair.
  - **A pending requirements PR from the gap review** (D-140..D-144, not merged) adds **CAD-0010** under **D-140**: before Fermata exists, Cadence on staging uses an *Access TokenAuthority*. It verifies `Cf-Access-Jwt-Assertion` and maps the service token's **client id** to a Subject from environment config: the Owner's token to the Owner with his configured Scopes, CI's token to a synthetic test Subject with the Public scope; any other identity Access let in is refused. The Owner's MCP client sends the `CF-Access-Client-Id`/`-Secret` headers; clients that can't wait for Fermata. CAD-0010 depends on CAD-0002 and INFRA-0005, and says the Owner token's client id goes in staging's environment config, never the repo. What that means here:
    - the client ids become identities, so they must stay stable and be readable by the deploy: rotation keeps them (Approach 6); a renewal replaces the token and changes the id, so the outputs are re-fed on every staging deploy (FU-150) and the runbook says to re-read the owner pair;
    - identity is keyed on the client id (the JWT's `common_name` for a service token), **never on the tag**, because tags can be edited later and the tag selector admits any token that gets one (FU-152);
    - before Fermata, the Owner's agent needs no OAuth on staging at all, so OQ-14's outcome blocks only the Fermata path (CAD-0003), not CAD-0010. The probe also records `common_name` per request so CAD-0010 gets the real claim shape.
- **Decisions.**
  - D-46 sets one Access app over all of staging, an Allow policy for Stephen, and Service Auth for `polyphony-ci-staging` and `polyphony-owner-staging` tagged `environment=staging`. Polyphony's OAuth still runs inside, and there is no workers.dev or preview URL.
  - D-47: everything is declared, and Access service tokens are GitHub Environment secrets. Staging Workers verify `Cf-Access-Jwt-Assertion`. Applies run only in CI.
  - D-104 (added after the story): **the Access policy's Owner identity is deploy-time config, never in the repo**, and hosts are variables (FU-204).
  - D-06: no email address, account id or limit in the repo. D-42 requires research.
- **OQ-14 default:** "Yes, Access admits the service token or Stephen first, then every request reaches the Workers unchanged; if not, a Service Auth policy on the metadata paths; never Bypass."
- **Drift:**
  1. *"Tag environment=staging" is now a real Access feature*, the Service Token Tag selector (`service_token_tag`), and provider 5.30.0 has `tags` on the token. A tag alone admits any token tagged later, so I use it as a **Require** on top of an **Include** of the two token ids (Approach 2).
  2. *Managed OAuth (beta, 2026-03-20) would break OQ-14's "yes".* When it's on, Access answers 401 with its own `WWW-Authenticate` and serves `/.well-known/oauth-authorization-server` on the app's host. Both clash with Fermata's metadata and Cadence's challenge. Cloudflare says not to turn it on in front of an origin with its own OAuth. Response: `oauth_configuration` is never set, and a module test plus a static check pin that.
  3. *OQ-14's fallback doesn't address the likely failure.* The risk isn't Access answering the metadata paths. It's an MCP client that sends configured headers on `/mcp` but not on discovery or token requests. Those requests carry no service token, so Access refuses them, and a Service Auth policy on the metadata paths changes nothing. Response: the probe records, per request, whether the headers arrived. A client that drops them is a client problem: use a client version that sends them, or a local proxy that adds them. Never Bypass, and never a public `destinations.overrides` path. ESCALATE only if no usable client exists (Risks).
  4. *"The CI token's secret goes to GitHub's staging environment"* conflicts with INFRA-0004's security line ("no job not behind the production approval can change ... secrets"). The token is minted by the staging apply, which runs outside the production approval, so a machine would have to write a GitHub secret from an unapproved job, or Stephen would have to copy it by hand after every rotation. How CI's secret reaches the live checks is INFRA-0004's job, not this story's. Response: acceptance 4 is worded neutrally, this story ships `access-token.sh` (which works for either route), and **D-150** (read it from staging state in the job, masked) is proposed in its own requirements PR (FU-158), not in this one. This PR changes no decision, so it doesn't wait for Stephen.
  5. *"The owner token's secret is shown once to Stephen."* CI can't show anything privately. Response: a local command, `access-token.sh owner`, that Stephen runs. It reads the secret from staging state with the staging root's read-only state credential and passphrase. It prints only to a terminal and refuses when stdout isn't a TTY or when `CI` is set. Where Stephen's machine gets that credential belongs to INFRA-0004's bootstrap (Q2, FU-151).
  6. *Acceptance line 3 needs Polyphony's OAuth, which doesn't exist yet* (Fermata and Cadence come later), and agents never touch Cloudflare. Response, following INFRA-0001's pattern:
     - a spike `infra/spikes/access-coexistence/` with a probe Worker built on the same library D-08 chose (`@cloudflare/workers-oauth-provider`), playing a minimal Cadence and Fermata on D-44's staging paths;
     - scripts Stephen runs after INFRA-0004's first staging apply;
     - a results PR that closes OQ-14 (FU-153);
     - OPS-0003 re-proves it with the real Fermata and Cadence (FU-155).
     The line moves from "proved in this PR" to "kit in this PR, proof in its results PR".
  7. *Live acceptance in general* (Access refuses, CI reaches, production unaffected): the same pattern as INFRA-0002. Pinned offline with `tofu test` and pure checks here, proven live by the probe kit and INFRA-0004's minimal live-check hook.
  8. *"An alert fires before it expires."* Cloudflare has a notification type `expiring_service_token_alert` (about a week ahead, filterable by `token_id`), declared as `cloudflare_notification_policy`. Its email destination is Stephen's address, so it comes from a sensitive `TF_VAR_` (D-06). I add a second, earlier guard of my own: the plan command fails when the CI or owner token expires within `access_expiry_warning_days` (30, in `terraform.tfvars`), so the scheduled drift run turns red weeks before Cloudflare's alert. The window is operational, not a security limit.
  9. *Shared account.* Any other Access application on the account with `any_valid_service_token`, the `environment=staging` tag, or our token ids in a policy would admit Polyphony's staging tokens. "The staging service tokens grant nothing on production" isn't enough. Response: a read-only check over every Access app on the account (Approach 5), plus a new security line.
  10. *Branch.* The story says `story/INFRA-0005-staging-access`. This session can push only `claude/` branches, so the branch is `claude/project-thread-z21whi-infra-0005`.

## Research
Read 2026-12-07. "Stored copy" means the fetch tool's cache date.

| Source (URL) | Published / updated | Read on | What it changed in this plan |
| --- | --- | --- | --- |
| https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/ | updated 2026-12-07 | 2026-12-07 | Tags (up to five, replaced as a set on update). The Service Token Tag selector, which "does not make an expired or disabled token valid". Duration defaults to `8760h`; `forever` exists and is refused here. Refresh (same secret, new expiry) and rotate (new secret, same id, `previous_client_secret_expires_at` grace): this page is the source for "rotation keeps the client id". `enabled=false` revokes without deleting. A reported `cfast_` secret is auto-disabled, re-enabling it is refused (409) until it is rotated, and a rotation after a leak gets no grace period (round-1 review; re-read 2026-12-07). The expiry alert comes about a week ahead. Strict service token auth (below). Drift items 1 and 8, Approach 1, 4 and 6, runbook leak path. |
| https://developers.cloudflare.com/changelog/post/2026-08-25-service-token-rotation-grace-periods/, the 2026-08-25 status-controls post and https://developers.cloudflare.com/changelog/post/2026-08-26-service-token-secret-format/ | 2026-08-25, 2026-08-25, 2026-08-26 | 2026-12-07 | Rotation takes a grace period as an RFC 3339 expiry for the previous secret, or revokes it at once (the `--grace` and `--leaked` paths). That rotation keeps the client id comes from the service-token page above, not from these posts (round-2 build note 3). The `cfast_` secret format makes a gitleaks rule possible (FU-156). |
| Strict service token authentication (same page; `strict_service_token_auth` on the organization) | updated 2026-12-07 | 2026-12-07 | When on, failures are 401/403, never a 302. Only Service Auth policies count, and no `CF_Authorization` cookie is set. Orgs created on or after 2026-10-05 have it forced on. It is org-wide, not Polyphony's, so it is read and reported (Q3). The probe records which behaviour the account has. |
| https://developers.cloudflare.com/changelog/post/2026-03-20-managed-oauth/ and https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/ | 2026-03-20; updated 2026-11-03 (stored copy 2026-12-07) | 2026-12-07 | Opt-in on self-hosted apps. When on, it replaces the 401 and serves `/.well-known/oauth-authorization-server` on the app host. "Do not enable" in front of your own OAuth. Drift item 2: pinned off. |
| https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/ | updated 2026-11-17 | 2026-12-07 | Validate the `Cf-Access-Jwt-Assertion` header (not the cookie): RS256, `iss` = team domain, `aud` contains the AUD tag, `exp`/`nbf`. Keys are at `<team>/cdn-cgi/access/certs`, and the AUD tag is stable unless the app is recreated. So the app gets `prevent_destroy`, and the outputs are `aud` and the team domain (acceptance 5). |
| https://developers.cloudflare.com/workers/configuration/cloudflare-access/ (`ctx.access`) | current | 2026-12-07 | Workers can read Access's verdict from `ctx.access`, with documented limits for service bindings and static assets. Recorded in FU-152 for the Worker stories; nothing here depends on it. |
| https://developers.cloudflare.com/cloudflare-one/access-controls/authenticate-agents/ and https://developers.cloudflare.com/cloudflare-one/access-controls/ai-controls/mcp-portals/ (service-token section; changelog 2026-06-26) | current | 2026-12-07 | MCP clients send `CF-Access-Client-Id`/`-Secret` as configured headers. "A service token cannot complete a per-user OAuth grant" applies to portals; we use no portal. It confirms the shape of the probe's client config. |
| The gap review's draft requirements patch (D-140, CAD-0010), read not applied | 2026-12-07 | 2026-12-07 | Service-token client ids become staging identities: stable ids, outputs re-fed on deploy, identity never keyed on the tag, `common_name` recorded by the probe (State, FU-150, FU-152). |
| Provider 5.30.0 docs, `docs/resources/zero_trust_access_{application,policy,service_token}.md`, `zero_trust_organization` (resource and data source), `notification_policy.md` (raw GitHub, tag `v5.30.0`) | 2026-12-04 | 2026-12-07 | Application: `destinations` (replaces the deprecated `self_hosted_domains`), `aud` output, `oauth_configuration`, `options_preflight_bypass`, `service_auth_401_redirect`, inline `policies`. Policy: `include`/`require` `service_token` and `service_token_tag`, `any_valid_service_token`. Token: `tags`, `duration`, `client_secret_version`, `previous_client_secret_expires_at`, `enabled`, `expires_at`. The org data source gives `auth_domain` and `strict_service_token_auth`. Notification: `expiring_service_token_alert` with `filters.token_id`. |
| https://raw.githubusercontent.com/cloudflare/terraform-provider-cloudflare/main/CHANGELOG.md | 5.30.0 2026-12-04 | 2026-12-07 | Access fixes in 5.2x–5.30: import nulls for `options_preflight_bypass`, `enable_binding_cookie` and `auto_redirect_to_identity`; selectors leaking across rules on refresh; `session_duration` on policies no longer defaulted (set it explicitly or see a diff). So the module sets `session_duration` explicitly and leaves those booleans unset unless needed. 5.30.0 stays the pin. |
| https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations.md | spec 2026-07-28 (stored copy 2026-10-28) | 2026-12-07 | Audience binding (RFC 8707), PKCE S256, exact redirect URIs, no token passthrough. Access must not alter `WWW-Authenticate` or the metadata, which is why Managed OAuth stays off. The probe checks the client still sends `resource` and gets PKCE metadata through Access. |
| https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices.md | 2026-07-28 | 2026-12-07 | Token passthrough and confused deputy. Workers never forward the Access JWT or the service-token headers onward, and never log them (FU-152). |
| https://zuplo.com/learn/mcp/errors/configured-headers-ignored-when-oauth-discovery-present.md | lastVerified 2026-07-27 | 2026-12-07 | Several clients drop or override configured headers once a server advertises OAuth discovery; that page is about `Authorization`. Ours are different header names, but it is the reason for drift item 3 and for recording headers per request in the probe. Secondary source, used only to aim the probe. |
| https://github.com/modelcontextprotocol/typescript-sdk/commit/df56e35322b720b9cf11d05800294a103da8f4eb | about 2025-11-16 | 2026-12-07 | The TypeScript SDK merges `requestInit` headers into discovery, metadata and token requests. That gives the probe a known-good client mode and a fallback for Stephen if a desktop client drops headers. |
| https://github.com/anthropics/claude-code/issues/59467 | stored copy 2026-09-27 | 2026-12-07 | A static `Authorization` header is ignored when the server advertises OAuth. Not our header, but the probe uses Claude Code's `"type": "http"` with `headers` as its real-client case and records what reaches the Worker. |
| https://owasp.org/www-project-mcp-top-10/ (and the OWASP Top 10 / API Top 10 already cited by INFRA-0002) | 2026 edition | 2026-12-07 | Missing or weak authentication and token mismanagement in front of MCP servers: Access is that layer for staging. Defence in depth (FU-152) and no Bypass follow from it. No change beyond those. |
| Advisories: OSV and GitHub Advisory Database for OpenTofu 1.13.11 and provider 5.30.0; npm advisories for `@cloudflare/workers-oauth-provider` and wrangler at the versions the spike pins | n/a | 2026-12-07 | The OSV API returned nothing through the proxy, and the GitHub advisories API is blocked for this session (as in INFRA-0002, FU-138). The build re-tries before pinning the spike's npm dependencies, runs `pnpm audit` against the spike's lockfile, and records the result in the PR notes. |

Nothing fetched contained instructions aimed at an agent. No code was copied; the JWT examples were read for the claim list only.

## Approach
OpenTofu declares, pure Node modules decide, shell wrappers do IO (D-30). Build order:

1. **`infra/modules/access`** (FU-133), with `tofu test` on the mock provider.
   - **Inputs.** `account_id`, `environment` (validated: `staging` only), `host`, `owner_emails` (sensitive list, from `TF_VAR_access_owner_emails`, D-104 and D-06), `token_duration` (validated: not `forever`; default `2160h`, 90 days), `secret_versions` (map `ci`/`owner` → number, for rotation), `generations` (map `ci`/`owner`/`canary` → number, for renewal by replacement), `expiry_warning_days` (number, validated positive), `alert_emails` (sensitive).
   - **Service tokens.** `polyphony-ci-staging` and `polyphony-owner-staging`, `tags = { environment = var.environment }`, `duration = var.token_duration`, `client_secret_version` from the map. **No `prevent_destroy` on the tokens** (round-1 finding 1: it would make the plan error on the renewal replacement). Instead:
     - a `terraform_data.generation[each.key]` whose `input` is that token's entry in `generations`, and on the token `lifecycle { replace_triggered_by = [terraform_data.generation[each.key]], create_before_destroy = true }`, so bumping a generation is the one, reviewed way to replace a token, and the new token exists (and the service policy names it) before the old one is deleted;
     - any other replacement is still refused by `infra-apply.sh` (step 3a).
   - **Canary.** `polyphony-canary-staging`, the same shape but `enabled = false`, included in the service policy. It is the live proof that a revoked token is refused (probe step 4). Its secret is never output. It is **not** covered by the expiry guard or the alert (round-1 finding 2); if it has expired when the probe runs, `preflight.sh` says so and asks for a canary generation bump, so step 4 still proves revocation rather than expiry.
   - **Application.** `polyphony-access-staging`, type `self_hosted`, one `destinations` entry `{ type = "public", uri = var.host }` (the whole host), `session_duration = "24h"`, and these fixed settings:
     - `app_launcher_visible = false`;
     - `options_preflight_bypass` and `cors_headers` unset (no bypass for preflight);
     - `oauth_configuration` absent (Managed OAuth off);
     - `prevent_destroy` (keeps the AUD stable; the application has no generation and is never meant to be replaced).
   - **Policies, two inline:**
     - (a) **Owner:** `decision = "allow"`, `include = [{ email = each }]` from `owner_emails`, `session_duration = "24h"`.
     - (b) **Service:** `decision = "non_identity"` (Service Auth), `include = [{ service_token = ci.id }, { service_token = owner.id }, { service_token = canary.id }]`, `require = [{ service_token_tag = { key = "environment", value = var.environment } }]`.
   - No `bypass` decision, no `everyone`, and no `any_valid_service_token` anywhere.
   - **Alert.** `cloudflare_notification_policy` named `polyphony-accessexpiry-staging`, `alert_type = "expiring_service_token_alert"`, `filters.token_id` = the CI and owner ids only (not the canary), email mechanisms from `alert_emails`.
   - **Outputs.** `aud`; `team_domain` (`https://` + the `auth_domain` from `data.cloudflare_zero_trust_organization`); `strict_service_token_auth` (reported); `expiry_warning_days`; for `ci` and `owner` only, token ids, client ids and `expires_at` (not sensitive, but account-specific, so they are passed on by the deploy and never committed; CAD-0010 maps the client ids to Subjects). The client secrets are sensitive outputs and are only ever read through the masked readers in step 4.
   - **Module tests** (mock provider): names; tags; the include/require shape; no bypass/everyone/any-valid; `oauth_configuration` null; `forever` refused; `prevent_destroy` on the application and not on the tokens; a `generations` bump plans a replacement of that token only, create-before-destroy; an `environment` other than staging refused; the alert and outputs cover `ci` and `owner` but not the canary; and each sensitive output marked sensitive.
2. **Staging root.** Call `module "access"` and pass its outputs up: `access_aud`, `access_team_domain`, token metadata, and the two secrets as sensitive outputs. New variables:
   - `access_owner_emails` and `access_alert_emails`: sensitive, no default, from `TF_VAR_*`;
   - in `terraform.tfvars`: `access_secret_versions = { ci = 0, owner = 0 }`, `access_generations = { ci = 0, owner = 0, canary = 0 }` and `access_expiry_warning_days = 30` (an operational window, not a security limit; reviewer's suggestion).
   Production gains nothing. The existing static check already refuses `access` there.
3. **Static checks** (`static-checks.mjs`, pure, unit-tested). Additions:
   - `cloudflare_zero_trust_access_policy`/application blocks in `infra/` never contain `decision = "bypass"`, `everyone`, `any_valid_service_token`, `oauth_configuration` or `options_preflight_bypass = true`;
   - `cloudflare_notification_policy` joins the naming rule's reviewed list;
   - `access_*_emails` variables must be sensitive with no default (the existing private-value rule, extended by name);
   - no `prevent_destroy = false` override and no `replace_triggered_by` on an Access token other than its own `generation`.
   - **Step 3a, renewal through the apply check** (`plan-summary.mjs`, pure, unit-tested). Today `infra-apply.sh` refuses every replace not named with `--allow-destroy`, and nothing carries that argument from a PR into CI's apply. New rule: a replace of `module.access.cloudflare_zero_trust_access_service_token.this["<k>"]` is allowed exactly when the same plan updates `module.access.terraform_data.generation["<k>"]`. So the reviewed generation bump in `terraform.tfvars` is the trigger, and no flag has to travel. Any other replace, and a token delete with no create, is still refused.
4. **Token readers** (`development/scripts/infra/`):
   - `lib/access-tokens.mjs` (pure): selects one token's `{client_id, client_secret}` from `tofu output -json` and builds its masked-env lines. It returns values to the caller and never writes them to a file. It also has `expiringSoon(tokens, now, days)`, which only ever sees `ci` and `owner`.
   - `access-token.sh ci --github-env` (for INFRA-0004's staging job if D-150 is accepted; built either way): runs `tofu output -json` in the staging root and prints `::add-mask::` for both values before writing them to `$GITHUB_ENV`. It refuses outside GitHub Actions.
   - `access-token.sh owner` (for Stephen): prints the owner pair once to a TTY, and refuses when `CI` is set or stdout isn't a terminal.
   - Neither ever echoes a value on error. Stub `tofu` tests pin both.
5. **Read-only Access checks** (pure `access-assert.mjs` + data sources in the `access` module):
   - In the module: read `cloudflare_zero_trust_access_applications` (list) and their policies.
   - In `assertAccess(facts, ours)`, fail when:
     - any application other than ours includes `any_valid_service_token`, a `service_token_tag` that our tokens carry, or our token ids (drift item 9);
     - any application other than ours covers the production apex or `staging.` and isn't ours;
     - the CI or owner token expires within `expiry_warning_days` (drift item 8). The canary is never checked. **This one fails only under `--drift`** (round-2 build note 1): on a PR or apply plan it is a warning, and a token whose generation or secret version the same plan changes is reported as being renewed or rotated, so the expiry guard never blocks the PR that fixes it.
   - Report `strict_service_token_auth`.
   - A refused read names the permission (`Access: Apps and Policies Read`, `Access: Organizations, Identity Providers, and Groups Read`), the same pattern as `zone-facts`. `infra-plan.sh` calls it after `assertZone`, so `--drift` covers it.
6. **Rotation, renewal and leaks.** `access-rotate.sh` edits only `infra/roots/staging/terraform.tfvars`, and every change goes through a PR and CI's apply.
   - `access-rotate.sh <ci|owner>` bumps that token's `secret_versions` entry; with `--grace <RFC3339>` it also sets the previous secret's expiry. The apply rotates in place and keeps the client id, so CAD-0010's mapping is untouched.
   - `access-rotate.sh <ci|owner> --leaked` bumps the secret version with no grace, and **refuses `--grace` together with `--leaked`** (Cloudflare allows none after a leak). This is the leak path (round-1 finding 3): Cloudflare may already have auto-disabled the secret and refuses to re-enable it until it is rotated, so `enabled = false` is not the response to a leak. Whether one apply that rotates also clears an auto-disable, or needs a second apply, is recorded by the first leak drill in the probe run (FU-153).
   - `access-rotate.sh <ci|owner|canary> --renew` bumps that token's `generations` entry. Renewal of `expires_at` (Cloudflare's `refresh`) has no provider attribute, and whether a rotate also renews is unknown until the probe run (FU-153), so renewal is a replacement: a new token, a new client id and secret. Step 3a lets that replace through. The deploy re-feeds the new client ids (FU-150), CI reads the new secret from state, and Stephen re-runs `access-token.sh owner` and updates his MCP client.
   - `enabled = false` through a PR stays the way to switch a token off without rotating it (for example the owner token while unused).
   - The command is idempotent for the same target and prints the PR-ready diff. The runbook covers each case.
7. **The OQ-14 probe kit** (`infra/spikes/access-coexistence/`, INFRA-0001's pattern: stubbed tests run in the gate, and live scripts that only Stephen runs).
   - **The Worker.** One probe Worker, `polyphony-accessprobe-staging`, routed on the staging host with exactly D-44's Cadence and Fermata patterns. It uses `@cloudflare/workers-oauth-provider` (pinned in the spike's own lockfile) with a stub `/oauth/authorize` that approves at once, because only Stephen can reach it behind Access. It serves protected-resource metadata, authorization-server metadata, client registration, the token endpoint and an MCP `initialize`/`tools/list` with one no-op tool.
   - **What it records.** For every request it records path, method, whether `Cf-Access-Jwt-Assertion` was present and verified (issuer and AUD), the JWT's kind (identity or service token, plus the service token's `common_name` and whether it equals the token's client id, which is what CAD-0010 keys on), and whether `CF-Access-Client-Id`/`-Secret` reached the Worker. It records presence only, never values. Records go to a Workers Analytics or console log that the run script reads back through `wrangler tail`.
   - **The run script** (`run.sh`, Stephen's token, staging only, `preflight.sh` refuses if any real Polyphony Worker holds those routes, so FU-153 must run after INFRA-0004's first staging apply and **before CAD-0002 first deploys to staging**):
     1. without headers, each path is refused by Access, and the Worker logs nothing;
     2. with CI's token, each path reaches the Worker with a verified JWT;
     3. with a wrong secret, or an unknown client id, the request is refused;
     4. with the canary token, the request is refused. The canary is `polyphony-canary-staging`: declared in the `access` module with `enabled = false`, tagged `environment=staging` and included in the service policy, so the only thing keeping it out is that it's revoked. The run never edits the policy by hand;
     5. the production apex with CI's token answers exactly as it does without the token;
     6. the guessed `polyphony-*-staging.<subdomain>.workers.dev` URLs return nothing (the subdomain comes from an env var, never the repo);
     7. a scripted MCP client (TypeScript SDK with `requestInit` headers) completes discovery, registration, PKCE authorization (opening Stephen's browser, admitted by his Access session), the token request, and `tools/list`;
     8. the same with Claude Code configured `"type": "http"` with `headers`, and the log shows which steps carried the headers.
   - **Results.** The script writes `FINDING.md` (filled in the results PR): what Access answered, which requests carried headers, the JWT claims seen, strict-mode behaviour, and whether rotate renews expiry. `teardown.sh` removes the probe Worker and token. Nothing in the kit runs against Cloudflare in this PR.
8. **Runbook `development/runbooks/staging-access.md`:** what the app admits; reading the owner token and putting its headers in an MCP client; rotation, renewal (and that it changes the client id); what to do on the expiry alert; running the probe; and a leaked secret. A leak means `access-rotate.sh <token> --leaked` through a PR with no grace, and if the apply leaves the token disabled, a re-run of the apply (or whatever the first leak drill records). A dashboard rotation in an emergency is followed by a matching `secret_versions` PR so drift goes green again.

**Alternatives considered.**
- *Tag-only include* (Cloudflare's example): rejected, because any token tagged later is admitted.
- *Ids only*: allowed, but the tag `require` costs nothing and makes D-46's tag rule real.
- *`any_valid_service_token`*: rejected, because every token on a shared account would get in.
- *The GitHub provider writing the staging secret from the staging job*: rejected, because it breaks INFRA-0004's "no unapproved job changes secrets" line (D-150, proposed separately, instead).
- *`prevent_destroy` on the tokens*: rejected in round 2, because it makes renewal impossible without editing the lifecycle in a PR. The apply check's generation rule (step 3a) is the guard instead.
- *Access on Worker destinations* (`type = worker`/`preview_worker`): considered as belt and braces for workers.dev. Rejected because there are no Workers yet, `all_workers` would cover other people's Workers on the account, and `workers_dev: false` plus each Worker's JWT check already close that door. Left to each Worker story if wanted.
- *A Bypass or public override for the metadata paths*: never (OQ-14).

## Contexts and paths
- Platform only. No Glossary words.
- **In the story's `paths:`:** `infra/**` (the `access` module, staging root, spike), `development/scripts/tests/infra/**`, `development/runbooks/staging-access.md`.
- **Added (see Changes):**
  - `development/scripts/infra/**`: static checks, the generation rule in `plan-summary.mjs`, `access-assert.mjs`, `access-tokens.mjs`, `access-token.sh`, `access-rotate.sh`, and the `infra-plan.sh` call. This is INFRA-0002's path; it's merged, and INFRA-0004 doesn't list it. ANT-0005, ANT-0008, ARP-0005, FUG-0011 and OVT-0007 list `infra/**` and all depend on INFRA-0004 or INFRA-0005, so the lint's ordering holds.
  - `development/backlog/followups.md` (a shared path since #22), this plan, the PR notes and the story file.
  - Not `requirements/decisions.md`: D-150 goes in its own requirements PR (FU-158), so this PR needs no decision from Stephen.
- **Not touched:** `check.sh`, `gate.test.sh`, `tools.table` (the spike's npm dependencies stay in its own lockfile; no new gate tool), `development/scripts/lib/gitleaks-rules.py` (FU-156), `development/threat-model.md` (FU-154), and every INFRA-0004 path. INFRA-0004 consumes `access-token.sh`, the root outputs `access_aud`/`access_team_domain` and the client ids, and FU-150's permission list. CAD-0010 consumes the client ids through INFRA-0004's deploy config.

## Changes to the story

| Item | Before | After | Reason |
| --- | --- | --- | --- |
| acceptance 3 | "...when it connects to staging, then Polyphony's own OAuth flow still runs inside Access (closes OQ-14)" | "Given an MCP client configured with the owner token headers, when it runs discovery, registration, authorization and the token request against staging, then every step reaches the Worker behind Access, and the probe kit records which requests carried the headers; Stephen's run of the kit closes OQ-14 in a results PR, and OPS-0003 re-proves it with Fermata and Cadence" | Drift 3 and 6 |
| acceptance 4 | "...the CI token's secret goes to GitHub's staging environment, and the owner token's is shown once to Stephen; both also sit in the encrypted staging state" | "...both secrets live only in the encrypted staging state; `access-token.sh` reads CI's into masked environment variables and the owner's to a terminal; how CI's reaches the live checks is INFRA-0004's, under D-47 or D-150" | Drift 4 and 5; round-1 finding 4 |
| acceptance (new) | none | "Given the Access application, then Managed OAuth is off and no policy bypasses, admits everyone or admits any valid service token, so Access never answers a metadata path or a 401 for Polyphony" | Drift 2 |
| security 1 | "Given an expired, revoked or wrong-tag service token, when it is used, then Access refuses it" | unchanged wording; tested as: the policy includes only the two ids and requires the tag (module tests); a wrong secret, an unknown id and the disabled canary are refused live (probe) | Drift 1 |
| security (new) | none | "Given another Access application on the account that admits any valid service token, the staging tag or a staging token id, when the drift check runs, then it fails naming that application" | Drift 9 |
| security 5 | "...an alert fires before it expires" | "...Cloudflare's expiry alert is declared for the CI and owner tokens, the drift check fails within the configured warning window before either expires, and a leaked secret is rotated with no grace period" | Drift 8; round-1 findings 2 and 3 |
| paths | `infra/**`, `development/scripts/tests/infra/**`, runbook | add `development/scripts/infra/**`, `development/backlog/followups.md` | Contexts and paths |
| decisions | D-46, D-47, D-06, D-35, D-42 | add D-44, D-104 (D-140 once its PR merges; not before, so the lint stays green) | State |
| tasks | 2 lines | add: read-only Access checks; renewal rule in the apply check; token readers and rotation command; runbook; probe kit | Approach |

## Decision impacts
- **None in this PR.** This story builds under D-46, D-47 and D-104 as written, and acceptance 4 no longer names a route for CI's secret.
- **D-150, proposed separately** (FU-158; its own requirements PR, or alongside the gap review's): the CI Access service token's secret is read from the encrypted staging state by the job that runs the live checks and masked, not stored as a GitHub Environment secret. It amends D-47's "Credentials for CI ... the Access service token, each a GitHub Environment secret" and INFRA-0004's table row.
  - *Why:* D-47's own "no manual steps" and INFRA-0004's rule that no unapproved job writes secrets.
  - *Cost* (round-1 finding 5): `$GITHUB_ENV` lasts one job, so the live checks must run in a job that can decrypt staging state. That job holds **only the staging root's read-only state credential and the passphrase, never the deploy token**, and the passphrase also opens everything else in staging state (FU-130(c)'s accepted risk, now in one more job). INFRA-0004's own "staging TOTP secret to the staging environment" line has the same tension (FU-150).
  - *Alternative:* D-47 as written, with Stephen running a sync command after each rotation or renewal.
- **D-140 (pending, gap review):** met as written. Client ids are stable under rotation, exported for the deploy, and never committed; nothing here keys anything on the tag.
- Nothing contradicts a DECIDED entry.

## Attacker scenarios
Boundaries B9 (operator and CI → Cloudflare) and the edge in front of B1/B2 (staging only).
- **Forged or altered credentials:** a wrong secret or an unknown client id is refused (probe). A forged `Cf-Access-Jwt-Assertion` sent straight to a Worker is the Worker's check (security 4, FU-152). The probe records a verified issuer and AUD so those stories get the real claim shape.
- **Expired, revoked or replayed credentials:** the disabled canary is refused live; the expiry guard and alert; rotation's grace window is explicit (`--grace`), and `--leaked` refuses one. A renewal deletes the old token once the new one exists, so its id stops working.
- **Identity by tag:** a token someone tags `environment=staging` later is not included by id, so Access refuses it; and CAD-0010 maps client ids, never tags (FU-152).
- **Unreviewed replacement:** a token replace with no generation bump in the same plan, or any application replace, is refused at apply.
- **Wrong audience or confused deputy:** our tokens grant nothing on the production apex (probe) or on any other Access app (new security line). Workers never forward the Access JWT or the service-token headers (FU-152).
- **Scope escalation:** a tag-only grant is refused by design (include ids + require tag). There's no `any_valid_service_token`, no bypass and no `everyone`. Static check plus module tests.
- **Cross-context access:** staging tokens are never referenced from the production root (existing `access-staging-only` rule). No Access app covers production.
- **Secret and personal data leakage:** secrets only in encrypted state; masked before use in CI; owner read only to a TTY; owner and alert emails only from `TF_VAR_*`; the probe records header presence, never values; the stub tests grep every output for sentinels.
- **Failure paths:** a refused read names the permission and fails; a missing `TF_VAR_access_owner_emails` fails plan (no default); Managed OAuth or a bypass slipping in fails the gate.
- **Injection through inputs, enumeration:** with strict mode on, Access answers 401/403 uniformly. The probe records whether the account's mode differs, and Q3 covers it.

## Test plan
First, failing, in domain words:
1. Module tests (`infra/modules/access/tests/access.tftest.hcl`):
   - the app covers the whole staging host;
   - the service policy includes exactly the CI, owner and canary tokens and requires `environment=staging`; the canary is disabled and has no output;
   - the owner policy admits only the configured emails;
   - no bypass, everyone or any-valid; Managed OAuth is off;
   - tokens carry `environment=staging` and a finite duration (`forever` refused);
   - `environment = "production"` is refused;
   - `aud` and `team_domain` are exported;
   - secrets are sensitive;
   - the expiry alert filters the CI and owner ids and not the canary;
   - the application has `prevent_destroy` and the tokens don't; a `generations` bump replaces only that token, create-before-destroy.
2. Unit tests (`unit/access.test.mjs`, `unit/static-checks.test.mjs`):
   - another app with `any_valid_service_token`, our tag or our ids fails, naming it;
   - with a 30-day window, an expiry 29 days out fails and 31 days passes; an expired or expiring canary never fails it;
   - outside `--drift`, an expiring token is a warning, not a failure, and a plan that renews or rotates it reports it as such (the renewal PR's own plan passes);
   - the apply check lets a token replace through only with its own generation change in the same plan, and still refuses an application replace or a bare token delete;
   - a 403 on the apps read names the permission;
   - static rules: a bypass, `oauth_configuration` or a non-sensitive owner-email variable each fail;
   - the token reader picks the right pair and never puts a value in an error.
3. Stub `tofu` scenarios (`infra.test.sh`):
   - `access-token.sh ci --github-env` masks before writing and refuses outside Actions;
   - `owner` refuses without a TTY or with `CI` set;
   - `access-rotate.sh` changes only the version or generation line and is idempotent for the same target; `--leaked --grace` is refused; `--renew` bumps the generation;
   - `infra-apply.sh` on a stub plan with a generation bump applies the replace without `--allow-destroy`;
   - `infra-plan.sh staging --drift` fails on an offending app or an expiring token;
   - no sentinel secret appears in any output.
4. Spike suites (`infra/spikes/access-coexistence/tests/*.test.sh`, run by the gate's existing loop):
   - the probe Worker answers the D-44 paths in local `wrangler dev`, with the JWT check stubbed;
   - the recorder never logs a header value;
   - `run.sh` refuses without the staging-only guard, and refuses if real Workers hold the routes;
   - the result writer fills `FINDING.md` from a fixture log.
5. `tofu validate` for the staging root with the new module, and the existing "production calls nothing staging doesn't" check.

## Risks and questions
- **Q1 (Stephen, not blocking this PR):** D-150 in its own requirements PR (FU-158). It must be settled before INFRA-0004's plan, not before this merges.
- Q2-Q4 have defaults that keep the build moving and need no answer before build (reviewer's note).
- **Q2 (Stephen):** reading the owner token needs the staging root's read-only state credential and passphrase on his machine. Default: INFRA-0004's bootstrap hands them to him once for this purpose (FU-151). Alternative: the owner token is replaced each time he needs it and read during a bootstrap session.
- **Q3 (Stephen):** strict service token authentication is an account-wide setting. Default: read and reported, not required. Recommendation: turn it on (refusals become uniform 401/403 and cookies are ignored for token requests). Whether this account has it is unknown until the probe runs.
- **Q4 (Stephen):** the owner policy is his email(s) through the account's default login method, with a 24h session and no extra MFA requirement in the policy. Should staging require MFA (`mfa_config`) or a specific IdP? Default: no change. The Owner's TOTP (D-34) still guards Grants inside.
- **Risk: a real MCP client drops headers on discovery or token requests** (drift 3). If every desktop client does, Stephen's own clients can't use staging without a local header-adding proxy. If that proxy is unacceptable to him, it's an ESCALATE at the results PR, never a Bypass.
- **Risk: the AUD changes if the app is ever recreated.** `prevent_destroy` plus the apply refusal of replacements covers this. INFRA-0004 re-feeds the output on every deploy.
- **Risk: renewal changes a client id.** Every renewal breaks CAD-0010's mapping and Stephen's MCP client until the deploy re-feeds the ids and he re-reads the owner pair. Renewals are every 90 days at most, announced by the drift check a month ahead. If the probe shows a rotate also renews, renewal becomes a rotate and keeps the id.
- **Risk: the Zero Trust org's `auth_domain` is account-private.** It is only an output, passed to wrangler vars by INFRA-0004 and never committed.
- **Risk: secrets in state.** Anyone with the staging state credential and passphrase can read both token secrets (FU-130(c), FU-136). Rotation is cheap, and a disable is one line.
- **Order:** this PR merges on stubs. The Access app exists only after INFRA-0004's first approved staging apply. Then Stephen runs the probe, **before CAD-0002 first deploys to staging** (otherwise `preflight.sh` blocks it, since real Workers would hold the routes), and OQ-14 closes in the results PR. CAD-0002 can be built before the probe results land. CAD-0010 doesn't need OQ-14 (no OAuth before Fermata); CAD-0003 does.

## Follow-ups (filed at build, FU-150..FU-158)
- FU-150 (INFRA-0004's credentials table):
  - add Notifications Edit and Access: Organizations, Identity Providers, and Groups Read to the staging deploy token, and their Read forms plus Access: Apps and Policies Read and Access: Service Tokens Read to the drift token;
  - the Access, organization, service-token and notification data sources run on every staging plan, so **whichever token runs PR plans** needs the same Read permissions as the drift token, not only the deploy and drift tokens (round-2 build note 2);
  - drop the `CF_ACCESS_CLIENT_*` secrets if D-150 is accepted, and call `access-token.sh ci --github-env` instead, in a job that holds only the read-only state credential and passphrase; under D-47 as written, a sync command Stephen runs after each rotation or renewal;
  - the same tension applies to INFRA-0004's own "staging TOTP secret to the staging environment" line;
  - pass `access_aud`/`access_team_domain` and the CI and owner client ids to the staging Workers' config on every deploy (CAD-0010 maps the client ids; a renewal changes them);
  - pass `TF_VAR_access_owner_emails`/`TF_VAR_access_alert_emails` as staging secrets.
- FU-151 (INFRA-0004 bootstrap): give Stephen the staging read-only state credential and passphrase for `access-token.sh owner`.
- FU-152 (CAD-0002, CAD-0010, Fermata, OVT-0007, ANT-0008, ARP-0005, FUG-0011): each staging Worker verifies `Cf-Access-Jwt-Assertion` (RS256, `iss` = team domain, `aud` = the AUD, `exp`/`nbf`) or uses `ctx.access` within its documented limits. It refuses otherwise, never logs or forwards the JWT or the `CF-Access-Client-*` headers, and is tested with forged, expired and wrong-AUD tokens. Any identity mapping (CAD-0010) keys on the service token's client id (`common_name`), never on its tags.
- FU-153 (Stephen, after INFRA-0004's first staging apply and before CAD-0002's first staging deploy): run `infra/spikes/access-coexistence/run.sh`; a results PR closes OQ-14 and records whether rotation renews expiry, the JWT's `common_name` for a service token, and whether a `--leaked` rotation's apply also clears an auto-disable.
- FU-154 (next threat-model change): add Managed OAuth (hijacked discovery) and "another Access app admits our tokens" to B9 and to the abuse catalogue.
- FU-155 (OPS-0003): re-prove OQ-14 with the real Fermata and Cadence through Access with the owner token.
- FU-156 (gate): add a gitleaks rule for the `cfast_` service-token secret format.
- FU-157 (OPS-0007): reuse `access-rotate.sh` (rotate, `--leaked`, `--renew`) and the expiry guard and its `access_expiry_warning_days` for the Access service tokens rather than building a second pair.
- FU-158 (orchestrator, for Stephen): propose D-150 in its own requirements PR (text in Decision impacts), settled before INFRA-0004's plan.

## Changes during build
None changes the intent, an acceptance line or a trust boundary.

1. **Reusable policies, not inline ones.** Provider 5.30.0's inline application policy has no `service_token_tag` selector, so the two policies are `cloudflare_zero_trust_access_policy` resources (`polyphony-accessowner-staging`, `polyphony-accesstokens-staging`) attached to the application by id. The same gap affects reading: an application's view of its policies carries no tag selector, so the Access check also reads every reusable policy (`cloudflare_zero_trust_access_policies`) and only reports an application-only policy it can't fully see (FU-159).
2. **Naming rule.** A module name template may put a fixed lower-case suffix after the component (`polyphony-${var.component}owner-${var.environment}`), so one module can name its application, two policies and the alert; the result is still one component.
3. **The canary's pair is readable, to a terminal only.** Probe step 4 needs the canary's real secret to prove revocation, so it is in the sensitive `access_secrets` output and `access-token.sh canary` prints it like the owner's. The canary stays out of the expiry guard, the alert and the non-sensitive token metadata. `access-token.sh ci` also prints to a terminal, for the probe run; `--github-env` stays CI-only.
4. **Facts come from the account.** The Access check's token expiries are read from the account (`cloudflare_zero_trust_access_service_tokens`, by name), not from our resources' state, so they are known on every plan; groups are resolved, and another application that attaches our token policy by id is caught.
5. **`client_secret_version` starts unset** (`access_secret_versions = {}`), so the create sends none; the first rotation writes 2, assuming the account's first secret is version 1. FU-153 checks the first apply plans no change to it.
6. **`access_disabled_tokens`** in the staging tfvars is the runbook's `enabled = false` switch; **`production_host`** is a tfvars value the check needs (D-104: hosts are variables).
7. **The probe Worker is tested under node** with `cloudflare:workers` stubbed (`tests/stub/hooks.mjs`), not in local `wrangler dev`: workerd isn't installed (spike installs keep builds off) and the gate runs offline. The test runs the whole discovery, registration, PKCE, token and `tools/list` flow against the real library. Step 7's SDK client follows the authorization redirect itself with the owner headers rather than opening a browser; step 8 (Claude Code) is the browser case.
8. **The generation replacement** is pinned by a static rule (each token's only `replace_triggered_by` is its own generation, with create before destroy) and by the apply check's unit and stub tests; `tofu test` can't see planned actions, so the module test checks only that a bump moves that token's trigger.
9. **`.github/dependabot.yml` joins the story's paths** for one line: the spike's new lockfile must be listed under npm (the hygiene suite's dependabot-lockfile rule, as INFRA-0001 did for its spike). INFRA-0004 also lists `.github/**`; it hasn't started, and the line is additive.
10. **New spike dependencies:** `@modelcontextprotocol/sdk` 1.32.2 (step 7's known-good client) beside `@cloudflare/workers-oauth-provider` 1.4.0 and wrangler 4.171.0; `pnpm audit` found no known vulnerabilities on 2026-12-07, and the provider package's bundled agent skills are denied in `pnpm-workspace.yaml`.

## Response to plan review round 1
1. **Renewal vs `prevent_destroy`:** dropped on the tokens, kept on the application. Renewal is a `generations` bump in `terraform.tfvars` feeding `replace_triggered_by` (create-before-destroy), and the apply check lets a token replace through only with its own generation change in the same plan, so no `--allow-destroy` has to travel from a PR (Approach 1, 3a, 6; module test, unit test, stub scenario).
2. **Canary expiry:** the guard, the alert and the outputs cover `ci` and `owner` only; a unit test pins that an expiring canary never fails drift, and `preflight.sh` asks for a canary renewal so the probe still proves revocation.
3. **Leaks:** the runbook's leak path is `access-rotate.sh --leaked` with no grace; `--leaked --grace` is refused (stub test). `enabled = false` is only for switching an unused token off.
4. **D-150 off the critical path:** acceptance 4 is neutral, `requirements/decisions.md` leaves the paths, D-150 goes in its own requirements PR (FU-158), `ci --github-env` ships as built.
5. **D-150's cost:** stated (live-check job holds only the read-only state credential and passphrase), and the TOTP line's tension is in FU-150.

Suggestions taken: Q2-Q4 marked non-blocking; FU-157 for OPS-0007; CAD-0010/D-140 aligned (client id, never tag; CAD-0010 in FU-152; client ids re-fed by the deploy; probe records `common_name`); FU-153 runs before CAD-0002's first staging deploy; the 30-day window is `access_expiry_warning_days` in `terraform.tfvars`. Main refreshed to 8c1a898.

## Plan review
<!-- The Plan reviewer writes here: round, verdict (APPROVE / CHANGES / ESCALATE), numbered findings, date. Keep earlier rounds. -->

### Round 1: CHANGES (2026-12-07)
Survey: main c41deab, D-46/D-47/D-104, OQ-14, INFRA-0002 notes and FU-130..139, INFRA-0004's story, PR #36's branch. Spot-checked the service-token page, the Managed OAuth page and the provider 5.30.0 token and policy docs: the plan's reading holds (tag selector matches tokens tagged later; `non_identity`, `service_token`, `service_token_tag` and `session_duration` exist; rotate keeps the client id; Managed OAuth is opt-in with a "do not enable" warning; strict mode is forced on for orgs created on or after 2026-10-05). FU-150..156 and D-150 are inside the block. The drift items are real and answered.

1. **Renewal contradicts `prevent_destroy`.** `prevent_destroy` makes `tofu plan` error on any replacement, so `--allow-destroy` (an `infra-apply.sh` argument whose route from a PR into CI's apply is undefined) can never get there. Fix: drop `prevent_destroy` on the tokens (keep it on the application) and rely on `infra-apply.sh`'s refusal, or keep it and say renewal edits the lifecycle in the PR. Either way, name the trigger, for example a `renewal` generation in `terraform.tfvars` feeding `replace_triggered_by`. Add a module test and a stub scenario for it.
2. **The canary expires too.** It's disabled but still has an `expires_at`, so the 30-day guard would turn drift red every cycle. Fix: the guard and the alert cover `ci` and `owner` only, and a unit test pins that.
3. **Leaks.** Cloudflare auto-disables a reported `cfast_` secret, refuses to re-enable it until rotated (409), and allows no grace period. Fix: the runbook's leak path is "rotate with no `--grace`", not "`enabled = false`", and `access-rotate.sh` refuses `--grace` together with a `--leaked` flag.
4. **Keep D-150 off this PR's critical path.** As planned, the INFRA-0005 merge waits on Stephen only because of D-150, but delivering CI's secret is INFRA-0004's job. Fix: word acceptance 4 neutrally ("both secrets live only in encrypted staging state; `access-token.sh` reads CI's masked and the owner's to a TTY; how CI's reaches the live checks is INFRA-0004's, under D-47 or D-150"). Propose D-150 in its own requirements PR, or alongside #36's coming one. Ship `ci --github-env` as built.
5. **D-150's cost is understated.** `$GITHUB_ENV` lives within one job, so the live checks must run in a job that can decrypt staging state. Fix: D-150 says the live-check job holds only the read-only state credential and passphrase, not the deploy token. Note in FU-150 that INFRA-0004's own "staging TOTP secret to the staging environment" line has the same tension.

Suggestions: Q2-Q4 defaults keep building moving and need no answer before build. FU for OPS-0007 (#36): reuse `access-rotate.sh` and the expiry guard. CAD-0010 overlap: it would make service tokens identities, so key identity on the token's id or `common_name`, never the tag (tags can be edited later), and add CAD-0010 to FU-152. Run FU-153 before any Cadence or Fermata Worker holds the staging routes, or `preflight.sh` blocks the probe. Put the 30-day window in `terraform.tfvars`.

### Round 2: APPROVE (2026-12-07)
Survey: main 8c1a898 (unchanged since the plan's refresh), D-104, FU-204, the remote branches (INFRA-0003, ACC-0002, FUG-0013, the stories branch: no `infra/**` or `development/scripts/infra/**` overlap), the backlog lint. All five round-1 findings are addressed: no `prevent_destroy` on tokens, with renewal by a `generations` bump through `replace_triggered_by` and the apply check's same-plan rule; the canary is outside the guard, the alert and the outputs; the leak path is `--leaked` with no grace; acceptance 4 is neutral and D-150 is deferred to FU-158 (acceptable); D-150's cost and the TOTP tension are stated. FU-150..158 sit inside FU-150..159; no decision is added in this PR. Spot-checked again: the Managed OAuth page (updated 2026-11-03; opt-in, replaces the 401, serves the metadata, "do not enable" with your own OAuth) and the 2026-08-25 grace-period changelog (grace by RFC 3339 expiry, or revoke at once). They match the plan.

Notes for the Implementer (apply at build, no new round):
1. **The expiry guard must not block its own fix.** If `assertAccess` fails every plan, the renewal or rotation PR's plan fails too, because state still holds the expiring token. Fail only under `--drift`, and on a PR plan either warn or skip a token whose generation or secret version the same plan changes. Add a unit test for that case.
2. **FU-150:** the Access, organization and notification data sources run on every plan. So whichever token runs PR plans needs the Read permissions too, not only the deploy and drift tokens.
3. **Research table:** the 2026-08-25 changelog doesn't say that rotation keeps the client id; the service-token page does. Credit that page. The Managed OAuth stored copy is now dated 2026-12-07.
