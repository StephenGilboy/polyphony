# INFRA-0001 finding: can Polyphony's Workers own their paths on stephengilboy.com?

Status: **draft.** The documentation evidence and the provisional table are below. The observed results come from the automated run (`run.sh`, from the `route-spike` workflow once Stephen approves it; see Runbook) and are copied from its report into the "Observed" sections. The recommendation becomes D-44 [PROPOSED] only after that run.

## Short answer (from the docs, to be confirmed by the run)

Yes, very likely. A Workers route beats a Custom Domain on the same hostname, and among overlapping routes the most specific pattern wins. So Cadence, Fermata and Overture can own their paths on a host whose other paths are served by a Custom Domain Worker or by a less specific route. The fallback in OQ-08 (`mcp.stephengilboy.com`) is only needed if the run disagrees, or if the apex isn't proxied through Cloudflare.

## What the documentation says

Read 2026-12-06.

| Claim | Source | Quote |
| --- | --- | --- |
| A route wins over a Custom Domain on the same host | [Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) (updated 2026-10-18) | "Routes can `fetch()` Custom Domains and take precedence if configured on the same hostname." |
| A Custom Domain Worker is an origin | [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) (updated 2026-11-12) | "A Worker running on a Custom Domain is treated as an origin." |
| Most specific route wins | [Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) | "When more than one route pattern could match a request URL, the most specific route pattern wins." |
| The query string is part of the match | [Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) | "Route pattern matching considers the entire request URL, including the query parameter string. ... the only way to have a route pattern match URLs with query parameters is to terminate it with a wildcard, `*`." |
| Paths are case-sensitive | [Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) | "The path component of route patterns is case sensitive" |
| A route with no Worker negates less specific ones | [Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) | "A route can be specified without being associated with a Worker. This will act to negate any less specific patterns." |
| A route needs a proxied DNS record | [Workers best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/) | "You must have a Cloudflare proxied (orange-clouded) DNS record for the hostname before adding a route." |
| Discovery URLs an MCP client tries | [MCP authorization: authorization server discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery) (2026-07-28), [RFC 9728 §3.1](https://www.rfc-editor.org/rfc/rfc9728), [RFC 8414 §3](https://www.rfc-editor.org/rfc/rfc8414) | Protected-resource metadata at the path-specific URL first (`/.well-known/oauth-protected-resource/mcp`), then the root one. Authorization-server metadata at `/.well-known/oauth-authorization-server` then `/.well-known/openid-configuration` for an issuer without a path; with a path, the path-inserted forms, then OpenID with the path appended. The `issuer` in the metadata must be identical to the issuer the URL was built from. |

## What the docs leave open

- **What "most specific" means.** Cloudflare gives examples but no rule. We rely on what the run observes for our exact patterns, not on a definition.
- **Encoded and odd paths** (`/%6Dcp`, `//mcp`, `/x/../mcp`, `/mcp%2Fx`): whether URL normalization runs before route matching, so a request can't move between Workers by spelling a path differently. Observed only.
- **`http://`, HEAD and OPTIONS** (CORS preflight): whether Always Use HTTPS redirects before a route runs, and whether every method follows the same route. Observed only.
- **Whether the apex is served like the spike subdomain.** Precedence is per hostname, so the subdomain stands in for the apex only if the apex is proxied and no zone-wide route or rule treats them differently. `preflight.sh` shows this.

## Route sets tested

Both forms are tested for every owned prefix, because neither is free (`lib/routes.mjs`; expected owners per case in `check.sh`):

| Worker | prefix set | exact set |
| --- | --- | --- |
| Cadence | `/mcp*`, `/.well-known/oauth-protected-resource/mcp*` | `/mcp`, `/mcp/*`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-protected-resource/mcp/*` |
| Fermata | `/oauth*`, `/.well-known/oauth-authorization-server*`, `/.well-known/openid-configuration*`, `/oauth/.well-known/*` | `/oauth/*`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-authorization-server/*`, `/.well-known/openid-configuration`, `/.well-known/openid-configuration/*` |
| Overture | `/connect*`, `/chat*` | `/connect`, `/connect/*`, `/chat`, `/chat/*` |

Cadence does not claim the root `/.well-known/oauth-protected-resource`: it describes the whole host, and D-14 keeps Polyphony to its own paths. Clients try the path-specific URL first.

Layouts for the rest of the host: **A** a Custom Domain Worker, **B** a `HOST/*` route, **C** (only if the apex is a proxied non-Worker origin) no Worker, the origin itself.

## Observed

<!-- Filled from the route-spike run's report (job summary, or the log between the BEGIN/END ROUTE-SPIKE REPORT markers) by the follow-up PR. -->

### Inventory before
_Pending the route-spike run._

### Layout A, prefix
_Pending._

### Layout A, exact
_Pending._

### Layout B, prefix
_Pending._

### Layout B, exact
_Pending._

### Layout C, prefix
_Pending._

### Teardowns and empty-host waits
_Pending._

### Inventory after, compared with before
_Pending._

## Recommendation (provisional)

**Use the prefix form, and have each Worker answer 404 for any path it doesn't own.**

| Worker | Routes on `stephengilboy.com` | Paths it serves; everything else under its routes is 404 |
| --- | --- | --- |
| Cadence | `/mcp*`, `/.well-known/oauth-protected-resource/mcp*` | `/mcp`, `/mcp/...`, `/.well-known/oauth-protected-resource/mcp` |
| Fermata | `/oauth*`, `/.well-known/oauth-authorization-server*`, `/.well-known/openid-configuration*` | `/oauth/...` endpoints, the two metadata documents (with or without a `/oauth` issuer path suffix) |
| Overture | `/connect*`, `/chat*` | `/connect`, `/connect/...`, `/chat`, `/chat/...` |

The trade-off: the exact form never over-matches, but `/mcp?x=1` or `/chat?ref=...` would fall through to whatever serves the rest of the host, which breaks real requests in a way nobody notices until a client adds a query string. The prefix form over-matches (`/mcpx`, `/chatter`), but that is harmless when the owning Worker refuses any path it doesn't serve, and the refusal is a few lines in each shell plus a test. A lost request is a silent failure; an over-match is a loud 404 in our own code.

Every Polyphony Worker also sets `workers_dev: false` and `preview_urls: false`, so the routed host is the only way in.

**Zone settings the table relies on** (Stephen, in the dashboard): Always Use HTTPS on, and URL normalization on for incoming URLs. The observed rows for `http://` and encoded paths show whether these matter.

**For the Fermata stories:** `@cloudflare/workers-oauth-provider` chooses its own endpoint and metadata paths and may derive the issuer from the request. Fermata must configure them to sit inside its routes, and the issuer it advertises must be identical to the one clients build the discovery URL from.

## Runbook

The run is automated (D-47): `run.sh` does every step below in order, waits for each deploy to be live instead of sleeping, always tears down (an exit trap, plus the workflow's `always()` backstop step), and fails if anything is left or the zone's inventory changed. Agents never run it against Cloudflare (D-20); CI runs it after Stephen approves.

**Once, on Stephen's machine (the only manual step besides the approval):**

1. In the Cloudflare dashboard, create a token from the **Create Additional Tokens** template and add **Zone > Zone > Read** for `stephengilboy.com`. Give it a short expiry; the bootstrap revokes it anyway.
2. With the GitHub CLI signed in as a repo admin:
   ```sh
   cd infra/spikes/route-precedence
   export CLOUDFLARE_BOOTSTRAP_TOKEN=...   # in your shell only
   ./bootstrap.sh            # prints the plan
   ./bootstrap.sh --yes
   ```
   It creates the `route-spike` GitHub environment (you as required reviewer, admins can't bypass, `main` only), mints a 7-day `polyphony-route-spike` token limited to the zone and its account (DNS, Workers routes, Workers create/delete, and reads for the inventory; it logs the exact permission groups), stores it and the account id as that environment's secrets without printing them, and revokes the bootstrap token. Running it again replaces the CI token.

**While the repository is private:** GitHub offers required reviewers on a private repository only on Enterprise plans, and refuses them otherwise (the bootstrap then stops before changing anything in Cloudflare, and the bootstrap token stays live for the rerun). Either make the repository public and run `./bootstrap.sh --yes` again, or run `./bootstrap.sh --no-reviewer --yes`: the environment keeps `main` only and its secrets (that needs GitHub Pro or Team on a private repository), and merging the spike to `main` is the approval that starts the run. Once the repository is public, run `./bootstrap.sh --yes` again to add the reviewer.

Do this before the spike merges to `main`: a job that names a missing environment would create it unprotected (it would then fail for want of secrets; run the bootstrap and use **Re-run jobs**).

**Each run:** a push to `main` that touches this directory (other than this file) or the workflow starts `.github/workflows/route-spike.yml`, which waits for Stephen's approval of the `route-spike` environment. A newer push replaces a run still waiting. To run again, use **Re-run jobs** on the last run. The job takes about 20 to 30 minutes and stops starting new layouts after 50.

**The report** is in the run's job summary and in its log between `----- BEGIN ROUTE-SPIKE REPORT -----` and `----- END ROUTE-SPIKE REPORT -----`. It holds every `check.sh` table (and a second table 60 s later for any layout with a FAIL, to tell propagation lag from precedence), how long each deploy took to go live, and the zone inventory before and after. CI logs are public, so the inventory is an allowlisted projection (`lib/project.mjs`): record types and proxy status, routes and Custom Domains on the apex or the spike host with other Workers shown as `<worker>`, which hosts each rule applies to (never its expression), and the zone settings. Nothing in it needs redacting.

**Afterwards:** a follow-up PR copies the report into Observed above, writes D-44 [PROPOSED] and closes OQ-08, and deletes `route-spike.yml`. Then `./bootstrap.sh --remove --yes` deletes the environment; the CI token expires on its own within 7 days (or set `CLOUDFLARE_BOOTSTRAP_TOKEN` to revoke it at once).

**Locally, by hand (fallback).** The same run from a laptop, with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exported (the CI token's permissions):

```sh
cd infra/spikes/route-precedence
pnpm install --frozen-lockfile
./run.sh route-spike.stephengilboy.com          # prints the plan
./run.sh route-spike.stephengilboy.com --yes    # report also in .report/report.md
```

The single steps still work on their own (`preflight.sh`, `deploy.sh`, `check.sh`, `teardown.sh`; `teardown.sh --yes --force` finishes a teardown after a failed deploy). `preflight.sh` prints raw DNS contents and rule expressions, so its output must be redacted (D-06) before it goes anywhere public; `run.sh` never calls it.

**These scripts don't support the apex.** `deploy.sh`'s guard, and `run.sh`'s empty-host check, refuse a host that anything else serves, so `stephengilboy.com` itself is refused whenever anything serves it. An apex run would also put a hello Worker on `stephengilboy.com/mcp`, against D-18.

The directory stays in the repo as the record of this finding. Nothing in it is deployed after the spike.
