# PR notes: INFRA-0001 route-precedence spike

## What was built
- `infra/spikes/route-precedence/`: four hello Workers (`cadence`, `fermata`, `overture`, `rest`) that answer only with who they are (JSON, `nosniff`, `no-store`, an `x-spike-worker` header). Each has a `wrangler.template.jsonc` that `lib/cf.mjs render` fills with the routes for a layout (A: rest is a Custom Domain, B: rest is a `/*` route, C: no rest Worker) and a route set (`prefix` or `exact`, `lib/routes.mjs`), with `workers_dev` and `preview_urls` off.
- `check.sh`: the route-precedence check. It holds the expected owner of every case for both route sets as data, asserts documented cases, records undocumented ones as OBSERVED, and reports DNS or connection failures as UNREACHABLE. `--dry-run` prints the cases; `--expect-none` proves nothing reaches a Polyphony stand-in.
- `preflight.sh` (read-only inventory), `deploy.sh` and `teardown.sh`. Each prints its plan and changes nothing without `--yes`. Teardown deletes routes explicitly, runs `--expect-none` while the rest of the host still answers, and only then removes `rest`, its Custom Domain or route, and the DNS record the spike created. It never touches records it didn't create.
- `FINDING.md`: the documentation evidence with quotes, what the docs leave open, the route sets, placeholders for observed output, a provisional recommendation and the runbook.

## How it's tested
- `tests/check.test.sh` (20 checks): `check.sh` runs against a stub `curl` on `PATH`. It reports PASS for a host that behaves as documented (both route sets), FAIL for a wrong owner, treats a redirect with no spike header as the rest of the host, reports UNREACHABLE on asserted cases and only records it on observe-only ones, and in `--expect-none` mode fails on a leftover stand-in or an unreachable host. Breaking `check.sh`'s PASS logic makes 8 of these fail.
- `tests/render.test.sh` (26 checks): every layout and route set renders configs with only spike-host routes and no `workers.dev` or preview URL, layout C has no rest Worker, and `wrangler deploy --dry-run` accepts the rendered configs.
- `shellcheck` is clean on every script. No network in tests.
- The live behaviour is Stephen's run (human gate).

## Deviations from the approved plan
- The deploy scripts call the Cloudflare API through a small Node helper (`lib/cf.mjs`, no dependencies) rather than `curl` plus `jq`, so nothing beyond Node and pnpm is needed and the token is only ever in an `Authorization` header.
- `deploy.sh` removes any spike Polyphony Workers before deploying, so moving from the prefix set to the exact set within a layout needs no manual step.
- D-44 is not written yet. Its text depends on the observed results, so it is added after Stephen's run, in this PR, before merge.

## New dependencies
- `wrangler` 4.171.0 (exact), in the spike's own `package.json` and `pnpm-lock.yaml`, not the edge workspace. It is needed to deploy the hello Workers. `pnpm audit` found no known vulnerabilities on 2026-12-06. `allowBuilds` sets `esbuild` and `workerd` to false: deploying needs neither install script.

## Blockers
- **Stephen's live run** (FINDING.md, Runbook) on `route-spike.stephengilboy.com`. Then D-44 [PROPOSED] and OQ-08 closed, both needing his OK.
- Branch is `claude/project-thread-z21whi-infra-0001`, not `story/INFRA-0001-routes`, because this session can only push `claude/` branches.
- For the Orchestrator: PLAT-0001's plan says the spike Workers "are deleted after the spike". This story keeps the spike directory as the record, and nothing in it is deployed afterwards. PLAT-0002's gate should decide whether it runs `infra/spikes/**` tests and shellcheck (follow-up).

## Surprises
- The query string is part of the route match, so the obvious "exact" patterns (`/mcp` plus `/mcp/*`) silently send `/mcp?x=1` to whatever serves the rest of the host.
- Cloudflare says "most specific wins" but doesn't define specificity anywhere; only observation settles it for our patterns.
- MCP discovery now spans up to three authorization-server URLs and two protected-resource URLs, and the issuer string must match exactly. That ties Fermata's issuer choice to the routes.
- pnpm 12 refuses to finish an install with unapproved dependency build scripts. Setting them to `false` in `allowBuilds` is the explicit "no".
- A `/*` route on a host with no real origin needs a proxied `AAAA 100::` placeholder record; without it, the route never runs.
