# INFRA-0001 finding: can Polyphony's Workers own their paths on stephengilboy.com?

Status: **done.** The documentation evidence is below, with the results of the automated run on 2026-12-07 (`run.sh`, from the temporary `route-spike` workflow, approved by Stephen) copied into "Observed". The recommendation is D-44 [PROPOSED] in `requirements/decisions.md`.

## Short answer

Yes, confirmed by the run. A Workers route beats a Custom Domain on the same hostname, and among overlapping routes the most specific pattern wins. So Cadence, Fermata and Overture can own their paths on a host whose other paths are served by a Custom Domain Worker, a less specific route or a proxied origin. The fallback in OQ-08 (`mcp.stephengilboy.com`) isn't needed. The apex needs a proxied DNS record before any route on it runs, and it has none today (see Observed and D-44).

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

From the `route-spike` workflow's run on 2026-12-07 (GitHub Actions run 47720179951, attempt 1, started 00:09 UTC, finished in 4 minutes), copied from the report in its log. **Every asserted case passed in every layout and route set**, teardown left the host empty, and the zone's inventory was identical before and after.

### Summary

| Layout | Route set | Ready after | Result |
| --- | --- | --- | --- |
| A (rest is a Custom Domain) | prefix | about 0 s | all asserted cases passed |
| A | exact | about 0 s | all asserted cases passed |
| B (rest is a `HOST/*` route) | prefix | about 0 s | all asserted cases passed |
| B | exact | about 10 s | all asserted cases passed |
| C (no rest Worker, a proxied placeholder origin) | prefix | about 10 s | all asserted cases passed |

In layout C, `rest(522)` means the request reached the placeholder origin, which doesn't answer: the expected "rest of the host" result.

### What the observed rows show

- **Routes beat a Custom Domain, and a more specific route beats `HOST/*`**, for every one of our patterns (layouts A and B). The fallback host in OQ-08 isn't needed.
- **The prefix set over-matches, as expected:** `/mcpx` reaches Cadence and `/chatter` reaches Overture. **The exact set drops real requests:** `/mcp?x=1`, `/chat?x=1` and bare `/oauth` go to the rest of the host.
- **Paths are case-sensitive:** `/MCP` and `/OAUTH/token` go to the rest of the host.
- **Odd spellings reach the owner:** `/%6Dcp`, `//mcp` and `/x/../mcp` reach Cadence in every layout, including the exact set, so they look normalized before routing (inferred: the check records which Worker answered, not the path it received). An encoded slash is not decoded: `/%2Fmcp` and `/.well-known/oauth-protected-resource%2Fmcp` go to the rest of the host, and `/mcp%2Fx` reaches Cadence under the prefix set (it starts with `/mcp`) but not the exact set.
- **HEAD, OPTIONS and POST follow the same route:** HEAD and OPTIONS (CORS preflight) on `/mcp`, `/oauth/token` and the authorization-server metadata reach their owner.
- **Plain `http://` reaches the route's Worker:** `http://…/mcp` reached Cadence. Always Use HTTPS is off on the zone today, so nothing redirects first.
- **Every discovery URL an MCP client tries reaches its owner** in both sets: `/.well-known/oauth-protected-resource/mcp` (with or without a trailing slash) is Cadence's, the root `/.well-known/oauth-protected-resource` is left to the rest of the host, and all five authorization-server forms (with and without the `/oauth` issuer path) are Fermata's.
- **New routes were live within about 10 seconds.** No layout needed the 60-second recheck.

### Limits of this run

- **The apex has no DNS record today.** The spike host had nothing on it either, and no Page Rule, dynamic redirect or origin rule covers either name, so the subdomain stood in for the apex as planned, as far as the token could read (see the next point). A route on the apex runs only once the apex has a proxied record (D-44).
- **The spike's token couldn't read every zone setting:** URL normalization and the transform rulesets returned HTTP 403, and the `http_request_redirect` (Bulk Redirects) phase HTTP 400. The normalization rows above show what the zone does today; they don't show which setting causes it. INFRA-0002's read-only check reads these with the right permission (D-44).
- **The path a Worker receives wasn't recorded.** The hello Workers report only who they are, so whether Cadence sees `//mcp` or `/mcp` is unknown. D-44's exact-match-plus-404 rule fails closed either way.

### Cleanup of earlier runs
```
Worker route-spike-cadence not present
Worker route-spike-fermata not present
Worker route-spike-overture not present
Worker route-spike-rest not present
verified: no spike Worker, Custom Domain or DNS record left for route-spike.stephengilboy.com
```
```
route-spike.stephengilboy.com: empty
```

### Inventory before
```
DNS stephengilboy.com (none)
DNS route-spike.stephengilboy.com (none)
DNS *.stephengilboy.com (none)
Workers routes covering these names: (none)
Custom Domains on these names: (none)
http_request_dynamic_redirect: (no rules)
http_request_transform: (could not read: HTTP 403)
http_request_late_transform: (could not read: HTTP 403)
http_request_origin: (no rules)
http_config_settings: (no rules)
http_request_redirect: (could not read: HTTP 400)
Page Rules covering these names: (none)
Always Use HTTPS: off
URL normalization: (could not read: HTTP 403)
```

### Layout A, prefix
Ready after about 0 s (nonce `A-prefix-47720179951-1`).
```
KIND     METHOD  URL                                                          EXPECTED  ACTUAL         RESULT
assert   GET     https://route-spike.stephengilboy.com/                       rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/about                  rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/mcp                    cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp/                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp?x=1                cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcpx                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/MCP                    rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/oauth                  fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/authorize?client_id=x fermata   fermata        PASS
assert   POST    https://route-spike.stephengilboy.com/oauth/token            fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/connect                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/connect/grants         overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat                   overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat?x=1               overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chatter                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp/ cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/.well-known/openid-configuration fermata   fermata        PASS
observe  GET     http://route-spike.stephengilboy.com/mcp                     ?         cadence        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%6Dcp                  ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com//mcp                   ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/x/../mcp               ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/mcp%2Fx                ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%2Fmcp                 ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource%2Fmcp ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/oauth/                 ?         fermata        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/connect/               ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/chat/                  ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/OAUTH/token            ?         rest           OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED

route-precedence check: all asserted cases passed (host route-spike.stephengilboy.com, prefix, layout A)
```

### Layout A, exact
Ready after about 0 s (nonce `A-exact-47720179951-1`).
```
KIND     METHOD  URL                                                          EXPECTED  ACTUAL         RESULT
assert   GET     https://route-spike.stephengilboy.com/                       rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/about                  rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/mcp                    cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp/                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp?x=1                rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/mcpx                   rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/MCP                    rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/oauth                  rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/authorize?client_id=x fermata   fermata        PASS
assert   POST    https://route-spike.stephengilboy.com/oauth/token            fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/connect                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/connect/grants         overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat                   overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat?x=1               rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/chatter                rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp/ cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/.well-known/openid-configuration fermata   fermata        PASS
observe  GET     http://route-spike.stephengilboy.com/mcp                     ?         cadence        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%6Dcp                  ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com//mcp                   ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/x/../mcp               ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/mcp%2Fx                ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%2Fmcp                 ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource%2Fmcp ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/oauth/                 ?         fermata        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/connect/               ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/chat/                  ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/OAUTH/token            ?         rest           OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED

route-precedence check: all asserted cases passed (host route-spike.stephengilboy.com, exact, layout A)
```

### Layout B, prefix
Ready after about 0 s (nonce `B-prefix-47720179951-1`).
```
KIND     METHOD  URL                                                          EXPECTED  ACTUAL         RESULT
assert   GET     https://route-spike.stephengilboy.com/                       rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/about                  rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/mcp                    cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp/                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp?x=1                cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcpx                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/MCP                    rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/oauth                  fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/authorize?client_id=x fermata   fermata        PASS
assert   POST    https://route-spike.stephengilboy.com/oauth/token            fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/connect                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/connect/grants         overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat                   overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat?x=1               overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chatter                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp/ cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/.well-known/openid-configuration fermata   fermata        PASS
observe  GET     http://route-spike.stephengilboy.com/mcp                     ?         cadence        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%6Dcp                  ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com//mcp                   ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/x/../mcp               ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/mcp%2Fx                ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%2Fmcp                 ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource%2Fmcp ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/oauth/                 ?         fermata        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/connect/               ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/chat/                  ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/OAUTH/token            ?         rest           OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED

route-precedence check: all asserted cases passed (host route-spike.stephengilboy.com, prefix, layout B)
```

### Layout B, exact
Ready after about 10 s (nonce `B-exact-47720179951-1`).
```
KIND     METHOD  URL                                                          EXPECTED  ACTUAL         RESULT
assert   GET     https://route-spike.stephengilboy.com/                       rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/about                  rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/mcp                    cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp/                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp?x=1                rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/mcpx                   rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/MCP                    rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/oauth                  rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/authorize?client_id=x fermata   fermata        PASS
assert   POST    https://route-spike.stephengilboy.com/oauth/token            fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/connect                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/connect/grants         overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat                   overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat?x=1               rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/chatter                rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp/ cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource rest      rest           PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/.well-known/openid-configuration fermata   fermata        PASS
observe  GET     http://route-spike.stephengilboy.com/mcp                     ?         cadence        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%6Dcp                  ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com//mcp                   ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/x/../mcp               ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/mcp%2Fx                ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%2Fmcp                 ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource%2Fmcp ?         rest           OBSERVED
observe  GET     https://route-spike.stephengilboy.com/oauth/                 ?         fermata        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/connect/               ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/chat/                  ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/OAUTH/token            ?         rest           OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED

route-precedence check: all asserted cases passed (host route-spike.stephengilboy.com, exact, layout B)
```

### Layout C, prefix
Ready after about 10 s (nonce `C-prefix-47720179951-1`).
```
KIND     METHOD  URL                                                          EXPECTED  ACTUAL         RESULT
assert   GET     https://route-spike.stephengilboy.com/                       rest      rest(522)      PASS
assert   GET     https://route-spike.stephengilboy.com/about                  rest      rest(522)      PASS
assert   GET     https://route-spike.stephengilboy.com/mcp                    cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp/                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcp?x=1                cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/mcpx                   cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/MCP                    rest      rest(522)      PASS
assert   GET     https://route-spike.stephengilboy.com/oauth                  fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/authorize?client_id=x fermata   fermata        PASS
assert   POST    https://route-spike.stephengilboy.com/oauth/token            fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/connect                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/connect/grants         overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat                   overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chat?x=1               overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/chatter                overture  overture       PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource/mcp/ cadence   cadence        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource rest      rest(522)      PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/.well-known/openid-configuration/oauth fermata   fermata        PASS
assert   GET     https://route-spike.stephengilboy.com/oauth/.well-known/openid-configuration fermata   fermata        PASS
observe  GET     http://route-spike.stephengilboy.com/mcp                     ?         cadence        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/mcp                    ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%6Dcp                  ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com//mcp                   ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/x/../mcp               ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/mcp%2Fx                ?         cadence        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/%2Fmcp                 ?         rest(522)      OBSERVED
observe  GET     https://route-spike.stephengilboy.com/.well-known/oauth-protected-resource%2Fmcp ?         rest(522)      OBSERVED
observe  GET     https://route-spike.stephengilboy.com/oauth/                 ?         fermata        OBSERVED
observe  GET     https://route-spike.stephengilboy.com/connect/               ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/chat/                  ?         overture       OBSERVED
observe  GET     https://route-spike.stephengilboy.com/OAUTH/token            ?         rest(522)      OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/oauth/token            ?         fermata        OBSERVED
observe  HEAD    https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED
observe  OPTIONS https://route-spike.stephengilboy.com/.well-known/oauth-authorization-server ?         fermata        OBSERVED

route-precedence check: all asserted cases passed (host route-spike.stephengilboy.com, prefix, layout C)
```

### Teardowns and empty-host waits
These aren't in the report; they are in the job's log. Between layouts (after A exact, B exact and C prefix) the log lists every route, Custom Domain, placeholder AAAA record and Worker deleted, then `verified: no spike Worker, Custom Domain or DNS record left for route-spike.stephengilboy.com` and `route-spike.stephengilboy.com: empty`. Between the two route sets of one layout, the deploy step removed only the three Polyphony Workers and their routes, and the rest of the host stayed up. The workflow's `always()` backstop step then found nothing left to delete.

### Inventory after, compared with before
```
DNS stephengilboy.com (none)
DNS route-spike.stephengilboy.com (none)
DNS *.stephengilboy.com (none)
Workers routes covering these names: (none)
Custom Domains on these names: (none)
http_request_dynamic_redirect: (no rules)
http_request_transform: (could not read: HTTP 403)
http_request_late_transform: (could not read: HTTP 403)
http_request_origin: (no rules)
http_config_settings: (no rules)
http_request_redirect: (could not read: HTTP 400)
Page Rules covering these names: (none)
Always Use HTTPS: off
URL normalization: (could not read: HTTP 403)
```

Inventory before and after: identical.

## Recommendation (D-44 [PROPOSED])

**Use the prefix form, and have each Worker answer 404 for any path it doesn't own.** The run confirmed the trade-off below: the exact form sent `/mcp?x=1` and `/chat?x=1` to the rest of the host (a pattern matches the query string), and bare `/oauth` too (the exact set had only `/oauth/*`).

| Worker | Routes on `stephengilboy.com` | Paths it serves; everything else under its routes is 404 |
| --- | --- | --- |
| Cadence | `/mcp*`, `/.well-known/oauth-protected-resource/mcp*` | `/mcp`, `/mcp/...`, `/.well-known/oauth-protected-resource/mcp` |
| Fermata | `/oauth*`, `/.well-known/oauth-authorization-server*`, `/.well-known/openid-configuration*` | `/oauth/...` endpoints, the two metadata documents (with or without a `/oauth` issuer path suffix) |
| Overture | `/connect*`, `/chat*` | `/connect`, `/connect/...`, `/chat`, `/chat/...` |

D-80 (decided after this run) adds Overture's exact routes `/`, `/llms.txt` and `/.well-known/ai-catalog.json`. The run didn't include them: D-44 carries them, notes that an exact route misses `/?ref=x`, and leaves proving that an exact `/` catches no other path to a later run (FU-081).

The trade-off: the exact form never over-matches, but `/mcp?x=1` or `/chat?ref=...` would fall through to whatever serves the rest of the host, which breaks real requests in a way nobody notices until a client adds a query string. The prefix form over-matches (`/mcpx`, `/chatter`), but that is harmless when the owning Worker refuses any path it doesn't serve, and the refusal is a few lines in each shell plus a test. A lost request is a silent failure; an over-match is a loud 404 in our own code.

Every Polyphony Worker also sets `workers_dev: false` and `preview_urls: false`, so the routed host is the only way in.

**Plain HTTP and odd spellings.** The run showed that a route's Worker receives plain `http://` requests (Always Use HTTPS is off on the zone today), and that `/%6Dcp`, `//mcp` and `/x/../mcp` arrive at Cadence while an encoded slash stays encoded. So each Worker refuses plain HTTP itself, whatever the zone setting, and matches its paths exactly, answering 404 to anything else that reaches it (`/mcpx`, `/mcp%2Fx`). Always Use HTTPS is a zone-wide setting: if it is turned on, the edge redirects plain HTTP on every path, very likely before the route's Worker runs, so it pre-empts the Workers' refusal. D-44 doesn't require it; the protection that matters is that every URL Polyphony advertises is `https://`.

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

**Each run:** a push to `main` that touched this directory (other than this file) or the workflow started `.github/workflows/route-spike.yml`, which waited for Stephen's approval of the `route-spike` environment. The workflow was deleted after the 2026-12-07 run (it ran in 4 minutes). To run again, restore it from the commit that added it (squash `4ff06b3`, "Route precedence spike (#3)") in a PR, rerun the bootstrap if the token has expired, and delete it again afterwards.

**The report** is in the run's job summary and in its log between `----- BEGIN ROUTE-SPIKE REPORT -----` and `----- END ROUTE-SPIKE REPORT -----`. It holds every `check.sh` table (and a second table 60 s later for any layout with a FAIL, to tell propagation lag from precedence), how long each deploy took to go live, and the zone inventory before and after. CI logs are public, so the inventory is an allowlisted projection (`lib/project.mjs`): record types and proxy status, routes and Custom Domains on the apex or the spike host with other Workers shown as `<worker>`, which hosts each rule applies to (never its expression), and the zone settings. Nothing in it needs redacting.

**Afterwards:** the follow-up PR copied the report into Observed above, wrote D-44 [PROPOSED], closed OQ-08 and deleted `route-spike.yml`. Then `./bootstrap.sh --remove --yes` deletes the environment; the CI token expires on its own within 7 days (or set `CLOUDFLARE_BOOTSTRAP_TOKEN` to revoke it at once).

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
