---
id: FER-0003
context: Access
epic: FER
title: Sign-in - Turnstile, email, a single-use Sign-in link and the consent screen
status: done
type: security
wave: null   # after FER-0004, ACC-0002 and OVT-0001
branch: story/FER-0003-sign-in
model_tier: top
paths:
  - edge/workers/fermata/src/domain/sign_in/**
  - edge/workers/fermata/src/domain/pages/**
  - edge/workers/fermata/src/domain/oauth/**
  - edge/workers/fermata/src/domain/config.ts
  - edge/workers/fermata/src/shell/sign_in/**
  - edge/workers/fermata/src/shell/oauth/**
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/shell/startup.ts
  - edge/workers/fermata/src/index.ts
  - edge/workers/fermata/src/pages/**
  - edge/workers/fermata/test/**
  - edge/workers/fermata/migrations/**
  - edge/workers/fermata/wrangler.jsonc
  - edge/workers/fermata/package.json
  - edge/workers/fermata/tsconfig.a11y.json
  - edge/workers/fermata/playwright.config.ts
  - edge/workers/fermata/tsconfig.json
  - edge/workers/fermata/vitest.config.ts
  - edge/workers/fermata/a11y/**
  - edge/packages/testkit/src/fermata/**
  - edge/pnpm-lock.yaml
  - infra/modules/turnstile/**
  - infra/roots/staging/fermata.tf
  - infra/roots/production/fermata.tf
  - development/scripts/infra/lib/static-checks.mjs
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - development/scripts/deploy/secrets.json
  - development/scripts/deploy/held.json
  - development/scripts/deploy/staging-only.json
  - development/scripts/repo-settings/settings.json
  - development/scripts/deploy/lib/**
  - .github/workflows/deploy.yml
  - edge/packages/testkit/src/environments.ts
  - development/runbooks/deploy.md
  - development/scripts/tests/deploy/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/bootstrap/**
  - development/live/fermata/**
  - development/live/lib/main.mjs
  - development/live/hook/run.sh
  - development/scripts/tests/live/**
  - development/self-hosting.md
  - development/runbooks/bootstrap.md
  - development/threat-model.md
  - development/backlog/followups.md
  - requirements/decisions.md
depends_on: [FER-0004, ACC-0001, ACC-0002, OVT-0001, INFRA-0007]
decisions: [D-07, D-08, D-10, D-11, D-34, D-39, D-46, D-47, D-86, D-87, D-104, D-120, D-123, D-06, D-30, D-32, D-33, D-35, D-42, D-255, D-261, D-265, D-266, D-267, D-268, D-269, D-318]
blocked_by_oq: [OQ-04, OQ-05]
acceptance:
  - "Given a client starts an authorization, when /oauth/authorize loads, then the page shows Turnstile and an email field, says how long a Sign-in link lasts, and links the privacy note"
  - "Given a Turnstile pass and an email, when the form is sent, then one Sign-in link is emailed and the page says to check the inbox, whatever the address"
  - "Given a usable Sign-in link, when it is opened, then the consent screen names the client, its redirect host and the Scopes that will actually be granted"
  - "Given the consent screen, when the person approves, then FER-0004 completes the Grant with those Scopes; when they deny, the client is told access was denied and no Grant exists"
  - "Given a Sign-in link was used once, when it is opened again in the browser that asked, then it says the link was used and offers to start again, keeping the email typed; in any other browser it shows the generic start-again page"
  - "Given an expired Sign-in link, when it is opened or approved, then it says what happened and how to start again, and no Grant exists"
  - "the email form is a native labelled field with autocomplete email; an error shows a summary that takes focus and names the field; nothing typed is lost; the pages pass the a11y testkit in light, dark and at phone width (D-123, 3.3.8)"
  - "Fermata's pages use Overture's stylesheet from its stable path and send headers from one module: a CSP with no inline script or style, Turnstile's origin only on pages that carry the sign-in form: /authorize and the used and expired link pages' start-again form (D-86, D-87, D-267)"
security:
  - "Given a Turnstile token that is missing, reused, for another hostname or another action, when the form is sent, then no email is sent and the page answers as for a failed check"
  - "Given an attacker starts an authorization for their own client and enters someone else's email, when that person opens the link in their own browser, then no Grant reaches the attacker's client"
  - "Given a known and an unknown email, when each requests a link, then the page, status and timing class are the same"
  - "Given many requests for one email, even at once, or from one IP group across many emails, when they pass the configured limits, then no more email is sent and the page answers the same way (OQ-05)"
  - "Given a Sign-in link token, when it is stored, then only its keyed hash is kept, and a guessed or altered token matches nothing"
  - "Given the form is posted from another origin, when Fermata receives it, then it is refused as cross-site"
  - "Given an email with header-injection characters, when the Sign-in email is built, then it is refused before sending"
  - "Given staging, when a link is requested for an address not on staging's allowlist, then nothing is sent (D-46)"
  - "Given any sign-in path (the form, a limited or refused request, a failed send, opening or approving a link), when Fermata logs, then no email, token, cookie, IP or stored authorize query appears"
  - "Given Turnstile's public test secret, when Fermata starts in production or the production deploy's pre-flight runs, then it is refused"
tasks:
  - "PR 1: widen FER-0004's sign-in seam with preview(email) and Denied (D-265); pure page renderers and one headers module"
  - "PR 2: migration 0004 (auth_query, browser_hash, written once); /oauth/link/<token> GET reads, POST consumes with the browser hash in its WHERE and checks expiry with sign_in_link_state on the consumed createdAt; re-validate the stored query through the library (D-266)"
  - "PR 3: siteverify (hostname, action, idempotency_key, fail closed); the per-email limit as one guarded INSERT ... SELECT ... WHERE count < limit; the grouped-IP limit through the Rate Limiting binding; Turnstile per environment (D-267, D-268)"
  - "PR 4: the Sign-in mail through the send_email binding, staging's allowlist, the send in waitUntil; switch the production seam; retire fermata.sign-in-unavailable (D-269)"
  - "PR 5: the live sign-in replay on staging through the capture store (FU-463, FU-472)"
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

- Plan (approved 2026-12-10, `development/backlog/plans/FER-0003.md`): five PRs. D-265 the seam previews before it signs in and the link has its own path `/oauth/link/<token>`; D-266 a link works only in the browser that asked (DECIDED by Stephen 2026-12-10); D-267 staging uses Turnstile's public test pair and production refuses it; D-268 the per-email limit is exact in D1 and the grouped-IP limit uses the binding; D-269 the Sign-in mail. Each decision lands as a PROPOSED entry in the PR that builds it, which also adds it (and D-255, D-261, D-262, D-281 once those are on main) to `decisions:`.

## Out of scope
The Pending owner grant and TOTP step (FER-0007), the Grants page (FER-0005), retention of link records (FER-0010).
