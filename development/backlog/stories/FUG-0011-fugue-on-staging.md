---
id: FUG-0011
context: Publishing
epic: FUG
title: Fugue behind Cadence on staging, deployed by the pipeline, with live checks
type: infra
wave: null   # after FUG-0004, FUG-0008, FUG-0010, CAD-0003, OPS-0003 and FER-0007
branch: story/FUG-0011-on-staging
model_tier: top
paths:
  - edge/workers/motif-fugue/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - development/scripts/live-checks/fugue/**
  - edge/workers/overture/src/domain/legal/**
depends_on: [FUG-0004, FUG-0005, FUG-0008, FUG-0010, CAD-0003, OPS-0003, FER-0007, OVT-0009]
decisions: [D-46, D-47, D-114, D-117, D-119]
blocked_by_oq: []
acceptance:
  - "OpenTofu creates Fugue's D1, storage, Queue, rate-limit and Email Service bindings per environment, and Cadence's binding to Fugue"
  - "Zone settings for AI crawler blocking and the managed robots.txt are set by OpenTofu where they fit D-119"
  - "The deploy pipeline deploys motif-fugue to staging on merge and to production only with Stephen's approval"
  - "Live checks on staging read a synthetic Post, respond, react and vote with a test Grant, and see the Response Held or Collected"
  - "Live checks call fugue.my_responses with nothing sent yet and get an empty list"
  - "Fugue's legal facts and retention table describe Responses, Reactions, Votes and the Send log before Fugue deploys (FU-702)"
security:
  - "Given the staging Worker, when called without Cloudflare Access credentials, then it is refused"
  - "Given a live check, when it runs, then it uses synthetic content only and leaves no Response behind"
  - "Given the Owner's Tools on staging, when called with a Visitor test Grant, then they are refused"
tasks:
  - OpenTofu module and environment wiring
  - live checks
---

## Intent
Run Fugue for real on staging, deployed the same idempotent way as everything else, with checks that prove the boundaries hold before production.

## Out of scope
Production launch (follows CAD-0005 with Stephen's approval).
