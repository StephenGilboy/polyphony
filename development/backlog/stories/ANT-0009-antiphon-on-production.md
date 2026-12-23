---
id: ANT-0009
context: Contact
epic: ANT
title: Antiphon on production
type: infra
wave: null   # after ANT-0008, and not before FU-093 is closed
branch: story/ANT-0009-antiphon-on-production
model_tier: top
paths:
  - edge/workers/motif-antiphon/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - .github/workflows/deploy.yml
  - development/scripts/repo-settings/settings.json
  - development/live/production/**
  - development/runbooks/deploy.md
depends_on: [ANT-0008]
decisions: [D-20, D-47, D-99, D-371, D-388, D-444, D-446]
blocked_by_oq: []
acceptance:
  - "Antiphon is promoted to production only through the approved production job, with the Owner's approval"
  - "Antiphon's production D1 is declared in OpenTofu (D-47), created empty, and nothing seeds it"
  - "Given production's send limits, Triage's daily cap, the Owner's email address, issuer, verifying keys or OWNER_SUBJECT_ID missing or invalid, when the deploy runs, then the pre-flight lists each one before anything changes"
  - "Given production with no Vocabulary, when a Visitor calls antiphon.send, then the Visitor reads that Messages aren't taken yet (FU-963)"
  - "HUMAN: after the deploy, the Owner sets the real Vocabulary through antiphon.vocabulary_set, sends one Message from another client, and finds it in the inbox"
security:
  - "Given FU-093 still open, then this story doesn't merge: a stranger's Message isn't taken before its sender can erase it"
  - "Given a Visitor's Grant, when it calls any Owner Tool, then it is refused, proven on staging on the commit to be approved, and production's metadata lists no Private Scope"
tasks:
  - take Antiphon off staging-only.json, bind it in production, add its production config
  - production promotion behind the Owner's approval; the HUMAN first-Message step
---

## Intent
Open the contact inbox to real people, once everything it promises them is true: that their words are kept briefly, and that Forget me erases them.

## Notes
- Split out of ANT-0008 by ANT-0007's plan, as REP-0010 was from REP-0007, so that a wait here holds up no other release.
- It waits for FU-093 before it **merges**, not only before approval: once it is on `main`, an open follow-up tagged to it holds every production run that carries it (D-371). FU-093 has no story yet; when it does, add it to `depends_on`.
- `development/scripts/numbers.sh index followups --open --release ANT-0009` lists everything that must be closed first.

## Out of scope
The real Vocabulary's content (the Owner's, never in the repo, D-98).
