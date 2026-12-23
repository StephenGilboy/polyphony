---
id: PLAT-0020
context: Platform
epic: PLAT
title: Staging runs what production runs - a parity report and live checks from the route table
status: done
type: platform
wave: 9
branch: story/PLAT-0020-environment-parity
model_tier: top
paths:
  - development/scripts/environments/parity.mjs
  - development/scripts/environments/lib/parity.mjs
  - development/scripts/environments/lib/parity.d.mts
  - development/scripts/environments/parity-allowed.json
  - development/scripts/environments/README.md
  - development/scripts/tests/environments/**
  - development/scripts/deploy/production-plan.sh
  - development/scripts/deploy/lib/generated.mjs
  - edge/workers/fermata/wrangler.jsonc
  - edge/workers/fermata/test/node/bundle.test.ts
  - development/scripts/tests/deploy/**
  - development/live/routes/**
  - development/live/README.md
  - development/live/reachability/index.mjs
  - development/scripts/tests/live/**
  - development/runbooks/deploy.md
  - requirements/decisions/D-0372-staging-runs-what-production-runs.md
  - development/backlog/stories/PLAT-0020-environment-parity.md
  - development/backlog/plans/PLAT-0020.md
  - development/backlog/pr-notes/PLAT-0020.md
  - development/backlog/epics/PLAT.md
  - development/backlog/readiness.md
depends_on: [INFRA-0003, INFRA-0004, OPS-0003, CAD-0005, PLAT-0014, PLAT-0018, PLAT-0019, PLAT-0021]
decisions: [D-18, D-44, D-46, D-104, D-280, D-369, D-372]
blocked_by_oq: []
acceptance:
  - "Given the repo, when the parity report runs, then it lists for staging and production the Workers each deploys, the routes each serves, and each deployed Worker's vars, bindings, generated secrets and key pairs, limits (period and what fills them) and schedules, and the deploy config names each deploy job reads"
  - "Given a difference between staging and production that the allowed-differences file names with a reason, when the parity check runs, then it passes and the report shows the difference with its reason"
  - "Given a difference that the allowed-differences file doesn't name, when the parity check runs, then it fails naming the difference"
  - "Given an allowed difference that no longer exists, when the parity check runs, then it fails naming the stale entry"
  - "Given a production run, when the production-plan job finishes, then the parity report is in its summary before the Owner is asked to approve"
  - "Given every route the route table gives an environment's deployed Workers, when the live checks run there, then each route is requested by its own scenario for that environment and must reach its Worker without a server error"
  - "Given every route production serves, when the live checks run on staging, then each is requested on staging too and must reach the same Worker there"
security:
  - "Given the parity report, when it runs anywhere, then it prints variable and secret names and which placeholder fills each var, never a value, a host or an id"
  - "Given a generated route check on staging, when it sends CI's Access pair, then it sends it only to the staging host (http.mjs's rule), and on production it sends no credential"
tasks:
  - pure parity model and diff over deploy lists, route table, wrangler env levels and deploy job env names
  - allowed-differences file, each entry with a reason and a decision or follow-up reference
  - parity check in the environments suite; report in the production-plan job's summary
  - live route scenarios generated from ROUTE_TABLE, one per row per environment
  - trim reachability.production-routes to its staging-only/held half
---

## Intent
On launch night three of five faults came from staging running a different mix from production: Overture held off staging, Echo present on staging but not production, and a scope list that ignored what was deployed. Nothing compared the two environments, so "it works on staging" didn't mean "production's mix works". This story makes every difference between staging and production visible and justified, and makes the live checks request every route each environment serves, so production's routes are proved on staging first.

## Interface
`node development/scripts/environments/parity.mjs [--markdown]`: exit 0 when every difference is allowed, 1 naming each unexplained or stale one.
`parity-allowed.json`: `[{ "kind", "subject", "why", "ref" }]`.
Live scenarios `routes.<env>-<component>-<path-slug>`, one per route-table row per environment (staging ones need `access`, production ones nothing).

## Notes
From the Dec 17 launch retrospective (rollout story B, recommendations 8 and 11; Stephen approved all on Dec 17). Deploy paths: Stephen merges.

## Out of scope
Comparing the values GitHub Environments actually hold (a follow-up: it needs a token that can read environment variables). A production config dry run (PLAT-0021). Fixing the scope list itself (FU-746).
