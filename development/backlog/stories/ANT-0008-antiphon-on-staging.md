---
id: ANT-0008
context: Contact
epic: ANT
title: Antiphon behind Cadence on staging, deployed by the pipeline, with live checks
type: infra
wave: null   # after ANT-0005, ANT-0007, CAD-0003, OPS-0003 and FER-0007
branch: story/ANT-0008-antiphon-staging
model_tier: top
paths:
  - edge/workers/motif-antiphon/wrangler.jsonc
  - edge/workers/motif-antiphon/src/shell/backup.ts
  - edge/packages/backup/test/**
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - development/scripts/live-checks/antiphon/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - .github/workflows/deploy.yml
  - development/scripts/repo-settings/settings.json
depends_on: [ANT-0005, ANT-0006, ANT-0007, CAD-0003, OPS-0003, FER-0007, OVT-0009]
decisions: [D-02, D-10, D-18, D-20, D-34, D-46, D-47, D-94, D-96, D-99, D-103, D-104]
blocked_by_oq: []
acceptance:
  - "Given a merge to main, when the deploy workflow runs, then Antiphon, its D1, Queue and counter are applied and deployed to staging, and Cadence on staging gains its service binding"
  - "Given staging, when the live checks run with a public token, then intake returns gaps, send returns the acknowledgement and a reference, and my_messages shows it as received"
  - "Given POLYPHONY_ANTIPHON_SEND_LIMITS for staging, when the deploy runs, then it fills ANTIPHON_SEND_LIMITS and SEND_BURST_LIMIT there, and a missing or invalid value, a duplicate window over 30 days included, is listed by the pre-flight before anything changes"
  - "Given staging, when a synthetic Message is triaged, then the Owner's staging address (a test inbox, from a secret) receives one plain-text email, and a test Owner Grant reads it and marks it handled"
  - "Antiphon's D1 on staging is declared in OpenTofu (D-47)"
  - "Antiphon moves from held.json to staging-only.json; production waits for ANT-0009"
  - "OWNER_SUBJECT_ID is set for staging, and with none set every Owner Tool refuses"
  - "Staging's Vocabulary is the shipped sample (development/samples/antiphon-vocabulary.json, D-104), set by the live checks' test Owner Grant through antiphon.vocabulary_set; a live check sends a synthetic commercial licence request (D-103)"
security:
  - "Given a public token on staging, when it calls an Owner Tool, then it is refused, checked live"
  - "Given a Visitor who asks for antiphon:read_private or antiphon:write at consent, when the Grant is made, then it holds neither (D-10), checked live"
  - "Given Antiphon's Worker, when probed from the internet, then it has no route and answers nothing"
  - "Given staging's D1, when the live checks finish, then it holds only synthetic Messages"
tasks:
  - wrangler and OpenTofu config, live checks
---

## Intent
Prove the whole switchboard end to end on staging, from a visitor's agent to Stephen's inbox and back to his client, through the same pipeline every Motif uses, before anyone can send a real Message.

## Out of scope
Production, which is ANT-0009, and its content (the real Vocabulary is set by Stephen after launch).
