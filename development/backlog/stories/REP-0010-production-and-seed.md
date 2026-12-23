---
id: REP-0010
context: Library
epic: REP
title: Repertoire on production with an empty library
status: done
type: infra
wave: null   # after REP-0007 (Owner-only first version, 2026-12-20)
branch: story/REP-0010-production-and-seed
model_tier: top
paths:
  - infra/**
  - development/live/production/**
  - edge/workers/overture/src/domain/chat/phrases.ts
  - edge/workers/overture/test/**
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/motif-repertoire/wrangler.jsonc
  - edge/workers/motif-repertoire/test/**
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/**
  - .github/workflows/deploy.yml
  - development/runbooks/deploy.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/repertoire-restore.md
  - development/self-hosting.md
  - development/backlog/followups/**
  - development/backlog/pr-notes/REP-0007.md
  - development/backlog/stories/REP-0010-production-and-seed.md
  - development/backlog/stories/REP-0011-audiences-and-invites.md
  - requirements/decisions/**
depends_on: [REP-0007]
decisions: [D-104, D-347, D-349, D-373, D-379, D-388, D-400]
blocked_by_oq: []
acceptance:
  - "Repertoire is promoted to production with the Owner's approval, with the Owner's config and an empty library"
  - "Production's claims verifier for Repertoire comes from the production claims pair FUG-0011 set up (D-388); this story makes no pair of its own"
  - "HUMAN: after the deploy, the Owner, in Claude Code, imports one Lesson through repertoire.import, approves its exact text in the client's form, and a Visitor's repertoire.read finds it with the framing line: the public chat, a Visitor's view, finds it and shows FU-857's phrase (claude.ai refuses approve: it declares no elicitation)"
  - "No parity-allowed.json entry or staging-only.json line names Repertoire"
  - "Production's smoke check finds exactly the deployed Motifs' Public Scopes, Repertoire's included, in both metadata documents"
  - "HUMAN: before the first Lesson, the Owner sees repertoire.search answer an empty found list whose text is the Library framing line and the content licence line only (REP-0003), repertoire.themes the configured Themes and repertoire.proposals 'Nothing to review.'"
  - "Every Public Tool the chat may call has a phrase (FU-857, FU-850)"
security:
  - "Given the production Library config, when a run deploys Repertoire to production, then any missing required value (content licence, Theme vocabulary, allowlist) refuses the deploy before any Worker deploys (D-104)"
  - "Given a Visitor's Grant, when it calls any curation Tool, then it is refused: a live-nightly run on staging, on the commit to be approved, proves it before the production approval, and production's metadata lists no Private Scope"
  - "Given production's Library config with an empty private_terms list, when the set script or the deploy judges it, then it is refused before anything is set or applied"
  - "Given the deploy workflow and the repo settings, when read, then only the staging and production jobs get the Library config, and production-plan's dry run says a stand-in was used (D-373)"
  - "Given a Library config file inside any checkout of the repository (the main clone or a worktree, symlinks followed), when the set script runs, with or without --check, then it refuses and sets nothing"
  - "Given production's private terms, when the set script, the dry run or the deploy prints, then no term appears outside an add-mask line"
tasks:
  - "HUMAN, before production's Library config is set: the Owner adds the private terms to it (staging's has none); the terms never go in the repo or a log"
  - "wire POLYPHONY_REPERTOIRE_CONFIG to the production job only (deploy.yml, settings.json), with a named stand-in in production-plan's dry run (D-373, D-400) and the keyed source fingerprint's production key derived from POLYPHONY_CLAIMS_SEED (REP-0007 plan)"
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
