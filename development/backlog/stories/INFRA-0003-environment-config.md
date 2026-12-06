---
id: INFRA-0003
context: Platform
epic: INFRA
title: Environment config and naming for every Worker
type: infra
wave: 3
branch: story/INFRA-0003-environments
model_tier: mid
paths:
  - development/scripts/lib/**
  - development/scripts/tests/environments/**
  - development/scripts/check.sh
  - edge/packages/testkit/**
  - development/backlog/STORY-TEMPLATE.md
depends_on: [PLAT-0002]
decisions: [D-46, D-47, D-14, D-18]
blocked_by_oq: []
acceptance:
  - "Given a Worker's wrangler.jsonc, then it defines env.staging and env.production, each named polyphony-<component>-<environment>, and its top level has no routes, so a deploy without --env fails"
  - "Given a Worker, then workers_dev and preview_urls are false in every environment"
  - "Given the route table, then staging's routes equal production's with only the host changed"
  - "Given a Worker's bindings, then each environment points at its own resources and no resource id appears in two environments"
  - "The gate checks all of the above for every wrangler.jsonc in edge/workers, so the first Worker story inherits it"
security:
  - "Given a wrangler.jsonc whose staging env binds a production resource, when the gate runs, then it fails"
  - "Given a Worker with a workers.dev or preview URL on, when the gate runs, then it fails"
  - "Given a staging token, when it is presented to production's Cadence, then it is refused because its audience is the staging URL (pinned as a test fixture for CAD-0003)"
tasks:
  - wrangler config conventions written down and checked by a gate step over a fixture Worker
  - testkit helpers that build per-environment URLs and audiences
---

## Intent
Every Worker is born with the same environment shape, so no story has to remember it and no deploy can land in the wrong place.

## Out of scope
Deploying (INFRA-0004); Cloudflare resources outside wrangler (INFRA-0002).
