---
id: FER-0018
context: Access
epic: FER
title: Every app the Owner connects waits for his code
type: security
wave: null   # after FER-0019 and FER-0026
branch: story/FER-0018-a-code-at-every-owner-sign-in
model_tier: top
paths:
  - edge/workers/fermata/src/**
  - edge/workers/fermata/test/**
  - development/live/**
  - development/runbooks/owner-sign-in.md
  - development/runbooks/deploy.md
  - development/runbooks/agent-grant.md
  - development/threat-model.md
  - development/self-hosting.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - GLOSSARY.md
depends_on: [FER-0007, FER-0012, FER-0017, FER-0019, FER-0026, OPS-0006]
decisions: [D-34, D-195, D-325, D-330, D-331, D-358, D-360, D-443, D-464]
blocked_by_oq: []
acceptance:
  - "Given the Owner approves an app that asked for Public Scopes only, then FER-0026's screen has the code's field, as it does for a Private Scope, and nothing is granted without a right code"
  - "Given the right code, then the app gets exactly what FER-0026's rule gives it (D-464)"
  - "Given FER-0026's screen with its errors, or any other page the Owner's hold can show (a request already waiting, denied, expired, ended), then its words say a code is needed because the app would connect as the site's owner, not because the app asked for private access"
  - "Given at most one request held in the last 24 hours got no right code, when another request is held, then its Owner alert is mailed at once, however many the Owner released in that time"
  - "Given a Visitor approves an app, then nothing changes: no code, no hold"
  - "Given an Owner Grant already in use, when it is refreshed, then no code is asked for; Grants made before this change end by themselves within the Owner Grant's life"
security:
  - "Given someone who can open the Owner's Sign-in link but has no code, when they approve any request, then no Grant exists and the Owner is told by email, as for any held request"
  - "Given an environment with no authenticator set up, when the Owner approves any request, then the app gets access_denied"
  - "Given a hold is already waiting, when another request is approved, then it isn't held and the page says one is waiting"
  - "Given two requests held in the last 24 hours got no right code, when more are held, then they go to the digest, so mail to the Owner stays capped (D-34)"
  - "Given five wrong codes in an hour, when the Owner approves an app for Public Scopes only, then nothing is released while five wrong codes lie within the last hour, and the lockout itself ends no Grant"
  - "Given the lockout, when more codes are entered, then they don't make it longer; and once nobody else can open the Owner's inbox and what they had opened has ended, a right code works again within an hour, with no Owner code needed on the way"
  - "Given Lockdown, then the hold and the release are refused as today"
tasks:
  - hold every authorization for the Owner; the words on both pages; live checks, runbooks, threat model
---

## Intent
One rule for the Owner: connecting an app always takes his inbox and his authenticator, whatever the app asks for. Today it depends on the Scopes in the request.

## Notes
- Chosen by the Owner on 2026-12-23: a code for every app (D-443, which closes OQ-25 and changes D-34). The mechanics are PROPOSED.
- **FER-0026 comes first** (#694, D-464, 2026-12-26). It puts everything on one screen, and gives claude.ai the agents' set, which takes a code. Two things are left for this story: the code for a request that comes to Public Scopes only, and refusing the Owner when no authenticator is set up. Its alert rule stays too. The plan was approved against the old pages and must be read again, with a plan review, before it comes off the shelf.

## Out of scope
- The Grants page, which already asks for a code before the Owner sees or changes other people's Grants.
- Passkeys (FER-0011), and a different life for Owner Grants (D-358).
