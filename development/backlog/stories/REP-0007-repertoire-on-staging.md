---
id: REP-0007
context: Library
epic: REP
title: Repertoire behind Cadence on staging, deployed by the pipeline, with live checks and backups
type: infra
wave: null   # after REP-0005, CAD-0005, OPS-0003 and OPS-0005
branch: story/REP-0007-on-staging
model_tier: top
paths:
  - edge/workers/motif-repertoire/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - development/scripts/live-checks/repertoire/**
  - development/scripts/deploy/**
depends_on: [REP-0005, CAD-0005, OPS-0003, OPS-0005]
decisions: [D-46, D-47, D-104, D-349]
blocked_by_oq: []
acceptance:
  - "OpenTofu creates Repertoire's D1 per environment and Cadence's binding to it; the deploy pipeline deploys it to staging"
  - "Staging is seeded with the synthetic sample Lessons and canary Lessons only"
  - "Live checks on staging: a Public read finds a sample Lesson with the framing line; an Agent Grant proposes and keeps a Sketch; curation Tools refuse the Agent Grant"
  - "Repertoire's D1 is in OPS-0005's backups and restore drill"
security:
  - "Given staging, when a live check reads with repertoire:read, then no Proposal or Sketch is returned (B24)"
  - "Given the production config, when deployed, then any missing required value (content licence, Theme vocabulary, allowlist) refuses the deploy (D-104)"
tasks:
  - follow FUG-0011's shape; update deploy.test.sh when the Worker joins staging
---

## Intent
Repertoire runs on staging the same way every other Motif does, and its boundaries are re-checked on every staging run.

## Out of scope
Production and the seed (REP-0010).
