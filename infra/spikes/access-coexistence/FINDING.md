# INFRA-0005 finding: does Polyphony's own OAuth still work behind Access? (OQ-14)

Status: **kit ready, not yet run.** Nothing here has touched Cloudflare. Stephen runs the kit after INFRA-0004's first approved staging apply and before CAD-0002 first deploys to staging (FU-153); the results PR fills in "Observed" and closes OQ-14.

## The question

OQ-14's default: Access admits the service token or Stephen first, then every request reaches the Workers unchanged, so Polyphony's OAuth (Fermata) and MCP endpoint (Cadence) still run inside Access. Never a Bypass.

The likely failure isn't Access answering the metadata paths (Managed OAuth stays off; the gate pins that). It is an MCP client that sends its configured `CF-Access-Client-Id`/`-Secret` headers on `/mcp` but not on discovery, registration or token requests. Those requests then carry no credentials, and Access refuses them. So the probe records, for every request that reaches the Worker, which headers arrived.

## What the probe is

`worker/probe.mjs`, deployed as `polyphony-accessprobe-staging` on D-44's Cadence and Fermata patterns on the staging host only. It is built on `@cloudflare/workers-oauth-provider` (D-08's library): protected-resource and authorization-server metadata, client registration, an authorization that approves at once (only Stephen and the staging tokens reach it), tokens, and an MCP endpoint with one no-op tool. It refuses any request without a verified `Cf-Access-Jwt-Assertion` (RS256, issuer = the team domain, audience = the application's AUD, `exp`/`nbf`), as every real staging Worker will (FU-152).

For each request it logs one JSON line (`worker/record.mjs`): path, method, the run step, whether the JWT was present and verified (and why not), its kind (identity or service token), whether the service token's `common_name` equals the client id that arrived (what CAD-0010 keys on), and whether `CF-Access-Client-Id`, `CF-Access-Client-Secret`, `Authorization` and the `CF_Authorization` cookie arrived. Presence only, never a value.

## Runbook

All from Stephen's machine; the scripts refuse to run on CI.

1. `pnpm install --frozen-lockfile` here.
2. Export `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit, Workers Routes Edit, Workers KV Storage Edit, Zone Workers Routes Read, Access: Service Tokens Read), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID`, and `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` from the staging root's `access_team_domain`/`access_aud` outputs.
3. Read the three token pairs with `development/scripts/infra/access-token.sh ci`, `owner` and `canary` (each prints to a terminal only) and export them as `PROBE_CI_CLIENT_ID`/`_SECRET`, `PROBE_OWNER_CLIENT_ID`/`_SECRET`, `PROBE_CANARY_CLIENT_ID`/`_SECRET`. Export `PROBE_PRODUCTION_HOST` and `PROBE_WORKERS_SUBDOMAIN`.
4. `./preflight.sh staging.<zone>`: refuses if a real Worker holds the probe's routes or the canary has expired (renew it with `access-rotate.sh canary --renew` through a PR).
5. `./deploy.sh staging.<zone>`.
6. `./run.sh staging.<zone> [--claude-code]`. It writes the results below.
7. `./teardown.sh staging.<zone>`.
8. In the results PR, also record: whether a rotation (`access-rotate.sh ci`) also renewed `expires_at`; the service-token JWT's claims seen (names only); whether strict service token authentication is on (the plan output reports it); whether a `--leaked` rotation's apply also cleared an auto-disable; whether Cloudflare accepted the renewal's new token while the old one with the same name still existed (create before destroy).

## Observed

<!-- results:start -->
Not run yet.
<!-- results:end -->
