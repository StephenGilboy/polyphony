---
id: CAD-0010
context: Gateway
epic: CAD
title: Staging sign-in through Access - the Owner's agent reaches Echo before Fermata exists
status: withdrawn
type: security
wave: null   # after CAD-0002
branch: story/CAD-0010-staging-sign-in-through-access
model_tier: top
paths:
  - edge/workers/cadence/src/shell/access_authority/**
  - edge/workers/cadence/test/access_authority/**
  - development/runbooks/connect-to-staging.md
depends_on: [CAD-0002, INFRA-0005]
decisions: [D-140, D-46, D-18, D-104, D-06, D-35]
blocked_by_oq: []
acceptance:
  - "Given the Owner's MCP client sends the Owner's Access service token, when it calls initialize and tools/list on staging, then it gets the Tools of the Scopes config gives the Owner, including echo.say"
  - "Given CI's service token, when the live checks call staging, then they act as the synthetic test Subject with the Public scope"
  - "Given an identity Access let in that config doesn't map, when it calls Cadence, then Cadence refuses it"
  - "Given the runbook, when the Owner follows it, then his agent is connected to Echo on staging and says Polo to Marco"
  - "Given CAD-0003 later lands, when this authority's code is searched for, then the runbook says it is deleted in that story"
security:
  - "Given a request with a forged, expired or wrong-audience Cf-Access-Jwt-Assertion, when it reaches Cadence, then it is refused before any Tool is listed"
  - "Given a request that names the Owner's identity in a header of its own, when it reaches Cadence, then only the verified JWT's identity counts"
  - "Given a production build or a production config that names the Access authority, when it is built or deployed, then it fails"
  - "Given the Access team's keys can't be fetched, when a request arrives, then it is refused (fail closed)"
tasks:
  - Access TokenAuthority behind CAD-0002's TokenAuthority interface, staging only
  - identity-to-Subject mapping from environment config
  - build and deploy guards for production
  - runbook for connecting an MCP client with the service token headers
---

## Intent
**Withdrawn (CAD-0003 PR 2, D-291):** Cadence now asks Fermata for every token, on staging too, so the Access stand-in this story would have filled is retired. Nothing here gets built.

The Owner can connect his own agent to Echo on staging as soon as the walking skeleton is deployed, without waiting for Fermata, and production can never use this shortcut (D-140).

## Notes
- MOT-0001's intent ("connect my agent to Echo on staging") needs this; CAD-0002's intent covers local and tests, and CAD-0002 already checks the Access JWT on staging.
- The Owner's service token is INFRA-0005's; its client id goes in staging's environment config, never in the repo.

## Out of scope
OAuth and Fermata (FER-0004, CAD-0003).
