---
id: INFRA-0007
context: Platform
epic: INFRA
title: Staging's mail capture store - Email Routing to a staging-only Worker, read only by CI through Access
type: security
wave: null   # before FER-0003's live sign-in replay (FU-463); after OPS-0003 and FER-0004
branch: story/INFRA-0007-staging-mail-capture
model_tier: top
paths:
  - edge/workers/mail-capture/**
  - infra/roots/staging/mail-capture.tf
  - infra/roots/staging/tests/mail-capture.tftest.hcl
  - infra/modules/email/**
  - development/live/mail-capture/**
  - development/scripts/tests/live/unit/mail-capture.test.mjs
  - development/backlog/followups.md
depends_on: [OPS-0003, FER-0004, INFRA-0005]
decisions: [D-46, D-47, D-44, D-104, D-150, D-06, D-20, D-30, D-33, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given Fermata on staging sends a Sign-in link to staging's capture address, when CI reads the capture store through Access with its service token, then it gets that Sign-in link"
  - "Given a captured message, when CI has read it once, then it is gone; and a message nobody reads is gone after the store's short retention, without anyone running anything"
  - "Given the capture store, then it keeps only what the live checks need (when the message arrived and the Sign-in links in it), never the whole message, its headers or its sender"
  - "Email Routing's records and its one literal rule for the capture address are declared in staging's OpenTofu root only; the capture address is never committed (D-06) and production declares none of it"
  - "The capture Worker is staging-only: it is never deployed to production, whatever the deploy lists say, and production's live checks show nothing of it answers there"
security:
  - "Given a request to the capture store without CI's Access service token, or with the Owner's identity or the owner service token, when it reaches the host, then Access or the Worker refuses it and no message is returned or deleted"
  - "Given a request that reaches the capture Worker with a missing, forged, expired or other-audience Cf-Access-Jwt-Assertion, then the Worker refuses it (defence in depth behind Access)"
  - "Given mail to any address other than the capture address, or not authenticated by Cloudflare's own receiving check as sent by staging's sending domain, when it reaches the capture Worker, then it is rejected and nothing is stored"
  - "Given a flood of mail, or one oversized or malformed message, then the store stays within a fixed bound, refuses the rest, and never fails open"
  - "Given a stored message, then its Sign-in links are never written to a log, an error, a run summary or the repo, and CI's report names the scenario only"
  - "Given production, then there is no capture address, rule, Worker or store, and no test-only sign-in path exists in any environment (D-46)"
tasks:
  - survey and plan first (D-41); the plan replaces these
  - staging-only capture Worker with an email() handler and a read-once HTTP reader behind Access
  - storage with a short retention and a fixed bound
  - Email Routing's subdomain records and the literal rule in staging's OpenTofu root
  - a reader for the live checks and the store's own attacker scenarios under development/live/mail-capture/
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
