---
id: INFRA-0005
context: Platform
epic: INFRA
title: Staging behind Cloudflare Access, with CI service tokens
type: infra
wave: 4
branch: story/INFRA-0005-staging-access
model_tier: top
paths:
  - infra/**
  - development/scripts/tests/infra/**
  - development/runbooks/staging-access.md
depends_on: [INFRA-0002]
decisions: [D-46, D-47, D-06, D-35, D-42]
blocked_by_oq: [OQ-14]
acceptance:
  - "Given staging.stephengilboy.com, when a request arrives without Stephen's Access session or a valid CI service token, then Access refuses it and no Worker runs"
  - "Given the CI service token (polyphony-ci-staging), when the live checks call staging, then they reach the Workers"
  - "Given an MCP client configured with the owner token (polyphony-owner-staging) headers, when it connects to staging, then Polyphony's own OAuth flow still runs inside Access (closes OQ-14)"
  - "Access application, policies and both service tokens (tag environment=staging) are declared in OpenTofu, not created by hand; the CI token's secret goes to GitHub's staging environment, and the owner token's is shown once to Stephen; both also sit in the encrypted staging state"
  - "The Access application's audience tag and team domain are exported for the staging Workers' JWT check"
security:
  - "Given an expired, revoked or wrong-tag service token, when it is used, then Access refuses it"
  - "Given a request straight to a staging Worker's workers.dev or preview URL, then there is none to reach"
  - "Given the production host, then the staging service tokens grant nothing there"
  - "Given a request that reaches a staging Worker without a valid Cf-Access-Jwt-Assertion for this application, then the Worker refuses it (defence in depth; each Worker story implements the check)"
  - "Given the service token, then it has an expiry and a rotation command, and an alert fires before it expires"
tasks:
  - Access app and policies module; CI and owner service tokens with tag environment=staging and expiry
  - live probe of OQ-14 with a real MCP client and the service token
---

## Intent
Staging is real enough to test against and closed to everyone but Stephen and CI.

## Out of scope
What the live checks test (OPS-0003).
