---
id: REP-0007
context: Library
epic: REP
title: Repertoire behind Cadence on staging, deployed by the pipeline, with live checks
type: infra
wave: null   # after REP-0005, CAD-0012 and FUG-0011 (Owner-only first version, 2026-12-20)
branch: story/REP-0007-on-staging
model_tier: top
paths:
  - edge/workers/motif-repertoire/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - .github/workflows/deploy.yml
  - development/scripts/bootstrap/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/live/repertoire/**
  - development/runbooks/deploy.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/repertoire-restore.md
depends_on: [REP-0005, CAD-0012, FUG-0011, CAD-0005, OPS-0003]
decisions: [D-46, D-47, D-104, D-349]
blocked_by_oq: []
acceptance:
  - "OpenTofu creates Repertoire's D1 per environment, bound to Repertoire alone, and Cadence's service binding to Repertoire; the deploy pipeline deploys it to staging"
  - "Staging is seeded with the synthetic sample Lessons only, through the pipeline straight into staging's D1, never through repertoire.import (which refuses synthetic fixtures, D-349); REP-0006 adds its canary Lessons to that seed after this story"
  - "Live checks on staging with a Visitor test Grant: a Public read finds a sample Lesson with the framing line; every curation Tool refuses it. The shelf and propose Tools' checks come with REP-0004; checks that use an Agent Grant wait for REP-0008 to say how CI could hold one"
  - "Until OPS-0005 backs Repertoire's D1 up, development/runbooks/repertoire-restore.md names D1 Time Travel (point-in-time restore) as Repertoire's restore path, with the command and the window for the account's plan; OPS-0005 folds it into its restore runbook"
  - "The Owner sign-in runbook lists Repertoire's Private Scopes for the Owner's client"
  - "The bootstrap makes each environment's approval requestState key as a Repertoire Worker secret, and the deploy's pre-flight refuses a Worker without it"
  - "HUMAN: on staging, the Owner, in Claude Code, imports a sample-shaped Lesson, approves it in the client's form and reads it back"
security:
  - "Given staging, when a live check reads with repertoire:read, then no Proposal or Sketch is returned (B24)"
  - "Given the production config, when deployed, then any missing required value (content licence, Theme vocabulary, allowlist, the approval requestState key) refuses the deploy (D-104)"
tasks:
  - follow FUG-0011's shape (held.json, live Scopes, Cadence binding, claims verifier); update deploy.test.sh when the Worker joins staging
---

## Intent
Repertoire runs on staging the same way every other Motif does, and its boundaries are re-checked on every staging run.

## Notes
Owner-only first version (2026-12-20): this story no longer waits for REP-0011 (Groups) or OPS-0005 (scheduled backups). Lessons are public or owner-only until REP-0011, and Repertoire's D1 joins the backups when OPS-0005 lands (its "every D1 database" line covers it). REP-0003's PR 1 review asked for `development/runbooks/owner-sign-in.md`'s Scope list to name Repertoire's Scopes; that is the runbook line above.

## Out of scope
Production (REP-0010) and the seed (REP-0012).
