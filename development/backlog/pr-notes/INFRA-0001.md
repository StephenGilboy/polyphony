# PR notes: INFRA-0001 route-precedence spike

## What was built
- `infra/spikes/route-precedence/`: four hello Workers (`cadence`, `fermata`, `overture`, `rest`) that answer only with who they are (JSON, `nosniff`, `no-store`, an `x-spike-worker` header). Each has a `wrangler.template.jsonc` that `lib/cf.mjs render` fills with the routes for a layout (A: rest is a Custom Domain, B: rest is a `/*` route, C: no rest Worker) and a route set (`prefix` or `exact`, `lib/routes.mjs`), with `workers_dev` and `preview_urls` off.
- `check.sh HOST ROUTESET LAYOUT`: the route-precedence check. In layouts A and B a rest-of-host case passes only when the `rest` Worker answers. It holds the expected owner of every case for both route sets as data, asserts documented cases, records undocumented ones as OBSERVED, and reports DNS or connection failures as UNREACHABLE. `--dry-run` prints the cases; `--expect-none` proves nothing reaches a Polyphony stand-in.
- `preflight.sh` (read-only inventory), `deploy.sh` and `teardown.sh`. Each prints its plan and changes nothing without `--yes`. Before any write, `deploy.sh` runs a read-only guard (`lib/guard.mjs`) and refuses if the host has any DNS record, Custom Domain or Workers route the spike didn't create. Teardown deletes routes explicitly, runs `--expect-none` while the rest of the host still answers, and only then removes `rest`, its Custom Domain or route, and the DNS record the spike created; it ends by verifying nothing is left. `--force` finishes a teardown after a failed deploy. It never touches records it didn't create.
- `FINDING.md`: the documentation evidence with quotes, what the docs leave open, the route sets, placeholders for observed output, a provisional recommendation and the runbook.

## How it's tested
- `tests/check.test.sh` (26 checks): `check.sh` runs against a stub `curl` on `PATH`. It reports PASS for a host that behaves as documented (both route sets), FAIL for a wrong owner, treats a redirect with no spike header as the rest of the host only in layout C, FAILs rest-expected cases when the `rest` Worker is missing (522) or a stand-in throws (header-less 500) in layouts A and B, refuses an unknown layout, reports UNREACHABLE on asserted cases and only records it on observe-only ones, and in `--expect-none` mode fails on a leftover stand-in or an unreachable host. Breaking `check.sh`'s PASS logic makes 8 of these fail.
- `tests/render.test.sh` (28 checks): every layout and route set renders configs with only spike-host routes and no `workers.dev` or preview URL, layout C has no rest Worker, and `wrangler deploy --dry-run` accepts the rendered configs for layout B (routes) and layout A (Custom Domain).
- `tests/guard.test.sh` (26 checks): against a stubbed Cloudflare API (`tests/stub/fetch.mjs`, loaded only by tests), `deploy.sh` refuses every layout when the host has a foreign DNS record, a foreign Custom Domain, a zone-wide route or a Worker-less route, and writes nothing; it allows a host holding only the spike's own resources or a route on another host; it refuses the apex when something serves it. A full teardown reports success only when nothing is left, and names a Worker that survived deletion.
- `shellcheck` is clean on every script. No network in tests.
- The live behaviour is Stephen's run (human gate).

## Deviations from the approved plan
All are recorded with reasons in the plan's "Changes during build" section.
- `check.sh` takes the layout, and `deploy.sh` has a guard against taking over a host in use (code review round 1). The scripts therefore don't support the apex.
- The deploy scripts call the Cloudflare API through a small Node helper (`lib/cf.mjs`, no dependencies) rather than `curl` plus `jq`, so nothing beyond Node and pnpm is needed and the token is only ever in an `Authorization` header.
- `deploy.sh` removes any spike Polyphony Workers before deploying, so moving from the prefix set to the exact set within a layout needs no manual step.
- D-44 is not written yet. Its text depends on the observed results, so it is added after Stephen's run, in this PR, before merge.

## New dependencies
- `wrangler` 4.171.0 (exact), in the spike's own `package.json` and `pnpm-lock.yaml`, not the edge workspace. It is needed to deploy the hello Workers. `pnpm audit` found no known vulnerabilities on 2026-12-06. `allowBuilds` sets `esbuild` and `workerd` to false: deploying needs neither install script.

## Blockers
- **The live run is automated now** (amendment in PR 10, `pr-notes/INFRA-0001-ci-run.md`): Stephen runs `bootstrap.sh` once, this PR merges, and he approves the `route-spike` run. That replaces the hand-run runbook.
- **Acceptance line 3 stays open after this PR merges** (changes code review round 1, item 4): the run can only happen from `main`, so this PR merges with Observed pending and the story stays open. A follow-up PR copies the run's report into Observed, writes D-44 [PROPOSED] and the OQ-08 close-out (both need Stephen's OK), deletes `route-spike.yml`, and gets the code re-review.
- Before merging, bring `main` into this branch: the workflow installs pnpm through `main`'s `development/scripts/lib/bootstrap` and is checked by `main`'s gate.
- Branch is `claude/project-thread-z21whi-infra-0001`, not `story/INFRA-0001-routes`, because this session can only push `claude/` branches.
- For the Orchestrator: PLAT-0001's plan says the spike Workers "are deleted after the spike". This story keeps the spike directory as the record, and nothing in it is deployed afterwards. PLAT-0002's gate should decide whether it runs `infra/spikes/**` tests and shellcheck (follow-up).

## Surprises
- The query string is part of the route match, so the obvious "exact" patterns (`/mcp` plus `/mcp/*`) silently send `/mcp?x=1` to whatever serves the rest of the host.
- Cloudflare says "most specific wins" but doesn't define specificity anywhere; only observation settles it for our patterns.
- MCP discovery now spans up to three authorization-server URLs and two protected-resource URLs, and the issuer string must match exactly. That ties Fermata's issuer choice to the routes.
- pnpm 12 refuses to finish an install with unapproved dependency build scripts. Setting them to `false` in `allowBuilds` is the explicit "no".
- A `/*` route on a host with no real origin needs a proxied `AAAA 100::` placeholder record; without it, the route never runs.

## Follow-up: the run's results, D-44 and OQ-08

The `route-spike` run (GitHub Actions run 47720179951, 2026-12-07, approved by Stephen) passed every asserted case in all three layouts and both route sets (five sections) in 4 minutes, left the spike host empty, and found the zone's inventory identical before and after.

- `FINDING.md`: Observed sections filled from the report (tables copied as printed), a summary of what the observed rows show and the run's limits, status set to done, recommendation and runbook updated.
- `requirements/decisions.md`: D-44 [PROPOSED], the route table. It keeps the provisional recommendation (prefix routes, each Worker 404s anything it doesn't own) and adds what the run showed: every advertised URL is `https://` and each Worker refuses plain HTTP itself (Always Use HTTPS is off today and `http://` reaches the Worker; the setting is host-wide, so D-44 doesn't require it), matches paths case-sensitively and treats an encoded slash as not its path, and handles `OPTIONS` and `HEAD`; the apex needs a proxied record that isn't Polyphony's; INFRA-0002 reads the zone rules and settings the spike's token couldn't.
- Follow-ups to file in `followups.md` with the next backlog docs PR (that file isn't in this story's paths): INFRA-0002's read-only check reads URL normalization, transform and Bulk Redirect rules and Always Use HTTPS, and asserts nothing rewrites or redirects Polyphony's paths; INFRA-0004's production deploy stops with a clear message if the apex isn't proxied; each Worker's first story adds the plain-HTTP refusal, the exact-path 404 and the `https://`-only URL test from D-44.
- `requirements/open-questions.md`: OQ-08 closed by D-44. `readiness.md` regenerated (INFRA-0001 no longer waits on OQ-08).
- `.github/workflows/route-spike.yml` deleted, as planned; `run.sh`'s header now says it ran once from it. The `route-spike` environment and its secrets are removed after merge (`bootstrap.sh --remove --yes`, or the API); the CI token expires 2026-12-13 regardless.
- D-80 (merged while this PR was open) moved Overture onto `/` (exact), `/llms.txt` and `/.well-known/ai-catalog.json`. D-44's table carries those rows. The run didn't test them, so FU-081's proof that an exact `/` route catches no other path stays open, for a re-run before Overture's first deploy. An exact `/` misses `/?ref=x`, which D-44 accepts for the home page.
- This PR touches `requirements/`, so Stephen merges it. With it, acceptance line 3 is met and the story is done.
- FU-025 (dependabot directory for the spike) was done in PR 3; it can be marked done the next time `followups.md` is edited.

### Surprises (from the run)
- Always Use HTTPS is off on the zone, and a route's Worker gets plain `http://` requests. A Worker can't rely on the zone to keep tokens off plain HTTP.
- `/%6Dcp`, `//mcp` and `/x/../mcp` reach Cadence even under exact routes, so the edge appears to normalize before matching routes, but `%2F` stays encoded, so `/mcp%2Fx` matches `/mcp*` and lands in Cadence as a path Cadence must refuse.
- The apex has no DNS record yet. Routes on it won't run until something gives it a proxied record.
- The spike's token (Zone Read plus DNS and Workers permissions) couldn't read URL normalization or the transform rulesets (403), and the Bulk Redirects phase returned 400.
