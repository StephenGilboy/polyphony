# Runbook: staging behind Cloudflare Access

Staging (the `host` in `infra/roots/staging/terraform.tfvars`) is closed to everyone but the Owner, CI and the coding agents' own token (D-46, INFRA-0005; D-285, INFRA-0008). Everything here is declared in OpenTofu (`infra/modules/access`) and changes only through a PR and CI's staging apply (D-47). Agents never apply, and nothing here is done in the dashboard except in an emergency (see "A leaked secret").

## What Access admits

One self-hosted application, `polyphony-access-staging`, covers the whole staging host. It has two policies:

- `polyphony-accessowner-staging` (Allow): the Owner's identities from `TF_VAR_access_owner_emails`, with a 24-hour session.
- `polyphony-accesstokens-staging` (Service Auth): the service tokens `polyphony-ci-staging`, `polyphony-owner-staging`, `polyphony-agent-staging` and `polyphony-canary-staging`, by id, and only if they also carry the tag `environment=staging`. The canary is disabled; it exists so the probe can prove a revoked token is refused.

No policy bypasses, admits everyone or admits any valid service token, and Managed OAuth is off, so Polyphony's own OAuth metadata and 401s reach the Workers unchanged. The gate fails if any of that changes. Every staging Worker still checks `Cf-Access-Jwt-Assertion` itself (FU-152), using the root's `access_aud` and `access_team_domain` outputs, and identifies a service token by its client id (the JWT's `common_name`), never by its tags.

`infra-plan.sh staging --drift` (scheduled by INFRA-0004) also fails when another Access application on the account admits any valid service token, the tag `environment=staging` or one of our token ids, or covers the staging or production host.

## Reading a token

The secrets live only in the encrypted staging state. Reading one as the Owner needs staging's read-only state credential and passphrase from your password store, as `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `TF_VAR_state_passphrase`, with staging's state endpoint as `AWS_ENDPOINT_URL_S3`. If you don't hold them, `bootstrap.sh --rotate staging-state` replaces both and shows them once (`development/runbooks/secret-rotation.md`).

- **CI** (INFRA-0004's staging job): `development/scripts/infra/access-token.sh ci --github-env` masks the client id and secret and writes them to `$GITHUB_ENV` as `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`. It refuses outside GitHub Actions.
- **The Owner** (an MCP client on staging): with the staging root's read-only state credential and passphrase in the environment (FU-151), run `development/scripts/infra/access-token.sh owner` in a terminal. It prints the pair once, as headers, and refuses when stdout isn't a terminal or `CI` is set. Put them in the MCP client's configuration, for example Claude Code's `"type": "http"` server with `"headers": { "CF-Access-Client-Id": "...", "CF-Access-Client-Secret": "..." }`. If a client drops these headers on discovery or token requests, Access refuses those requests; see the probe's FINDING.md.

- **The coding agents**: see "The agents' token" below.

## The agents' token (D-285)

`polyphony-agent-staging` lets coding-agent sessions run the live check suite against staging the way CI does. It is separate from CI's, lives 30 days (`agent_token_duration`), and maps to no Subject, Grant or Scope: its client id is never in `access_tokens`, so no Worker can map it to anyone. Every step is the Owner's.

1. **Owner: read it once.** After the PR that adds it (or renews or rotates it) is merged and CI's staging apply has run, with the read-only state credential and passphrase in the environment (FU-151), run `development/scripts/infra/access-token.sh agent` in a terminal. It prints three lines and refuses a pipe or CI:
   `CF_ACCESS_CLIENT_ID=...`, `CF_ACCESS_CLIENT_SECRET=...`, `POLYPHONY_STAGING_HOST=...`.
2. **Owner: paste them** into the agents' cloud environment's environment variables (Claude project settings, Cloud environment, the gear beside the environment). New sessions pick them up. Nothing else goes there: no API token, state credential or passphrase. `HTTPS_PROXY` and `NODE_EXTRA_CA_CERTS` come from the session itself.
3. **Owner: make sure the environment's network allows the staging host**: Network access Full, or Limited with the staging host under Allowed domains. A host it doesn't allow is refused at the session's proxy.
4. **An agent runs** `development/live/hook/run.sh staging --select without-need:workers-dev` with Node from `.node-version` first on `PATH`. The hook passes the session's CA bundle and loopback proxy (outside GitHub Actions only); the suite sends the pair only to the exact staging host over https.

- **Expiry:** Cloudflare's alert emails a week ahead; the nightly drift check fails 7 days ahead (`access_agent_expiry_warning_days`), unless the token is switched off, when it only reports; a PR plan warns. Renew with `development/scripts/infra/access-rotate.sh agent --renew`, PR, apply, then steps 1 and 2 (both variables change).
- **Rotate** (same client id): `access-rotate.sh agent --grace <time>`, PR, apply, step 1, replace `CF_ACCESS_CLIENT_SECRET`. To cut the old secret off at once, renew instead (see [Rotating a secret](#rotating-a-secret)).
- **Switch off** (CI's token untouched): add `agent` to `access_disabled_tokens` in a PR. Renew before switching it on again.
- **Emergency or suspected leak, in this order:** (1) turn the token off in the dashboard (Zero Trust, Access, Service credentials): no new sessions, and any grace secret stops too; (2) on the staging application, "Revoke existing tokens": ends sessions already issued, and also signs the Owner out of staging. If the plan output says strict service token authentication is on, Access never gave the token a session cookie, so step 2 is belt and braces; (3) `access-rotate.sh agent --renew`, and `agent` in `access_disabled_tokens`, in one PR so state matches the dashboard and the drift check is green; (4) after the apply, steps 1 and 2 with the new pair, and take `agent` out of the list in a second PR when wanted. Whether sessions outlive a disable is part of FU-153's drill.

## Rotating a secret

`development/scripts/infra/access-rotate.sh <ci|owner|agent> [--grace <RFC 3339 time>]` bumps the token's `access_secret_versions` entry and prints the diff. Commit it in a PR; CI's staging apply rotates the secret. The client id stays the same, so nothing keyed on it changes. With `--grace`, the old secret keeps working until that time.

**Without a grace time, renew instead.** Cloudflare provider 5.30.0 refuses `client_secret_version` without `previous_client_secret_expires_at` ("Invalid Attribute Combination"), although Cloudflare's API revokes the old secret at once when that field is left out. So `access-rotate.sh` without `--grace`, and `--leaked`, write a tfvars that can't plan (staging run 48934042858, 2026-12-12; nothing was applied). To cut a secret off at once, use `--renew`: the old token, and its secret, is deleted. The gate now plans the staging root offline with the committed tfvars, so such a change fails locally. FU-625 changes the command itself.

Afterwards CI reads the new secret from state on its next run, and the Owner re-reads his pair.

## Renewing a token (before it expires)

Service tokens last 90 days (`token_duration`), the agents' 30 (`agent_token_duration`, see above). Cloudflare's expiry alert (`polyphony-accessexpiry-staging`) emails `TF_VAR_alert_emails` about a week ahead, and the drift check fails 30 days ahead (`access_expiry_warning_days`); a PR plan only warns.

`development/scripts/infra/access-rotate.sh <ci|owner|agent|canary> --renew` bumps the token's `access_generations` entry. The apply replaces the token: a new one is created (new client id, new secret, new expiry) before the old one is deleted, and `infra-apply.sh` allows that replace only because the same plan changes the generation. The renewal PR's own plan says the token is being renewed and doesn't fail on its expiry. After the apply:

- INFRA-0004's deploy passes the new client ids to the staging Workers (CAD-0010 maps them), and CI reads the new secret;
- the Owner re-reads his pair and updates his MCP client.

Renew the canary the same way when the probe's preflight says it has expired.

## A leaked secret

Cloudflare may disable a token whose secret is reported as leaked and refuses to re-enable it (409) until it is rotated; a rotation after a leak gets no grace period.

1. `development/scripts/infra/access-rotate.sh <ci|owner|agent> --renew`, PR, apply (not `--leaked`: see [Rotating a secret](#rotating-a-secret)). The old token is deleted, and the new one has a new client id.
2. If the token is still disabled after the apply, run the apply again (the first leak drill records which is needed; FU-153).
3. If the PR can't wait, rotate in the dashboard, then open the matching PR at once so the drift check goes green again. A dashboard rotation has already moved the token's `client_secret_version` on the account, so the command's committed value + 1 may rotate a second time or merely match: in that PR, set the token's entry in `access_secret_versions` to the account's value (the drift plan shows it as the value the apply would change), so the apply rotates nothing more. The first leak drill confirms this (FU-153).
4. Then the Owner re-reads his pair, and CI picks its new secret up on its next run.

To switch a token off without rotating it (for example the owner token while it is unused), add it to `access_disabled_tokens` in `infra/roots/staging/terraform.tfvars` in a PR; that is not the response to a leak.

## The probe (OQ-14)

`infra/spikes/access-coexistence/` proves Polyphony's OAuth still works behind Access. The Owner runs it once, after INFRA-0004's first staging apply and before CAD-0002 first deploys to staging; its FINDING.md has the steps and the results PR closes OQ-14 (FU-153).
