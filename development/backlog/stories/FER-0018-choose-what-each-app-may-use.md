---
id: FER-0018
context: Access
epic: FER
title: The Owner chooses which private features each app may use, added Motifs included
type: security
wave: null   # after FER-0017 and CTR-0011; before hosting
branch: story/FER-0018-choose-what-each-app-may-use
model_tier: top
paths:
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - edge/workers/cadence/**
  - development/live/**
  - development/runbooks/owner-sign-in.md
  - development/threat-model.md
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [CTR-0011, FER-0017]
decisions: [D-10, D-34, D-195, D-291, D-379, D-414, D-418]
blocked_by_oq: []
acceptance:
  - "Given an approved Motif, when the Owner connects an app, then the consent page lists that Motif's Scopes in the approved words, reads ticked and writes not"
  - "Given a built-in Motif's Private Scope, then it is listed too, ticked only if the app asked for it"
  - "Given the Owner's ticks and a valid code, then the Grant holds exactly those and the Public Scopes, for seven days, and the token's answer names them"
  - "Given 'Connect without private features', then the Grant holds only Public Scopes and needs no code"
  - "Given no private Scope is on offer, then the consent page is as it is today"
  - "Given a held Installed Scope, when Cadence checks the token, then Fermata names it with its effect, and Cadence accepts it for the Owner"
  - "Given a Motif is removed, when an app that held its Scope makes its next call, then that Scope is gone and everything else still works"
  - "Given a Motif is paused and started again, then the app has its Scope back without signing in again"
  - "Given the Grants page, then each app's row names the added Motifs it may use"
security:
  - "Given a Visitor who asks for an added Motif's Scope, at any step, then every answer is byte for byte the one for a Scope that does not exist"
  - "Given a form posted with a Scope that wasn't on offer, or for a Motif changed since the page was shown, then nothing is granted and no code is spent"
  - "Given a Grant made before a Motif was removed, when the Motif is added again, then the Grant doesn't get its Scope back"
  - "Given an update that adds a Scope, when an existing app calls, then it doesn't hold the new Scope"
  - "Given Fermata's storage can't answer, when a token is checked, then it is refused as unavailable, never answered without the check"
  - "Given a refresh, when a Motif was removed since, then the new token leaves its Scope out and the Grant lives on"
  - "Given Cadence is asked by Fermata to accept an Installed Scope for a Subject who isn't the Owner, then it refuses the token"
  - "Given a Scope of a built-in Motif, when Fermata names it as installed, then Cadence judges it by the policy table alone"
  - "Given scopes_supported, the 401 challenge and every public page, then none names an added Motif"
  - "Given the site's chat, then it never holds an Installed Scope"
tasks:
  - "PR 1: Cadence accepts Installed Scopes that Fermata names"
  - "PR 2: Fermata keeps, checks and drops them"
  - "PR 3: the consent page's choices"
  - "PR 4: the Grants page, runbooks and the live check"
---

## Intent
Approving a Motif lets it exist. It doesn't let every connected app use it. As each app connects, the Owner ticks what that app may read or change, and taking a Motif away takes it from all of them at once.

## Interface
```
Grant     keeps, beside each Installed Scope, the installation id it was given under
Fermata -> Cadence   { subjectId, grantId, scopes, installed: [{ scope, effect }] }
```

## Notes
- **CTR-0011 is the gate** (FU-879): this is the first story after which a token can reach an outside Motif.
- Cadence deploys before Fermata, so PR 1 accepts an answer with or without `installed`.
- D-379 ends a Grant with a Scope that isn't live. For Installed Scopes, D-418 changes that to leaving the Scope out.
- An app has to accept more Scopes than it asked for. Claude Code does, tried on 2026-12-22, also after a refresh. claude.ai is tried on staging here.

## Out of scope
Changing an app's ticks without connecting it again. Listing an added Motif's Tools and calling them (hosting).
