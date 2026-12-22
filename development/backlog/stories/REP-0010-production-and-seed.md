---
id: REP-0010
context: Library
epic: REP
title: Repertoire on production with an empty library
type: infra
wave: null   # after REP-0007 (Owner-only first version, 2026-12-20)
branch: story/REP-0010-production-and-seed
model_tier: top
paths:
  - infra/**
  - development/live/production/**
depends_on: [REP-0007]
decisions: [D-104, D-347, D-349, D-388]
blocked_by_oq: []
acceptance:
  - "Repertoire is promoted to production with the Owner's approval, with the Owner's config and an empty library"
  - "Production's claims verifier for Repertoire comes from the production claims pair FUG-0011 set up (D-388); this story makes no pair of its own"
  - "HUMAN: after the deploy, the Owner, in Claude Code, imports one Lesson through repertoire.import, approves its exact text in the client's form, and a Visitor's repertoire.read finds it with the framing line (claude.ai refuses approve: it declares no elicitation)"
  - "No parity-allowed.json entry or staging-only.json line names Repertoire"
  - "A production smoke check sees the empty-library answers REP-0003 pins for repertoire.search and repertoire.themes"
security:
  - "Given the production Library config, when a run deploys Repertoire to production, then any missing required value (content licence, Theme vocabulary, allowlist) refuses the deploy before any Worker deploys (D-104)"
  - "Given production, when a Visitor's Grant calls any curation Tool, then it is refused, and a production smoke check says so"
tasks:
  - "HUMAN, before production's Library config is set: the Owner adds the private terms to it (staging's has none); the terms never go in the repo or a log"
  - "wire POLYPHONY_REPERTOIRE_CONFIG to production-plan and production (deploy.yml, settings.json), with the keyed source fingerprint's production key derived from POLYPHONY_CLAIMS_SEED (REP-0007 plan)"
  - "move Repertoire off staging-only.json, bind MOTIF_REPERTOIRE in production, and add CADENCE_ISSUER to its production vars"
  - production promotion behind the Owner's approval; production smoke checks; the HUMAN first-Lesson step
---

## Intent
The library goes live on production, empty, so the Owner can add Lessons the Owner wrote, each one checked and approved by its exact text, and nothing private.

## Notes
Owner-only first version (2026-12-20): the seed batches and the seed runbook moved to REP-0012, which still waits for REP-0009.

Staging's Library config was set with an empty private-terms list, since staging holds only synthetic Lessons (2026-12-21). Production's config needs the Owner's private terms in it before it is set.

## Out of scope
The seed (REP-0012). Ongoing curation (the weekly sitting, D-350).
