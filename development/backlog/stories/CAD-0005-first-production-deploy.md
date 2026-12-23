---
id: CAD-0005
context: Gateway
epic: CAD
title: First production deploy of the MCP endpoint, approved by the Owner after staging's live checks
status: done
type: infra
wave: null   # after CAD-0003, CAD-0004, FER-0006, FER-0007, FER-0008, FER-0009, FER-0010, TON-0005 and OPS-0003
branch: story/CAD-0005-production
model_tier: top
human_gate: true
paths:
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/fermata/wrangler.jsonc
  - development/scripts/deploy/**
  - development/scripts/tests/deploy/**
  - development/live/production/**
  - development/runbooks/production-launch.md
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/domain/config.ts
  - edge/workers/cadence/test/**
  - edge/workers/fermata/src/domain/config.ts
  - edge/workers/fermata/test/**
  - edge/workers/overture/wrangler.jsonc
  - infra/roots/production/**
  - infra/modules/turnstile/**
  - development/scripts/environments/**
  - development/scripts/bootstrap/**
  - development/scripts/lib/bootstrap/**
  - development/scripts/tests/environments/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/tests/live/**
  - development/scripts/tests/infra/**
  - development/scripts/repo-settings/settings.json
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - requirements/decisions/**
  - development/backlog/followups/**
  - .github/workflows/deploy.yml
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - edge/workers/overture/test/**
  - development/self-hosting.md
  - infra/modules/dns/**
  - development/scripts/infra/lib/static-checks.mjs
  - development/live/reachability/**
depends_on: [CAD-0003, CAD-0004, FER-0006, FER-0007, FER-0008, FER-0009, FER-0010, TON-0005, OPS-0003, INFRA-0004, OVT-0009]
decisions: [D-18, D-20, D-46, D-47, D-44, D-104, D-08, D-09, D-34, D-36, D-37, D-39, D-06, D-35, D-42, D-143, D-269, D-367, D-368]
blocked_by_oq: []
acceptance:
  - "until this story, the deploy pipeline leaves Cadence and Fermata out of production, and a test fails if either is in production's deploy list (D-18)"
  - "Given the commit passed staging's live checks, including FER-0006's attack pass, when the Owner approves the production environment, then Fermata, Tonic, Overture's legal pages and Cadence deploy to production through the pipeline, Motifs before Cadence, with the routes from D-44's table on the production host"
  - "production's unauthenticated smoke checks pass: the protected resource metadata and Fermata's authorization-server metadata are served at their URLs with matching issuer and resource, /mcp without a token answers 401 with the metadata challenge, and paths outside the route table answer 404"
  - "the deploy refuses to start while any Owner identity or host config for production is missing (D-104), or while the production host has no proxied record (D-44)"
  - "Echo is neither deployed to nor bound in production, and a check fails if it is"
  - "before the approval is asked for, the Dec 14 security audit's launch gaps are closed: the storage check runs on every deploy (FU-498, D-356), a reused refresh token revokes its Grant (FU-725), and the public OAuth endpoints are rate limited (FU-475, FU-635)"
  - "every FER-0006 finding marked blocking is closed, or accepted by the Owner in a decision, before the approval is asked for"
  - "the Owner's TOTP secret for production is enrolled from the bootstrap command before the approval, and backup codes are made on production's Grants page after the deploy (HUMAN step, D-355)"
  - "Given production, when an MCP client connects, then the server names itself by the deploy config's server name (stephen-gilboy), and staging by its own (D-367)"
  - "the deploy refuses while the sign-in sender isn't verified for Email Sending, or while any of production's limit variables is missing (FU-135)"
  - "Overture serves only /privacy, /privacy.md, /terms, /terms.md and /connect/assets/* in production; its home and connect pages wait for OVT-0007"
  - "after the deploy, the Owner connects a real MCP client to production, signs in, releases the Owner Grant with a TOTP code, and calls a Tonic Tool (HUMAN step recorded in PR notes)"
  - "the Owner sets Lockdown on production and clears it again before anyone else connects, proving the panic path works there (HUMAN step recorded in PR notes)"
  - "a production-launch runbook says what to check before approving, what the smoke checks prove, and how to roll back: Lockdown first, then the last good commit through the pipeline"
security:
  - "Given a staging token, when it is presented to production's Cadence, then it is refused because its audience is the staging URL"
  - "Given a commit that did not pass staging's live checks, or one older than the newest that did, when production is approved, then the production job refuses it"
  - "Given the production build, when it is inspected, then no test TokenAuthority, testkit, Echo binding, Turnstile test key or staging Access check is in it"
  - "Given production's generated secrets (claim keys, peppers), when they are created, then they differ from staging's, never appear in a log, and a second run leaves them alone"
  - "Given the production smoke checks, then they use no Owner credential and write nothing to production storage"
  - "Given a workers.dev or preview URL for any production Worker, when it is requested, then nothing answers"
  - "Given a request over plain HTTP to any production MCP or OAuth URL, then it gets an error and never a redirect (D-44)"
  - "Given the production mail onboarding, then no MX, SPF or DMARC record on the apex changes (FU-135)"
  - "Given the repo, the workflow log and the PR, then the production host, the Owner's identity and every limit number appear only as config names, never as values (D-06, D-104)"
tasks:
  - "before approval: FER-0006's report and blocking findings checked; production email onboarding confirmed (human-gated, FU-135); Owner factors enrolled"
  - add Fermata and Cadence to production's deploy list, with the D-18 guard test
  - production smoke checks in OPS-0003's production subset
  - production-launch runbook
---

## Intent
Open the MCP endpoint to real Visitors on the production host, only once Fermata guards it and the same commit has passed staging's live checks and the security review's attack pass, through one recorded approval by the Owner and no hand deploys (D-18, D-46, D-47).

## Notes
- The approval itself is INFRA-0004's production environment; this story adds Cadence and Fermata to what it deploys and checks.
- Tonic is the first Motif in production (TON-0005 says its production deploy is this story). Other Motifs go live in their own stories after this one (ANT-0008, ARP-0005, FUG-0011); Overture goes live in OVT-0007.
- FU-135: before production email, check the apex's existing mail records; email-domain onboarding is human-gated.
- FU-206 waits for Antiphon in production, after this story.
- Research (D-42): current MCP and OAuth security guidance and advisories for every pinned version in Cadence and Fermata, read again at the time of the deploy, beside FER-0006's report.

## Out of scope
Overture's pages and chat in production (OVT-0007). Other Motifs' production deploys. The security review itself (FER-0006).
