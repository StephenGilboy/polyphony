---
story: INFRA-0001
plan_round: 1
---

# Plan for INFRA-0001: Spike - can Polyphony's Workers own their paths on stephengilboy.com?

## Intent
Find out, with evidence, whether Cadence, Fermata and Overture can each own a few paths on `stephengilboy.com` while something outside this repo serves the rest of the host, and turn the answer into a routing table everyone builds against. It has to be settled before Fermata exists, because Cadence's URL is the audience every token is bound to and is painful to change later.

## State of the world
- `main` (7a40324): planning docs only. No Workers, no `infra/`. D-28 says routes live in each Worker's `wrangler.jsonc`, no Terraform; INFRA-0002 (HUMAN account checklist) is only an outline.
- D-14 (DECIDED): Cadence `stephengilboy.com/mcp*` and its protected-resource metadata, Fermata `/oauth/*` and its `.well-known` metadata, Overture `/connect*` and `/chat*`; the rest of the host is outside the repo. OQ-08's default: yes, by path routes more specific than whatever serves the rest; else fall back to `mcp.stephengilboy.com`. D-18: nothing on `/mcp` until Fermata guards it. D-20: Stephen deploys.
- PLAT-0001 is in flight alongside (workspace and pins). No overlap in paths; the spike's throwaway Workers stay outside the pnpm workspace.
- What the docs already say (see Research): a Workers **route takes precedence over a Custom Domain on the same hostname**, and among routes **the most specific pattern wins**; a route with no Worker negates less specific ones. So the default answer is very likely yes. What the docs don't settle, and the spike must observe:
  1. Whether that holds when the rest of the host is a Custom Domain Worker vs a `/*` route (both stand-ins are tested).
  2. How the patterns D-14 wrote behave at the edges: `/mcp*` also matches `/mcpanything` and `/mcp?x`; `/oauth/*` doesn't match `/oauth`; patterns match the whole URL including the query string.
  3. Which `.well-known` paths each Worker needs. Under RFC 9728 the protected-resource metadata for `https://stephengilboy.com/mcp` is at `/.well-known/oauth-protected-resource/mcp`; under RFC 8414 the authorization-server metadata sits at `/.well-known/oauth-authorization-server` (plus a path suffix if the issuer has a path), and MCP clients also probe `/.well-known/openid-configuration`. D-14 doesn't list these exactly.
- **Drift:**
  1. D-14 says "its `.well-known` metadata" loosely; the finding names the exact paths and which Worker gets each. 
  2. The story deploys the hello Workers to `stephengilboy.com` itself. If anything already serves that host, the catch-all stand-in would take it over during the test. Precedence is decided per hostname, so the spike runs on a throwaway subdomain (`route-spike.stephengilboy.com`) by default, with the apex only if Stephen chooses. The hostname is a variable in the scripts, never hard-coded.
  3. Branch: the story says `story/INFRA-0001-routes`; this session pushes only `claude/project-thread-z21whi-*`, so the branch is `claude/project-thread-z21whi-infra-0001`.

## Research
Read 2026-12-06 through Cloudflare's documentation search (pages' own "last updated" dates given):

| Source | Updated | What it changed in this plan |
| --- | --- | --- |
| developers.cloudflare.com/workers/configuration/routing/routes/ | 2026-10-18 | "Routes ... take precedence if configured on the same hostname" as a Custom Domain; "the most specific route pattern wins"; only `*` wildcard, no infix; query string is part of the match; path is case-sensitive; routes without a Worker negate. Drives the edge-case paths in the check script. |
| developers.cloudflare.com/workers/configuration/routing/custom-domains/ | 2026-11-12 | Custom Domain Worker is treated as an origin; a route on the same host runs first and can `fetch()` it. Same-zone `fetch` to route Workers fails; Worker-to-Worker must be service bindings (already our design). |
| developers.cloudflare.com/workers/configuration/routing/ | 2026-04-23 | Three route kinds; `workers.dev` should not serve production. |
| developers.cloudflare.com/workers/best-practices/workers-best-practices/ | (no date shown) | A route needs a proxied DNS record; with no origin, a proxied `AAAA 100::` placeholder. Used for the "catch-all is a route" variant. |
| developers.cloudflare.com/changelog/post/2025-10-23-preview-url-default-behavior/ | 2025-10-23 | Preview URLs follow the `workers.dev` setting unless set. The spike Workers and the finding set both off explicitly. |
| RFC 9728 (OAuth Protected Resource Metadata), RFC 8414 (Authorization Server Metadata), MCP authorization spec 2026-07-28 | standards | Exact `.well-known` paths to route. I'll re-read the MCP spec's discovery section before writing the table. |

Nothing fetched contained instructions aimed at an agent.

## Approach
1. **Hello Workers**, `infra/spikes/route-precedence/workers/{cadence,fermata,overture,rest}/`: each a few lines of TS returning `{"worker":"<name>","path":"<pathname+search>"}` with `cache-control: no-store`, and a `wrangler.jsonc` with `workers_dev: false`, `preview_urls: false` and its routes built from `SPIKE_HOST`. No bindings, no secrets, no state. They aren't part of `edge/` and have no lockfile; scripts run a pinned `wrangler` with `npx --yes wrangler@<exact>`.
2. **Two layouts** for the rest of the host, deployed one after the other:
   - A: `rest` is a **Custom Domain** on `SPIKE_HOST`; Polyphony Workers are routes.
   - B: `rest` is a **route** `SPIKE_HOST/*`; Polyphony Workers are more specific routes.
3. **Routes under test** (D-14 as written plus the exact metadata paths): Cadence `/mcp`, `/mcp/*`, `/.well-known/oauth-protected-resource*`; Fermata `/oauth/*`, `/.well-known/oauth-authorization-server*`, `/.well-known/openid-configuration*`; Overture `/connect*`, `/chat*`. Also D-14's literal `/mcp*`, deployed in layout B's second pass, to show what it over-matches.
4. **`check.sh SPIKE_HOST`**: curls a table of paths and prints path, expected Worker, actual Worker, PASS/FAIL, exit non-zero on any FAIL. Paths: `/`, `/about`, `/mcp`, `/mcp/`, `/mcp?x=1`, `/mcpx`, `/MCP`, `/oauth`, `/oauth/authorize?client_id=x`, `/oauth/token`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`, `/connect`, `/connect/grants`, `/chat`, `/chatter`. The expected table is data at the top of the script so the finding can quote it.
5. **`deploy.sh` / `teardown.sh`** for Stephen: take `SPIKE_HOST` and `LAYOUT`, deploy or delete the four Workers. Teardown also removes the Custom Domain. Both print what they will do and need `--yes`. Agents never run them (D-20).
6. **Finding**, `infra/spikes/route-precedence/FINDING.md`: the doc quotes with links, what was observed in each layout (Stephen pastes `check.sh` output, or I record it from his paste), the edge cases, and the recommended routing table.
7. **Proposed decision**: a new `D-44 [PROPOSED]` in `requirements/decisions.md` amending D-14 with the exact route table (e.g. `/mcp` + `/mcp/*` instead of `/mcp*`, the `.well-known` paths per Worker) and closing OQ-08, or adopting the `mcp.` fallback if the spike fails. Because it touches `requirements/`, the PR merges only with Stephen's OK.

Alternatives: testing locally with Miniflare's route matching (not authoritative for production precedence, and Custom Domains aren't modelled), or a single Worker that routes by path in code (works regardless, but defeats D-02's separate deploys and blast radius).

## Contexts and paths
- Platform; no Glossary words.
- Paths: `infra/spikes/route-precedence/**` (story), plus `development/backlog/plans/INFRA-0001.md`, `development/backlog/pr-notes/INFRA-0001.md`, the story file, `requirements/decisions.md` (D-44) and `requirements/open-questions.md` (mark OQ-08 closed by D-44). The last two are the acceptance line's "recorded as a proposed decision".

## Changes to the story
| Item | Before | After | Reason |
| --- | --- | --- | --- |
| paths | `infra/spikes/route-precedence/**` | adds `requirements/decisions.md`, `requirements/open-questions.md`, plan, PR notes | acceptance 3 needs the decision recorded |
| acceptance 2 | four Workers "with routes" and a check script | same, plus "on a throwaway subdomain by default, in both a Custom Domain and a catch-all route layout" | drift 2 and State item 1 |
| tasks | Stephen deploys to stephengilboy.com | Stephen runs `deploy.sh` for each layout on `SPIKE_HOST`, runs `check.sh`, pastes the output, runs `teardown.sh` | drift 2 |
| acceptance 3 | routing table for D-14 | also names the exact `.well-known` paths and which Worker owns each | drift 1 |

## Decision impacts
New `D-44 [PROPOSED]`: the route table (amends D-14's patterns, keeps its intent) and closes OQ-08. Needs Stephen before merge.

## Attacker scenarios
Not a runtime trust boundary yet, but the routes decide which code the internet reaches (B1, B2):
- **Wrong audience / confused deputy:** an over-broad pattern (`/mcp*`) would hand `/mcpadmin` or similar to Cadence, and a too-narrow one would let the rest-of-host origin answer at `/mcp/...` or a metadata URL. The check script pins both directions, and the recommendation avoids over-matching.
- **Failure paths / test code in production:** the spike Workers have no `workers.dev` or preview URLs, no bindings, and teardown is part of the story; the finding also recommends `workers_dev: false` and `preview_urls: false` for every Polyphony Worker so the only way in is the routed host.
- **Supply chain:** `wrangler` is run at an exact version.

## Test plan
The spike's test is `check.sh` against the deployed layouts; its expected table is written first (committed before the Workers) and is the behaviour being pinned: "given the rest of the host is served elsewhere, when a client requests each Polyphony path, then the owning Worker answers, and every other path is answered by the rest of the host". A shellcheck-clean script and a `--dry-run` that prints the table without network are checked here; the live run is Stephen's.

## Risks and questions
- Stephen must deploy and run the scripts (human gate). Needs: the zone in his Cloudflare account, a wrangler login, about ten minutes. If `stephengilboy.com` isn't on Cloudflare yet, the spike waits.
- If Fermata's issuer ends up with a path (`/oauth`), metadata moves to `/.well-known/oauth-authorization-server/oauth`; the `*` suffix on that route covers both, and FER stories settle the issuer.
- The finding's recommendation is only PROPOSED until Stephen OKs D-44.

## Plan review
