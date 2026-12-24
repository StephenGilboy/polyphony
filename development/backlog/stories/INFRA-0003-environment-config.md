---
id: INFRA-0003
context: Platform
epic: INFRA
title: Environment config and naming for every Worker
status: done
type: infra
wave: 3
branch: story/INFRA-0003-environments
model_tier: top
paths:
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - edge/packages/testkit/**
  - development/backlog/STORY-TEMPLATE.md
  - edge/pnpm-lock.yaml
  - development/backlog/followups.md
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/backlog-lint.py
  - development/scripts/tests/backlog-lint/backlog-lint.test.sh
  - development/backlog/stories/INFRA-0003-environment-config.md
  - development/backlog/plans/INFRA-0003.md
  - development/backlog/pr-notes/INFRA-0003.md
depends_on: [PLAT-0002, INFRA-0001]
decisions: [D-46, D-47, D-14, D-18, D-02, D-06, D-80, D-82, D-44, D-104]
blocked_by_oq: []
acceptance:
  - "Given a Worker's wrangler.jsonc, then its top level is named polyphony-<component>-local with no routes, and env.staging and env.production each set their own name, polyphony-<component>-<environment>; component is the Worker's directory under edge/workers/; the top level and each env set vars.POLYPHONY_ENVIRONMENT to their environment"
  - "Given a wrangler command that reaches Cloudflare without --env staging or --env production, or with CLOUDFLARE_ENV set, when it goes through the wrangler guard (development/scripts/environments/wrangler.mjs), then it is refused; INFRA-0004's deploy script runs every wrangler command through the guard and its workflow policy enforces the same"
  - "Given a Worker, then workers_dev and preview_urls are false in every environment, written explicitly at the top level and in each env"
  - "Given the route table (D-44, with D-80/D-81's Overture rows), then each env's committed routes equal the table's for its component with the host and zone as placeholders ({{host}}, {{zone}}; D-104), prefix patterns ({{host}}/mcp*) and exact ones ({{host}}/, {{host}}/llms.txt) alike, and the guard deploys them on that env's configured host and zone; the top level has none; a Worker with no row (every Motif) has none in any env; and no env has a whole-host route (HOST/*)"
  - "Given a Worker's bindings, then each environment points at its own resources: every staging and production binding names its resource explicitly; resource and Worker names a binding references end in that env; the same binding names exist in every env; no resource id or name appears in two environments across all Workers"
  - "The gate checks all of the above for every wrangler.jsonc in edge/workers, so the first Worker story inherits it, through development/scripts/tests/environments/, which checks the real edge/workers/ tree; INFRA-0002 adds a named gate step that runs development/scripts/environments/check.sh (exit 0 pass, 1 fail)"
  - "The testkit's environment helpers give each environment's host, origin, MCP resource URL (the token audience), Worker name and routes from one table, with each deployed environment's host and zone taken from the deploy config, never a constant (D-104)"
  - "Given a call through the guard, then it needs a deploy config in its environment: both environments' hosts and zones and the Owner's identity (display name, site name, Owner email, Owner SubjectId, Access policy's Owner identity, licence holder, content licence, licence-request pointer); nothing falls back to a default, and the repo's sample is Example Owner on example.com (D-104)"
  - "The conventions are written in development/scripts/environments/README.md and STORY-TEMPLATE points Worker stories to them; STORY-TEMPLATE's type list includes security (FU-012)"
security:
  - "Given a wrangler.jsonc whose staging env binds a production resource, or a service binding to a production Worker, when the gate runs, then it fails"
  - "Given a Worker with a workers.dev or preview URL on, or a previews block, or a route that is a custom domain or enables Previews, when the gate runs, then it fails"
  - "Given the testkit's staging and production audiences, then they differ and each is the full https MCP URL of its own host, and AUDIENCE_FIXTURES gives CAD-0003 the pair for its test that a staging token is refused by production's Cadence"
  - "Given a staging or production binding with no id or name, when the gate runs, then it fails (Wrangler would create an unmanaged resource on deploy)"
  - "Given a .wrangler/deploy/config.json in or above a Worker's directory, or a tracked .wrangler/ path, when the guard or the gate runs, then it refuses (it would redirect the deploy to an unchecked config)"
  - "Given a wrangler call with --config, --cwd, --name, --route(s), --env-file, --temporary, provisioning flags, preview, dev --remote or --env local, when it goes through the guard, then it is refused; so is a staging or production call with a .env* or .dev.vars* file in the Worker's directory"
  - "Given a wrangler.jsonc with a duplicated key, a wrangler.toml or wrangler.json beside or instead of it, an account_id, or a key outside the conventions' allowlist, when the gate runs, then it fails"
  - "Given a call through the guard with any deploy config value missing, empty or a placeholder, the synthetic sample's values, a reserved host, a host outside its zone, or staging on production's host, then it is refused, naming the variable and never printing its value; given a committed route with a literal host or zone, or a tracked generated config, the gate fails (D-104)"
  - "Given a top-level (local) binding marked remote, or a preview_id-style field, when the gate runs, then it fails (local must never reach a deployed resource)"
tasks:
  - "testkit environment facts: environments, hosts, origins, MCP resource URL and audience, route table (D-44), Worker names, AUDIENCE_FIXTURES"
  - "testkit package (node --test, @types/node) and lockfile"
  - "pure checks in development/scripts/environments/lib: strict JSONC reader, per-Worker rules, cross-Worker rule, wrangler guard planner"
  - "shells: environments/check.sh (stable entry), check-workers.mjs, wrangler.mjs"
  - "conventions in development/scripts/environments/README.md; STORY-TEMPLATE type list and Notes line (FU-012)"
---

## Intent
Every Worker is born with the same environment shape, so no story has to remember it and no deploy can land in the wrong place.

## Notes
The route table follows D-44 (merged with PR #16). Hosts and the Owner's identity are deploy config per D-104 (post-review change, see the plan's "Changes during build"). If D-44 changes, `ROUTE_TABLE` in `edge/packages/testkit/src/environments.ts` and its tests change and nothing else does.

## Out of scope
Deploying (INFRA-0004); Cloudflare resources outside wrangler (INFRA-0002); the named check.sh gate step (INFRA-0002); the config keys Overture and Antiphon need beyond `services[].entrypoint` (their stories, per the follow-up).
