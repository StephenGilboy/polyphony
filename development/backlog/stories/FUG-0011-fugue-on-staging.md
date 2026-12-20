---
id: FUG-0011
context: Publishing
epic: FUG
title: Fugue on staging and production, Owner publishing first, readers' Responses closed in production
type: infra
wave: null   # after FUG-0004, FUG-0005, CAD-0003, OPS-0003 and FER-0007
branch: story/FUG-0011-on-staging
model_tier: top
paths:
  - edge/workers/motif-fugue/wrangler.jsonc
  - edge/workers/motif-fugue/src/**
  - edge/workers/motif-fugue/test/**
  - edge/workers/fermata/test/node/repo.test.ts
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/cadence/test/**
  - edge/workers/fermata/test/node/repo.test.ts
  - edge/workers/fermata/test/fixtures/config.ts
  - development/scripts/lib/merge_reach.py
  - development/scripts/lib/merge_rules.py
  - infra/**
  - .github/workflows/deploy.yml
  - development/self-hosting.md
  - development/scripts/bootstrap/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/scripts/repo-settings/settings.json
  - development/runbooks/deploy.md
  - development/live/**
  - GLOSSARY.md
  - development/backlog/stories/FUG-0006-moderation.md
  - development/backlog/stories/FUG-0010-overture-reading-pages.md
  - development/backlog/stories/FUG-0015-responses-open-in-production.md
  - development/backlog/followups/**
  - development/backlog/readiness.md
depends_on: [FUG-0004, FUG-0005, CAD-0003, OPS-0003, FER-0007, OVT-0009]
decisions: [D-46, D-47, D-114, D-117, D-119, D-328, D-332, D-379, D-388, D-389]
blocked_by_oq: []
acceptance:
  - "OpenTofu creates Fugue's D1, R2 and Queue per environment, and Cadence binds Fugue in every environment"
  - "The deploy pipeline deploys motif-fugue to staging on merge and to production only with Stephen's approval"
  - "Live checks on staging read a synthetic Post, respond, react and vote with a test Grant, and see the Response Held or Collected"
  - "Live checks call fugue.my_responses with nothing sent yet and get an empty list"
  - "Given production, when any fugue:respond Tool is called, then it answers the fixed closed refusal and nothing is stored, queued or counted"
  - "Given nothing published yet, when fugue.latest is called, then it answers no items and no cursor with the frame; fugue.search answers no hits; fugue.read answers not found"
  - "Given a production run, when Cadence or any verifier is new or changed, then Cadence and every deployed verifier hold the pair derived from the production seed"
  - "Given POLYPHONY_FUGUE_CONFIG or a composed source that Fugue refuses, when the deploy or fugue-config-check.sh runs, then it names each member and source refused and stops before any Worker deploys"
  - "Given the Owner's Grant on production, when Stephen drafts and publishes a Post, then fugue.latest lists it for a Public Grant (the Owner's own check)"
security:
  - "Given Fugue in any environment, when reached other than through Cadence's service binding, then there is no route to it"
  - "Given a live check, when it runs, then it uses synthetic content only and leaves no Response behind"
  - "Given the Owner's Tools on staging, when called with a Visitor test Grant, then they are refused"
  - "Given the production-plan dry run or any deploy log, when it runs, then neither the claims seed, the passphrase nor a private key member appears"
  - "Given the production-plan and drift jobs, when they run, then they never receive the claims seed"
tasks:
  - "PR 1: production claims pair from a bootstrap seed (D-388)"
  - "PR 2: Fugue ready: Responses switch (D-389), empty state, issuer and Owner SubjectId vars"
  - "PR 3: storage, secrets, composed config, fugue-config-check.sh"
  - "PR 4: release: unheld, Cadence binding, live and production checks"
---

## Intent
Stephen writes and publishes Posts on stephengilboy.com through Fugue's own Owner Tools over MCP, and readers' agents and the public chat read them. Fugue runs for real on staging and production, deployed the same idempotent way as everything else, with checks that prove the boundaries hold. Readers' Responses stay closed in production until moderation, the Owner's Response Tools and retention exist.

## Out of scope
Overture's Post pages and the zone's crawler settings (FUG-0010), MCP App views (FUG-0008), opening Responses in production (FUG-0015).
