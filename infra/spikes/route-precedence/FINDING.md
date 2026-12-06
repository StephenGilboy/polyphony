# INFRA-0001 finding: can Polyphony's Workers own their paths on stephengilboy.com?

Status: **draft.** The documentation evidence and the provisional table are below. The observed results come from Stephen's live run of the route-precedence check (Runbook) and are pasted into the "Observed" sections. The recommendation becomes D-44 [PROPOSED] only after that run.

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

<!-- Stephen: paste each command's full output below, as is. -->

### Pre-flight (before)
_Pending Stephen's run._

### Layout A, prefix
_Pending._

### Layout A, exact
_Pending._

### Layout A, teardown
_Pending._

### Layout B, prefix
_Pending._

### Layout B, exact
_Pending._

### Layout B, teardown
_Pending._

### Layout C (only if needed)
_Pending._

### Pre-flight (after), diff against before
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

Agents never run these (D-20). About twenty minutes.

Before starting, check four things:
- The `stephengilboy.com` zone is in your Cloudflare account.
- You have Node and pnpm 12.26.0.
- You have an API token for the zone with: Zone Read, DNS Edit, Workers Routes Edit, account Workers Scripts Edit, plus read access to Zone Settings, Page Rules and the rulesets. A separate read-only token is enough for `preflight.sh`.
- `route-spike.stephengilboy.com` doesn't exist yet. `deploy.sh` checks this itself and refuses, before changing anything, if the host has any DNS record, Custom Domain or Workers route the spike didn't create.

**These scripts don't support the apex.** Because of that guard, `deploy.sh` refuses `stephengilboy.com` itself whenever anything already serves it. An apex run (only the three Polyphony stand-ins, with the real site as the rest of the host) would also put a hello Worker on `stephengilboy.com/mcp`, against D-18; it isn't scripted here.

```sh
cd infra/spikes/route-precedence
pnpm install --frozen-lockfile
export CLOUDFLARE_API_TOKEN=...      # in your shell only
export CLOUDFLARE_ACCOUNT_ID=...
HOST=route-spike.stephengilboy.com

./preflight.sh "$HOST" | tee /tmp/preflight-before.txt

./deploy.sh "$HOST" A prefix          # read the plan, then:
./deploy.sh "$HOST" A prefix --yes
sleep 30; ./check.sh "$HOST" prefix A
./deploy.sh "$HOST" A exact --yes
sleep 30; ./check.sh "$HOST" exact A
./teardown.sh "$HOST" --yes

./deploy.sh "$HOST" B prefix --yes
sleep 30; ./check.sh "$HOST" prefix B
./deploy.sh "$HOST" B exact --yes
sleep 30; ./check.sh "$HOST" exact B
./teardown.sh "$HOST" --yes

# Only if pre-flight shows the apex is a proxied non-Worker origin:
# ./deploy.sh "$HOST" C prefix --yes; sleep 30; ./check.sh "$HOST" prefix C; ./teardown.sh "$HOST" --yes

./preflight.sh "$HOST" | tee /tmp/preflight-after.txt
diff /tmp/preflight-before.txt /tmp/preflight-after.txt
```

Paste every output into the Observed sections, or into the PR. A FAIL from `check.sh` is a result, not a mistake: paste it too. If `teardown.sh` stops at its `--expect-none` step, leave things as they are and paste the output. If a deploy failed part-way (for example the Custom Domain never came up), `./teardown.sh "$HOST" --yes --force` finishes the teardown; it still ends by verifying nothing is left.

**Redact before pasting (D-06).** This repo will be public. `preflight.sh` prints DNS record contents and rule expressions: replace origin IP addresses, hostnames of other services and anything else private with `<redacted>` before the output goes into this file or the PR. `check.sh` output is safe to paste as it is.

The directory stays in the repo as the record of this finding. Nothing in it is deployed after the spike.
