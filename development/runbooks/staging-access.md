# Runbook: staging behind Cloudflare Access

Staging (the `host` in `infra/roots/staging/terraform.tfvars`) is closed to everyone but the Owner and CI (D-46, INFRA-0005). Everything here is declared in OpenTofu (`infra/modules/access`) and changes only through a PR and CI's staging apply (D-47). Agents never apply, and nothing here is done in the dashboard except in an emergency (see "A leaked secret").

## What Access admits

One self-hosted application, `polyphony-access-staging`, covers the whole staging host. It has two policies:

- `polyphony-accessowner-staging` (Allow): the Owner's identities from `TF_VAR_access_owner_emails`, with a 24-hour session.
- `polyphony-accesstokens-staging` (Service Auth): the service tokens `polyphony-ci-staging`, `polyphony-owner-staging` and `polyphony-canary-staging`, by id, and only if they also carry the tag `environment=staging`. The canary is disabled; it exists so the probe can prove a revoked token is refused.

No policy bypasses, admits everyone or admits any valid service token, and Managed OAuth is off, so Polyphony's own OAuth metadata and 401s reach the Workers unchanged. The gate fails if any of that changes. Every staging Worker still checks `Cf-Access-Jwt-Assertion` itself (FU-152), using the root's `access_aud` and `access_team_domain` outputs, and identifies a service token by its client id (the JWT's `common_name`), never by its tags.

`infra-plan.sh staging --drift` (scheduled by INFRA-0004) also fails when another Access application on the account admits any valid service token, the tag `environment=staging` or one of our token ids, or covers the staging or production host.

## Reading a token

The secrets live only in the encrypted staging state.

- **CI** (INFRA-0004's staging job): `development/scripts/infra/access-token.sh ci --github-env` masks the client id and secret and writes them to `$GITHUB_ENV` as `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`. It refuses outside GitHub Actions.
- **The Owner** (an MCP client on staging): with the staging root's read-only state credential and passphrase in the environment (FU-151), run `development/scripts/infra/access-token.sh owner` in a terminal. It prints the pair once, as headers, and refuses when stdout isn't a terminal or `CI` is set. Put them in the MCP client's configuration, for example Claude Code's `"type": "http"` server with `"headers": { "CF-Access-Client-Id": "...", "CF-Access-Client-Secret": "..." }`. If a client drops these headers on discovery or token requests, Access refuses those requests; see the probe's FINDING.md.

## Rotating a secret

`development/scripts/infra/access-rotate.sh <ci|owner> [--grace <RFC 3339 time>]` bumps the token's `access_secret_versions` entry and prints the diff. Commit it in a PR; CI's staging apply rotates the secret. The client id stays the same, so nothing keyed on it changes. With `--grace`, the old secret keeps working until that time; without it, it stops at once. Afterwards CI reads the new secret from state on its next run, and the Owner re-reads his pair.

## Renewing a token (before it expires)

Service tokens last 90 days (`token_duration`). Cloudflare's expiry alert (`polyphony-accessexpiry-staging`) emails `TF_VAR_access_alert_emails` about a week ahead, and the drift check fails 30 days ahead (`access_expiry_warning_days`); a PR plan only warns.

`development/scripts/infra/access-rotate.sh <ci|owner|canary> --renew` bumps the token's `access_generations` entry. The apply replaces the token: a new one is created (new client id, new secret, new expiry) before the old one is deleted, and `infra-apply.sh` allows that replace only because the same plan changes the generation. The renewal PR's own plan says the token is being renewed and doesn't fail on its expiry. After the apply:

- INFRA-0004's deploy passes the new client ids to the staging Workers (CAD-0010 maps them), and CI reads the new secret;
- the Owner re-reads his pair and updates his MCP client.

Renew the canary the same way when the probe's preflight says it has expired.

## A leaked secret

Cloudflare may disable a token whose secret is reported as leaked and refuses to re-enable it (409) until it is rotated; a rotation after a leak gets no grace period.

1. `development/scripts/infra/access-rotate.sh <ci|owner> --leaked` (it refuses `--grace`), PR, apply.
2. If the token is still disabled after the apply, run the apply again (the first leak drill records which is needed; FU-153).
3. If the PR can't wait, rotate in the dashboard, then open the matching `--leaked` PR at once so the drift check goes green again. A dashboard rotation has already moved the token's `client_secret_version` on the account, so the command's committed value + 1 may rotate a second time or merely match: in that PR, set the token's entry in `access_secret_versions` to the account's value (the drift plan shows it as the value the apply would change), so the apply rotates nothing more. The first leak drill confirms this (FU-153).
4. Then the Owner re-reads his pair, and CI picks its new secret up on its next run.

To switch a token off without rotating it (for example the owner token while it is unused), add it to `access_disabled_tokens` in `infra/roots/staging/terraform.tfvars` in a PR; that is not the response to a leak.

## The probe (OQ-14)

`infra/spikes/access-coexistence/` proves Polyphony's OAuth still works behind Access. The Owner runs it once, after INFRA-0004's first staging apply and before CAD-0002 first deploys to staging; its FINDING.md has the steps and the results PR closes OQ-14 (FU-153).
