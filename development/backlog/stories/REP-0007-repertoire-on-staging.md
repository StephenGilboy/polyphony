---
id: REP-0007
context: Library
epic: REP
title: Repertoire behind Cadence on staging, deployed by the pipeline, with live checks
status: done
type: infra
wave: null   # after REP-0005, CAD-0012 and FUG-0011 (Owner-only first version, 2026-12-20)
branch: story/REP-0007-on-staging
model_tier: top
paths:
  - edge/workers/motif-repertoire/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/cadence/test/**
  - development/live/tonic/index.mjs
  - development/live/README.md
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
  - development/scripts/repo-settings/settings.json
  - development/self-hosting.md
  - edge/workers/motif-repertoire/src/**
  - edge/workers/motif-repertoire/test/**
  - edge/packages/repertoire/src/node.ts
  - edge/packages/repertoire/src/load-node.ts
  - edge/packages/repertoire/package.json
  - edge/packages/repertoire/README.md
  - edge/packages/repertoire/vitest.config.ts
  - development/scripts/lib/merge_rules.py
  - development/scripts/lib/merge_reach.py
  - development/scripts/lib/merge_lane.py
  - development/review/risk-paths.toml
  - development/live/fermata/**
  - development/backlog/stories/REP-0007-repertoire-on-staging.md
  - development/backlog/stories/REP-0010-production-and-seed.md
depends_on: [REP-0005, CAD-0012, FUG-0011, CAD-0005, OPS-0003]
decisions: [D-46, D-47, D-104, D-349]
blocked_by_oq: []
acceptance:
  - "OpenTofu creates Repertoire's staging D1, bound to Repertoire alone; Cadence binds Repertoire on local and staging; the pipeline deploys it to staging and keeps it off production (staging-only.json) until REP-0010"
  - "Staging is seeded with the synthetic sample Lessons only, through the pipeline straight into staging's D1 from development/live/repertoire/staging-seed/, never through repertoire.import (which refuses synthetic fixtures, D-349); REP-0006 adds its canary Lessons to that seed after this story. The seed runs the core's own publish path with a committed synthetic Library config and fixed id seeds, writes with the Worker's own statement list, and a second run changes nothing"
  - "Live checks on staging with a Visitor test Grant: a Public read finds a sample Lesson with the framing line; every curation Tool refuses it. The shelf and propose Tools' checks come with REP-0004; checks that use an Agent Grant wait for REP-0008 to say how CI could hold one"
  - "Until OPS-0005 backs Repertoire's D1 up, development/runbooks/repertoire-restore.md names D1 Time Travel (point-in-time restore) as Repertoire's restore path, with the command and the window for the account's plan; OPS-0005 folds it into its restore runbook"
  - "The Owner sign-in runbook lists Repertoire's Private Scopes for the Owner's client"
  - "Given POLYPHONY_REPERTOIRE_CONFIG that Repertoire's loader refuses, or missing, when the deploy or repertoire-config-set.sh (or its --check mode) runs, then it names each member and rule and stops before any Worker deploys or any secret is set"
  - "Given a changed Library config, when staging deploys, then Repertoire's REPERTOIRE_CONFIG secret is put again; given the same config, it isn't"
  - "HUMAN (once CAD-0012 is on staging): on staging, the Owner, in Claude Code, imports a sample-shaped Lesson, approves it in the client's form and reads it back"
security:
  - "Given staging, when a live check reads with repertoire:read, then no Proposal or Sketch is returned (B24)"
  - "Given the staging Library config, when a run deploys Repertoire, then any missing required value refuses the deploy before any Worker deploys (D-104)"
  - "Given the Library config's private terms, when any deploy, guard, set script or dry run prints, then no term appears, and the Worker holds the config only as a secret"
  - "Given a staging deploy, when it reads the Library config, then each private term is registered with add-mask before any other step prints"
  - "Given the version message's source fingerprint for Repertoire, when read, then it is keyed per environment, so a guessed config can't be confirmed from it; other Workers' fingerprints are unchanged"
  - "Given the staging seed, when run against any environment other than staging, then it refuses before writing"
tasks:
  - "see development/backlog/plans/REP-0007.md (3-PR chain: config, storage and seed, release on staging)"
  - follow FUG-0011's shape (held.json, live Scopes, Cadence binding, claims verifier); update deploy.test.sh when the Worker joins staging
---

## Intent
Repertoire runs on staging the same way every other Motif does, and its boundaries are re-checked on every staging run.

## Notes
Owner-only first version (2026-12-20): this story no longer waits for REP-0011 (Groups) or OPS-0005 (scheduled backups). Lessons are public or owner-only until REP-0011, and Repertoire's D1 joins the backups when OPS-0005 lands (its "every D1 database" line covers it). REP-0003's PR 1 review asked for `development/runbooks/owner-sign-in.md`'s Scope list to name Repertoire's Scopes; that is the runbook line above.

## Out of scope
Production (REP-0010) and the seed (REP-0012).
