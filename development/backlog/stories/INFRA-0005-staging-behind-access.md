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
  - development/runbooks/bootstrap.md
depends_on: [INFRA-0002]
decisions: [D-46, D-47, D-06, D-35, D-42]
blocked_by_oq: [OQ-14]
acceptance:
  - "Given staging.stephengilboy.com, when a request arrives without Stephen's Access session or a valid CI service token, then Access refuses it and no Worker runs"
  - "Given the CI service token, when the live checks call staging, then they reach the Workers"
  - "Given an MCP client configured with the service token headers, when it connects to staging, then Polyphony's own OAuth flow still runs inside Access (closes OQ-14)"
  - "Access application, policies and the service token are declared in OpenTofu; the token's secret is written only to GitHub's staging environment"
security:
  - "Given an expired, revoked or wrong-tag service token, when it is used, then Access refuses it"
  - "Given a request straight to a staging Worker's workers.dev or preview URL, then there is none to reach"
  - "Given the production host, then the staging service token grants nothing there"
  - "Given the service token, then it has an expiry and a rotation command, and an alert fires before it expires"
tasks:
  - Access app and policies module; service token with tag environment=staging and expiry
  - live probe of OQ-14 with a real MCP client and the service token
---

## Intent
Staging is real enough to test against and closed to everyone but Stephen and CI.

## Out of scope
What the live checks test (OPS-0003).
