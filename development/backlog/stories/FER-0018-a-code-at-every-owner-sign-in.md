---
id: FER-0018
context: Access
epic: FER
title: Every app the Owner connects waits for his code
type: security
wave: null   # after FER-0017; PROPOSED, waits for the Owner's own choice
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
depends_on: [FER-0007, FER-0017]
decisions: [D-34, D-195, D-330, D-358]
blocked_by_oq: []
acceptance:
  - "Given the Owner approves an app that asked for Public Scopes only, then the Grant is held and the page asks for his code, as it does for a Private Scope"
  - "Given the right code, then the app gets a Grant with exactly the Scopes shown"
  - "Given the consent page or the code page for the Owner, then its words say a code is needed because he is the site's owner, not because the app asked for private access"
  - "Given a Visitor approves an app, then nothing changes: no code, no hold"
  - "Given an Owner Grant already in use, when it is refreshed, then no code is asked for; Grants made before this change end by themselves within the Owner Grant's life"
security:
  - "Given someone who can open the Owner's Sign-in link but has no code, when they approve any request, then no Grant exists and the Owner is told by email, as for any held request"
  - "Given an environment with no authenticator set up, when the Owner approves any request, then the app gets access_denied"
  - "Given a hold is already waiting, when another request is approved, then it isn't held and the page says one is waiting"
  - "Given Lockdown, then the hold and the release are refused as today"
tasks:
  - hold every authorization for the Owner; the words on both pages; live checks, runbooks, threat model
---

## Intent
One rule for the Owner: connecting an app always takes his inbox and his authenticator, whatever the app asks for. Today it depends on the Scopes in the request.

## Notes
- PROPOSED, 2026-12-23. The Owner hasn't chosen this yet, and it changes D-34. No code before he does.

## Out of scope
- The Grants page, which already asks for a code before the Owner sees or changes other people's Grants.
- Passkeys (FER-0011), and a different life for Owner Grants (D-358).
