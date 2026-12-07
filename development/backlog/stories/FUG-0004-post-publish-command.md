---
id: FUG-0004
context: Publishing
epic: FUG
title: Publish command for Posts - validated, signed, idempotent; staging then production
type: infra
wave: null   # after FUG-0003, TON-0003 and INFRA-0004
branch: story/FUG-0004-publish-command
model_tier: top
paths:
  - edge/workers/motif-fugue/scripts/**
  - edge/workers/motif-fugue/test/scripts/**
  - development/templates/posts-content/**
  - infra/modules/fugue/**
depends_on: [FUG-0003, TON-0003, INFRA-0004]
decisions: [D-06, D-20, D-46, D-47, D-48, D-112, D-119]
blocked_by_oq: []
acceptance:
  - "Given a content source with Posts as Markdown with front matter, when the command runs in validate mode, then each published Post is checked with fugue-core and drafts are skipped"
  - "Given a push to the content source's main branch, when the command runs, then changed Posts are signed, stored once under their content hash, and a new signed Post index goes to staging"
  - "Given Stephen's approval in the production environment, when promotion runs, then production receives exactly the Post index and versions current on staging"
  - "Given the same content published twice, when the command runs, then nothing is written"
  - "Given a Post removed or marked unpublished, when published, then the new Post index leaves it out"
  - "development/templates/posts-content holds a template content source with synthetic Posts and its CI pinned to a Polyphony commit SHA"
security:
  - "Given a synthetic fixture, when published to a deployed environment, then the command refuses (B16)"
  - "Given a pull request to the content source, when CI runs, then it only validates and has no signing key or storage token"
  - "Given a Post that fails the email and phone net, when published, then nothing is signed or stored"
  - "Given a staging Post index, when replayed into production storage, then Fugue refuses it because the environment is part of what is signed"
tasks:
  - reuse TON-0003's command and libraries where FU-179 made them shared
  - OpenTofu for Fugue's storage and the publish token
  - the template content source
---

## Intent
Let Stephen write Posts in his own private repo, with drafts and history, and publish them so that only what he approved, signed and checked can ever be served.

## Out of scope
Notes (FUG-0007), the bootstrap handover of keys (a human step, as D-48's).
