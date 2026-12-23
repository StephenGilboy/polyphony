---
id: FER-0015
context: Access
epic: FER
title: The Owner adds a passkey and uses it for Owner steps
type: security
wave: null   # after Stephen accepts D-410, and after FER-0013 and FER-0014
branch: story/FER-0015-owner-passkeys
model_tier: top
paths:
  - development/backlog/stories/FER-0015-owner-passkeys-for-owner-steps.md
  - development/backlog/plans/FER-0015.md
  - development/backlog/pr-notes/FER-0015.md
  - crates/counterpoint/src/owner_passkey.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - edge/workers/overture/src/domain/headers.ts
  - edge/pnpm-lock.yaml
  - development/scripts/deploy/**
  - development/scripts/tests/deploy/**
  - development/runbooks/owner-sign-in.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [FER-0011, FER-0012]
decisions: [D-34, D-36, D-37, D-266, D-374, D-410]
blocked_by_oq: []
acceptance:
  - "Given no passkey, when the verified Owner opens the Grants page, then the Passkeys panel says none is set up and offers to add one, and every Owner step asks for a code as before"
  - "Given a verified Owner and a fresh Owner step, when the browser makes a passkey, then Fermata stores it, logs owner_passkey_added and emails the Owner at once"
  - "Given a stored passkey, when it answers on the Owner code page, then the Pending owner grant is released exactly as a valid code releases it"
  - "Given a stored passkey, when it answers at any other Owner step on the Grants page, then that step completes as it does with a code"
  - "Given a stored passkey, when an Owner step is shown, then the passkey is offered first and 'Use a code instead' is a separate choice"
  - "Given the passkey prompt is cancelled or fails, then the page says so, offers to try again, and does not ask for a code by itself"
  - "Given a passkey is removed after a fresh Owner step, then it never works again, and the removal is logged and emailed at once"
  - "Given a password manager that can make ML-DSA or ES384 passkeys, when a passkey is made, then ES256 is not chosen"
  - "Given a browser without JavaScript or passkeys, when an Owner step is shown, then a code still completes it"
  - "Given Lockdown is on, when the Owner adds or removes a passkey, then it succeeds and no Grant or token is issued"
security:
  - "Given a passkey answer made on another origin, a subdomain of the site included, when it is posted, then it is refused"
  - "Given a used, expired or altered challenge, when an answer to it is posted, then it is refused"
  - "Given a challenge made for one browser or one Owner step, when its answer is posted from another browser or for another step, then it is refused"
  - "Given a challenge made for signing in, when it is used to add a passkey, or the other way round, then it is refused"
  - "Given an answer without the user-verified flag, then it is refused"
  - "Given an answer from an unknown or removed passkey, or with a bad signature, then the one same refusal is shown and nothing is released"
  - "Given only the Owner's open Grants page session, when someone adds or removes a passkey, then nothing changes without a fresh Owner step"
  - "Given failed passkey answers, then they never spend the codes' hourly budget, and a code lockout never blocks a passkey"
  - "Given D1's rows, when someone reads them, then no passkey public key is readable without its sealing key"
  - "Given a passkey answer, then neither it, its challenge nor the public key appears in a log line, Audit entry, email or URL"
  - "Given the bootstrap reset changed the deploy secret, then no passkey made before it works"
  - "Given a page on this host that needs no passkey, then its headers turn the passkey feature off"
  - "Given the passkey's sealing key is absent, when an Owner step is shown, then codes work as before and no passkey is accepted"
tasks:
  - PR 1 rules, storage, sealing and the deploy-made key (Owner merge)
  - PR 2 add, name and remove a passkey on the Grants page
  - PR 3 use a passkey at every Owner step, then a short check by the Owner on staging with Touch ID
---

## Intent
The Owner confirms Owner steps with Touch ID or a password manager instead of typing a code. A copied page gets nothing from him when he does. Codes keep working in this story; FER-0016 lets him switch them off, which is what closes the phishing gap.

## Notes
- The finding, sources and library choice are in `development/backlog/plans/FER-0011.md`. Check them again: the algorithm support page changes monthly.
- When FER-0013 and FER-0014 are on `main`, add them to `depends_on`: they change the same pages. FER-0013's Confirmations are an Owner step too, so the challenge for one is tied to that Confirmation.
- `webcrypto_modern_algorithms` must be on in every environment and in the tests, or a post-quantum passkey can't be registered.
- The passkey answer is larger than the code form's size cap, most of all with ML-DSA. It needs its own cap.
- Chromium's virtual authenticator can drive the whole flow in tests. It can't show Touch ID, Safari or Bitwarden.
- The Owner's check on staging: add a passkey in Apple Passwords, release a Grant with it, remove it.
- The page needs a design board before the plan is approved.

## Out of scope
Switching authenticator codes off (FER-0016). Moving off ES256 (FU-905). Passkeys for Visitors. Signing in with no emailed link.
