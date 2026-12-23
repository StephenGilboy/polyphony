---
id: OPS-0003
context: Platform
epic: OPS
title: Live checks - smoke and attacker scenarios against a deployed environment
status: done
type: security
wave: 8   # after CAD-0002 deploys to staging; grows with every boundary story
branch: story/OPS-0003-live-checks
model_tier: top
paths:
  - development/live/**
  - development/scripts/tests/live/**
  - .github/workflows/live-nightly.yml
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
  - development/scripts/tests/deploy/**
  - development/scripts/deploy/staging.sh
  - development/scripts/deploy/staging-live.sh
  - development/scripts/deploy/production.sh
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/deploy/lib/cf-api.mjs
  - development/runbooks/deploy.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/readiness.md
  - development/backlog/stories/OPS-0003-live-checks.md
  - development/backlog/pr-notes/OPS-0003.md
depends_on: [INFRA-0004, INFRA-0005, CAD-0002, FER-0002]
decisions: [D-46, D-47, D-35, D-42, D-09, D-10, D-17, D-18, D-150, D-170, D-172, D-250]
blocked_by_oq: []
acceptance:
  - "Given staging, when the smoke runs, then a protocol request reaches Cadence through Access with the CI service token and gets Cadence's own 401 Bearer challenge, and the whole suite finishes within its deadline (listing and calling a Tool with a real MCP client: FU-460)"
  - "Given a deployed environment, when the live attacker suite runs, then every applicable security: scenario from the boundary stories is replayed over the network and fails closed; each boundary story's live replay lives in development/live/<component>/ and is discovered by the runner; each run names the scenarios it runs, an empty selection fails, a scenario with nothing deployed to check reports so, and a selected scenario whose credentials aren't available fails, never skips"
  - "Given staging, then the suite runs through Access with the CI service token; given production, only the unauthenticated subset runs, and the CI pair is never sent there (signing in through the real flow: FU-461, FU-463)"
  - "The suite plugs into INFRA-0004's live-check hook, replacing its minimal probe"
  - "Given a failure, then promotion to production is blocked and the report names the scenario, as an annotation and in the run summary"
  - "The suite also runs nightly against staging, so drift and expiring credentials show up without a merge, and production-plan refuses while the nightly workflow is disabled"
  - "Given a staging deploy, then each staging Worker's workers.dev host and live preview URL don't answer, checked by the staging job"
security:
  - "Given any environment, then no test-only auth path exists: the suite uses only the flows real clients use"
  - "Given the live suite, then it never uses a production Owner credential and never writes to production storage beyond its own synthetic Subject"
  - "Given the suite's output, then no token, key or email appears in it"
  - "Given a check that needs a Polyphony token, then it mints a short-lived one in staging through the normal flow; until Fermata issues tokens the suite holds no Polyphony token and has no source for one"
  - "Given the suite, then CI's Access pair is sent only to the staging host over https, never across a redirect, and never to production, workers.dev or preview URLs"
  - "Given the hook, then the suite's process gets only an allowlisted environment: no API token, state credential, passphrase or held-back secret"
  - "Given a scenario's report, then it carries status codes, header names and fixed words only, never a response body or header value"
tasks:
  - "first slice: the runner (discovery of development/live/<component>/index.mjs, explicit --select, deadline, report with redaction, http.mjs), the hook with an allowlisted environment replacing probe.mjs, and the scenarios that run now: access (B19), cadence request gates and smoke (B2, B19), reachability (workers.dev, preview URL, production routes)"
  - "wire into the deploy workflow (staging job's reachability step, staging-live, production) and the nightly live-nightly.yml (D-250), with production-plan refusing while it is disabled"
  - "token, sign-in, security-header and rate-limit replays: FU-460, FU-461, FU-462, FU-463, CAD-0004"
---

## Intent
Prove on the running system, not only in tests, that it does what it should and refuses what it must, before production sees a change.

## Notes
- Starts small with the walking skeleton and gains scenarios as Fermata, Cadence and the Motifs land; each boundary story adds its live replay here.
- FER-0006 (security review) runs its attack pass against staging using this suite before CAD-0005.
