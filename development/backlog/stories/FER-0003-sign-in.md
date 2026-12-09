---
id: FER-0003
context: Access
epic: FER
title: Sign-in - Turnstile, email, a single-use Sign-in link and the consent screen
type: security
wave: null   # after FER-0004, ACC-0002 and OVT-0001
branch: story/FER-0003-sign-in
model_tier: top
paths:
  - edge/workers/fermata/src/domain/sign_in/**
  - edge/workers/fermata/src/shell/sign_in/**
  - edge/workers/fermata/src/pages/**
  - edge/workers/fermata/test/sign_in/**
  - edge/workers/fermata/migrations/**
  - edge/workers/fermata/wrangler.jsonc
  - infra/roots/staging/main.tf
  - infra/roots/production/main.tf
  - development/scripts/infra/lib/static-checks.mjs
depends_on: [FER-0004, ACC-0001, ACC-0002, OVT-0001]
decisions: [D-07, D-08, D-10, D-11, D-34, D-39, D-46, D-47, D-86, D-87, D-104, D-120, D-123, D-06, D-30, D-32, D-33, D-35, D-42]
blocked_by_oq: [OQ-04, OQ-05]
acceptance:
  - "Given a client starts an authorization, when /authorize loads, then the page shows Turnstile and an email field, says how long a Sign-in link lasts, and links the privacy note"
  - "Given a Turnstile pass and an email, when the form is sent, then one Sign-in link is emailed and the page says to check the inbox, whatever the address"
  - "Given a usable Sign-in link, when it is opened, then the consent screen names the client, its redirect host and the Scopes that will actually be granted"
  - "Given the consent screen, when the person approves, then FER-0004 completes the Grant with those Scopes; when they deny, the client is told access was denied and no Grant exists"
  - "Given a Sign-in link was used once, when it is opened again, then it says the link was used and offers to start again, keeping the email typed"
  - "Given an expired Sign-in link, when it is opened, then it says what happened and how to start again"
  - "the email form is a native labelled field with autocomplete email; an error shows a summary that takes focus and names the field; nothing typed is lost; the pages pass the a11y testkit in light, dark and at phone width (D-123, 3.3.8)"
  - "Fermata's pages use Overture's stylesheet from its stable path and send headers from one module: a CSP with no inline script or style, Turnstile's origin only on /authorize (D-86, D-87)"
security:
  - "Given a Turnstile token that is missing, reused, for another hostname or another action, when the form is sent, then no email is sent and the page answers as for a failed check"
  - "Given an attacker starts an authorization for their own client and enters someone else's email, when that person opens the link in their own browser, then no Grant reaches the attacker's client"
  - "Given a known and an unknown email, when each requests a link, then the page, status and timing class are the same"
  - "Given many requests for one email, or from one IP across many emails, when they pass the configured limits, then no more email is sent and the page answers the same way (OQ-05)"
  - "Given a Sign-in link token, when it is stored, then only its keyed hash is kept, and a guessed or altered token matches nothing"
  - "Given the form is posted from another origin, when Fermata receives it, then it is refused as cross-site"
  - "Given an email with header-injection characters, when the Sign-in email is built, then it is refused before sending"
  - "Given staging, when a link is requested for an address not on staging's allowlist, then nothing is sent (D-46)"
tasks:
  - build on FER-0002's sign_in_links (no new table, no stored expiry, the creation time is stored and the expiry derived, D-240, D-245); a later migration adds the request-binding column; mint and hash tokens, insertSignInLink, a read by hash for the used and expired pages, and consumeSignInLink at the consent POST, using FER-0001's link rules
  - /authorize page and consent screen as pure render functions over page models
  - Turnstile Siteverify, Workers Rate Limiting binding keyed by hashed email and grouped IP, Email Service binding with allowed sender from config
  - fill FER-0004's sign-in seam so the production entry point builds
---

## Intent
A Visitor proves they own an email with nothing but a click, behind a bot check that keeps Fermata from mailing strangers in bulk, and sees exactly what they are granting before any token exists (D-07, D-10).

## Notes
- FER-0004 leaves a sign-in seam for this story: `/oauth/authorize` calls `SignIn.run(request, authRequest, clientLabel)` from `edge/workers/fermata/src/shell/oauth/sign_in/index.ts`, whose production module refuses every authorization (`TODO(FER-0003)`). Replace that one module; tests use the testkit's (`edge/packages/testkit/src/fermata/sign-in.ts`). The Client label it is given is already checked plain text; a client with no usable name never reaches it.
- FER-0004's live scenario `fermata.sign-in-unavailable` (in `development/live/fermata/scenarios.mjs`) expects the unavailable answer; this story's live flow (FU-472) replaces it. It registers a DCR client on each staging run; the library's 90-day registration TTL removes them.
- OQ-04's default is Cloudflare Email Service; the sender address comes from config (FU-204), never the repo. FU-135: check the apex's existing mail records before production email.
- OQ-05's default: Fermata limits link requests per email and per IP with the Rate Limiting binding, numbers in config (D-06). FU-134: call `infra/modules/turnstile` with the Worker's component and add the Rate Limiting binding to the naming rule's reviewed list.
- FU-192: D-123's form lines are above; the live sweep of `/authorize` (ACC-0004) and the one human pass (D-125) belong to Fermata's first live story. FU-208: consent and email copy come from config.
- Binding a Sign-in link to the browser that asked for it closes the attack above but stops opening the link on another device. It is the best guess; if the plan finds it hurts too much, it proposes a decision rather than dropping the scenario.
- D-34's rule for the Owner's address (no new link while one is unused) is FER-0007's acceptance; this story's link table must make it cheap.
- FER-0002 (D-245, FU-452) made `sign_in_links` and `consumeSignInLink`. A consume answers a used link the same as an unknown one, so acceptance 5 ("says the link was used ... keeping the email") is met by a read by hash that FER-0003 adds (a hash that matches a used record shows the used page with its email; one that matches nothing shows the generic start-again page). Opening the link only reads; the consume happens when the person approves or denies on the consent screen (the POST), never when the link is opened, because mail scanners and link previews fetch links. FER-0003 may add its browser-binding column to the consume's `WHERE`, so a link opened in another browser is never consumed by it. `token_hash` is a keyed HMAC-SHA-256 as 64 lower-case hex characters (the table refuses anything else); `sign_in_links (email, created_at)` is indexed for D-34's unused-link check. The next migration is a new `NNNN_<name>.sql` file, never an edit (FER-0002's repo test pins applied migrations by hash).

## Out of scope
The Pending owner grant and TOTP step (FER-0007), the Grants page (FER-0005), retention of link records (FER-0010).
