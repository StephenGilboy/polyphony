---
id: OPS-0003
context: Platform
epic: OPS
title: Live checks - smoke and attacker scenarios against a deployed environment
type: security
wave: 8   # after CAD-0002 deploys to staging; grows with every boundary story
branch: story/OPS-0003-live-checks
model_tier: top
paths:
  - development/live/**
  - development/scripts/tests/live/**
depends_on: [INFRA-0004, INFRA-0005, CAD-0002]
decisions: [D-46, D-47, D-35, D-42, D-09, D-10, D-17, D-18]
blocked_by_oq: []
acceptance:
  - "Given a deployed environment, when the smoke suite runs, then an MCP client connects, lists Tools and calls one, and the run takes under a few minutes"
  - "Given a deployed environment, when the live attacker suite runs, then every applicable security: scenario from the boundary stories is replayed over the network and fails closed"
  - "Given staging, then the suite runs through Access with the CI service token and signs in through the real flow, using Turnstile's test keys and the allowlisted staging address whose mail Email Routing delivers to a capture store CI reads through Access; given production, only the unauthenticated subset runs"
  - "The suite plugs into INFRA-0004's live-check hook, replacing its minimal probe"
  - "Given a failure, then promotion to production is blocked and the report names the scenario"
  - "The suite also runs nightly against staging, so drift and expiring credentials show up without a merge"
security:
  - "Given any environment, then no test-only auth path exists: the suite uses only the flows real clients use"
  - "Given the live suite, then it never uses a production Owner credential and never writes to production storage beyond its own synthetic Subject"
  - "Given the suite's output, then no token, key or email appears in it"
  - "Given a check that needs a token, then it mints a short-lived one in staging through the normal flow, not from a stored long-lived token"
tasks:
  - smoke suite (connect, list, call) and the network replay of security scenarios (no token, wrong audience, revoked, expired, tampered claims, wrong Scope, rate limit, security headers, no workers.dev or preview URL, route table from INFRA-0001)
  - wire into the deploy workflow and a nightly schedule
---

## Intent
Prove on the running system, not only in tests, that it does what it should and refuses what it must, before production sees a change.

## Notes
- Starts small with the walking skeleton and gains scenarios as Fermata, Cadence and the Motifs land; each boundary story adds its live replay here.
- FER-0006 (security review) runs its attack pass against staging using this suite before CAD-0005.
