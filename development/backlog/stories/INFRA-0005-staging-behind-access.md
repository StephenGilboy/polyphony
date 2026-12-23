---
id: INFRA-0005
context: Platform
epic: INFRA
title: Staging behind Cloudflare Access, with CI service tokens
status: done
type: infra
wave: 4
branch: story/INFRA-0005-staging-access
model_tier: top
paths:
  - infra/**
  - development/scripts/tests/infra/**
  - development/runbooks/staging-access.md
  - development/scripts/infra/**
  - development/backlog/followups.md
  - .github/dependabot.yml
depends_on: [INFRA-0002]
decisions: [D-46, D-47, D-06, D-35, D-42, D-44, D-104]
blocked_by_oq: [OQ-14]
acceptance:
  - "Given staging.stephengilboy.com, when a request arrives without Stephen's Access session or a valid CI service token, then Access refuses it and no Worker runs"
  - "Given the CI service token (polyphony-ci-staging), when the live checks call staging, then they reach the Workers"
  - "Given an MCP client configured with the owner token (polyphony-owner-staging) headers, when it runs discovery, registration, authorization and the token request against staging, then every step reaches the Worker behind Access, and the probe kit records which requests carried the headers; Stephen's run of the kit closes OQ-14 in a results PR, and OPS-0003 re-proves it with Fermata and Cadence"
  - "Access application, policies and both service tokens (tag environment=staging) are declared in OpenTofu, not created by hand; both secrets live only in the encrypted staging state; access-token.sh reads CI's into masked environment variables and the owner's to a terminal; how CI's reaches the live checks is INFRA-0004's, under D-47 or D-150"
  - "The Access application's audience tag and team domain are exported for the staging Workers' JWT check"
  - "Given the Access application, then Managed OAuth is off and no policy bypasses, admits everyone or admits any valid service token, so Access never answers a metadata path or a 401 for Polyphony"
security:
  - "Given an expired, revoked or wrong-tag service token, when it is used, then Access refuses it"
  - "Given a request straight to a staging Worker's workers.dev or preview URL, then there is none to reach"
  - "Given the production host, then the staging service tokens grant nothing there"
  - "Given a request that reaches a staging Worker without a valid Cf-Access-Jwt-Assertion for this application, then the Worker refuses it (defence in depth; each Worker story implements the check)"
  - "Given the service token, then it has an expiry and a rotation command; Cloudflare's expiry alert is declared for the CI and owner tokens, the drift check fails within the configured warning window before either expires, and a leaked secret is rotated with no grace period"
  - "Given another Access application on the account that admits any valid service token, the staging tag or a staging token id, when the drift check runs, then it fails naming that application"
tasks:
  - Access app and policies module; CI and owner service tokens with tag environment=staging and expiry
  - live probe of OQ-14 with a real MCP client and the service token
  - read-only Access checks over every Access application on the account, and the expiry guard
  - renewal rule in the apply check (a token replace only with its own generation bump)
  - token readers (access-token.sh) and the rotation command (access-rotate.sh)
  - runbook development/runbooks/staging-access.md
  - OQ-14 probe kit under infra/spikes/access-coexistence/
---

## Intent
Staging is real enough to test against and closed to everyone but Stephen and CI.

## Out of scope
What the live checks test (OPS-0003).
