---
id: INFRA-0007
context: Platform
epic: INFRA
title: Staging's mail capture store - Email Routing to a staging-only Worker, read only by CI through Access
status: done
type: security
wave: null   # before FER-0003's live sign-in replay (FU-463); after OPS-0003 and FER-0004
branch: story/INFRA-0007-staging-mail-capture
model_tier: top
paths:
  - edge/workers/mail-capture/**
  - edge/pnpm-lock.yaml
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/environments.test.ts
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - development/scripts/deploy/staging-only.json
  - development/scripts/deploy/held.json
  - development/scripts/deploy/lib/workers.mjs
  - development/scripts/deploy/lib/access-facts.mjs
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/tests/deploy/**
  - infra/roots/staging/mail-capture.tf
  - infra/modules/mail-capture/**
  - infra/modules/email/**
  - development/scripts/tests/infra/unit/mail-capture.test.mjs
  - development/scripts/infra/lib/mail-preflight.mjs
  - development/scripts/tests/infra/unit/mail-preflight.test.mjs
  - development/scripts/infra/lib/static-checks.mjs
  - development/scripts/tests/infra/unit/static-checks.test.mjs
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/tests/bootstrap/unit/bootstrap.test.mjs
  - development/scripts/repo-settings/settings.json
  - development/runbooks/bootstrap.md
  - development/self-hosting.md
  - development/live/mail-capture/**
  - development/live/lib/report.mjs
  - development/live/lib/main.mjs
  - development/live/lib/runner.mjs
  - development/live/README.md
  - development/scripts/tests/live/unit/**
  - development/threat-model.md
  - development/runbooks/staging-mail-capture.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/readiness.md
depends_on: [OPS-0003, FER-0004, INFRA-0005, OVT-0001]
decisions: [D-46, D-47, D-44, D-104, D-150, D-06, D-20, D-30, D-33, D-35, D-42, D-280, D-281]
blocked_by_oq: []
acceptance:
  - "Given Fermata on staging sends a Sign-in link to staging's capture address, when CI reads the capture store through Access with its service token, then it gets that Sign-in link"
  - "Given a captured message, when CI has read it once, then it is gone; and a message nobody reads is gone after the store's short retention, without anyone running anything"
  - "Given the capture store, then it keeps only what the live checks need (when the message arrived and the Sign-in links in it that point at staging's own host), never the whole message, its headers or its sender"
  - "Given a message is stored, then it can be read for a few minutes at most, and the store never holds more than a fixed number of messages"
  - "Email Routing's one literal rule for the capture address is declared in staging's OpenTofu root only, and Email Routing's DNS and the Email Sending subdomain on staging's host are made once by the bootstrap with the Owner's token, never with CI's (D-281); the capture address is never committed (D-06) and production declares none of it"
  - "The capture Worker is staging-only: it is never deployed to production, whatever the deploy lists say, and production's live checks show nothing of it answers there"
security:
  - "Given a request to the capture store without CI's Access service token, or with the Owner's identity or any service token other than CI's, when it reaches the host, then Access or the Worker refuses it and no message is returned or deleted"
  - "Given a request that reaches the capture Worker with a missing, forged, expired or other-audience Cf-Access-Jwt-Assertion, then the Worker refuses it (defence in depth behind Access)"
  - "Given mail to any address other than the capture address, or not authenticated by the topmost Authentication-Results field from Cloudflare's own receiving server (mx.cloudflare.net, dmarc=pass) with exactly one From address on staging's sending domain, never a later or forged field, when it reaches the capture Worker, then it is rejected and nothing is stored"
  - "Given a flood of mail, or one oversized or malformed message, then the store stays within a fixed bound, refuses the rest, and never fails open"
  - "Given a stored message, then its Sign-in links are never written to a log, an error, a run summary or the repo, and CI's report names the scenario only"
  - "Given a captured Sign-in link handed to a live scenario, then the live report redacts it on every output"
  - "Given the deploy lists are edited so the capture Worker is not staging-only, when production deploys, then it is still refused"
  - "Given production, then there is no capture address, rule, Worker or store, and no test-only sign-in path exists in any environment (D-46)"
tasks:
  - PR 1 guards - staging-only route row, NEVER_PRODUCTION, the environments rule, the deploy guard, the CI client id placeholder, the held skeleton Worker, D-280
  - PR 2 store - acceptMail, linksIn, the Durable Object, email()
  - PR 3 reader - takeRequest, takeSince, admit, fetch() behind the Access check
  - PR 4 infra - the literal rule in staging's root, the bootstrap's one-time routing DNS and sending subdomain (D-281), the capture address placeholder, out of held.json, the guard's production refusal (FU-532)
  - PR 5 live - the live client and scenarios, addSecret, B21, the runbook, FU-461 closed
---

## Intent
Staging's live checks can sign in through the real flow (D-46) only if they can read the Sign-in link Fermata mails. This story gives staging one allowlisted capture address whose mail lands in a small, short-lived store that only CI can read, through Access, so no test-only sign-in path is ever needed, and the store itself is no new way in to staging or to anyone's mail.

## Interface
- An Email Worker (`email()` handler) bound to one Email Routing literal rule for the capture address on staging's routing subdomain; it rejects everything else.
- A read-once reader on staging's host, behind the staging Access application, that only CI's service token can use.
- A small client in `development/live/mail-capture/` that FER-0003's and FER-0007's live replays (FU-463) call to fetch a Sign-in link.

## Notes
- Filed from FU-461 (OPS-0003, D-46). Stephen chose (2026-12-09) a story of its own before FER-0003's live sign-in replay, a staging-only capture Worker whose mail is readable only through Access.
- `infra/modules/email` already puts Email Routing's DNS on a subdomain (`routing_subdomain`), built and tested, with no caller yet. Subdomains take literal rules only; catch-all is apex-only (Cloudflare Email Service docs, subdomains, 2026-12-02).
- A new trust boundary: mail containing a live staging sign-in credential, at rest and read over the network. Security research with dated sources (D-42), attacker scenarios (D-35), a threat-model row.
- Adding a Worker follows `development/scripts/environments/README.md`; a staging-only route and a staging-only storage binding are new to its rules.
- Who is allowed to send to the capture address, and Fermata's staging allowlist including it, are FER-0003's (D-46); this story makes the address available to it from staging's state.
- Agents never touch Cloudflare and never deploy (D-20): the first apply and deploy are Stephen's through the pipeline.

## Out of scope
Sending the Sign-in email (FER-0003), the live sign-in replay itself and Turnstile on staging (FU-463: FER-0003, FER-0007), production email (the email-domain onboarding, human-gated).
