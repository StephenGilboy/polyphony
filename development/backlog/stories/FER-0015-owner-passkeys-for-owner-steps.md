---
id: FER-0015
context: Access
epic: FER
title: The Owner adds a passkey and uses it for Owner steps
type: security
wave: null   # after Stephen accepts D-410, and after FER-0013, FER-0014 and FER-0019
branch: story/FER-0015-owner-passkeys
model_tier: top
paths:
  - development/backlog/stories/FER-0015-owner-passkeys-for-owner-steps.md
  - development/backlog/plans/FER-0015.md
  - development/backlog/pr-notes/FER-0015.md
  - crates/counterpoint/src/owner_passkey.rs
  - crates/counterpoint/src/owner_backup.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - edge/workers/cadence/**
  - edge/workers/overture/**
  - edge/pnpm-lock.yaml
  - development/scripts/deploy/**
  - development/scripts/tests/deploy/**
  - development/runbooks/owner-sign-in.md
  - development/runbooks/bootstrap.md
  - development/runbooks/restore.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [FER-0011, FER-0012, FER-0018]
decisions: [D-34, D-36, D-37, D-266, D-355, D-374, D-410]
blocked_by_oq: []
acceptance:
  - "Given no passkey, when the verified Owner opens the Grants page, then the Passkeys panel says none is set up and offers to add one, and every Owner step asks for a code as before"
  - "Given a verified Owner and a fresh Owner step, when the browser makes a passkey, then Fermata stores it, logs owner_passkey_added, emails the Owner at once and ends his other Grants and Owner sessions with their Confirmations"
  - "Given the fresh Owner step was a backup code, when the passkey is added, then the backup set is replaced in the same commit the new codes are shown once, and the page lists every earlier passkey with a way to remove it"
  - "Given the passkey prompt is cancelled after that step, when the Owner tries again before the enrolment expires, then no second code is asked for"
  - "Given a stored passkey, when the Owner replaces it, then the old one stops only in the commit that saves the new one, and the page says to delete the old entry from the password manager"
  - "Given a replacement whose answer never reaches Fermata, then the old passkey still works, in the password manager and in Fermata"
  - "Given a stored passkey, when the Owner adds a second one in the same password manager, then both work"
  - "Given a passkey was added, when the next Owner step is shown, then it says when"
  - "Given a stored passkey, when it answers on the Owner code page, then the Pending owner grant is released exactly as a valid code releases it"
  - "Given a stored passkey, when it answers at any other Owner step on the Grants page, then that step completes as it does with a code"
  - "Given a passkey answer at the Grants page's Owner step, when it releases, then an Owner session starts exactly as a code starts one"
  - "Given an open Confirmation and a stored passkey, when Overture shows its confirm page, then the page has no code field and leads to Fermata's /oauth/confirm"
  - "Given Fermata's /oauth/confirm, when a passkey answers for that Confirmation, then it is confirmed and returns exactly as with a code"
  - "Given a request that gets FER-0014's line on the app's name, or its box, when the Owner code page offers a passkey, then both come before the passkey button and the box says 'Continue only if'"
  - "Given a stored passkey, when an Owner step is shown, then the passkey is offered first and 'Use a code instead' is a separate choice"
  - "Given the passkey prompt is cancelled or fails, then the page says so, offers to try again, and does not ask for a code by itself"
  - "Given a passkey is removed after a fresh Owner step, then it never works again, the removal is logged and emailed at once, and his other sessions end"
  - "Given the first try to make a passkey, then the browser is asked for ML-DSA-65, ML-DSA-44 or ES384 and never for ES256"
  - "Given that try failed, when the page answers, then it offers an ES256 passkey as a separate choice that names its end date"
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
  - "Given one captured Owner code and a live Grants session, but not the inbox, then no passkey can be added or replaced"
  - "Given failed passkey answers, then they never spend the codes' hourly budget, and a code lockout never blocks a passkey"
  - "Given D1's rows, when someone reads them, then no passkey public key is readable without its sealing key"
  - "Given a passkey answer, then neither it, its challenge nor the public key appears in a log line, Audit entry, email or URL"
  - "Given the bootstrap reset changed the deploy secret, then no passkey and no backup set made before it works, a set an attacker made included"
  - "Given adding or replacing a passkey, or making a backup set, was begun before the bootstrap reset changed the deploy secret, when it is finished after, then it is refused and nothing is stored"
  - "Given a backup set with no recorded fingerprint, then it works as before and the Grants page asks for a new set"
  - "Given a challenge made for one Confirmation, when its answer is posted for another, then it is refused"
  - "Given an ES256 answer under either of its numbers (-7 or -9), then it is stored and judged as ES256"
  - "Given a page on this host that needs no passkey, then its headers turn the passkey feature off"
  - "Given the passkey's sealing key is absent, when an Owner step is shown, then codes work as before and no passkey is accepted"
tasks:
  - PR 1 rules, storage, sealing, the deploy-made key and the backup set's fingerprint (Owner merge)
  - PR 2 add, name, replace and remove a passkey on the Grants page
  - PR 3 use a passkey at every Owner step, Confirmations included, then a short check by the Owner on staging with Touch ID
---

## Intent
The Owner confirms Owner steps with Touch ID or a password manager instead of typing a code. A copied page gets nothing from him when he does. Codes keep working in this story; FER-0016 lets him switch them off, which is what closes the phishing gap.

## Notes
- The finding, sources and library choice are in `development/backlog/plans/FER-0011.md`. Check them again: the algorithm support page changes monthly.
- When FER-0013, FER-0014 and FER-0019 are on `main`, add them to `depends_on`. The first two change the same pages. FER-0019 brings the emailed link that adding or replacing a passkey must also need, beside the fresh Owner step. If this story is built first all the same, FER-0019 must cover passkeys before OVT-0015's route opens. OVT-0015 and CAD-0014 join them if they are built first.
- **Confirmations.** Overture's Owner pages carry no script, so a passkey can't be used there. Fermata says, as it opens a Confirmation, whether a passkey is stored; Cadence passes that on; Overture shows "Continue to confirm" to `/oauth/confirm?c=` in place of the code field. Nothing about the passkey itself leaves Fermata. If OVT-0015 isn't built yet, it is built this way from the start.
- **User handle:** random, one per passkey. A shared one lets a new passkey overwrite the old in the password manager before Fermata has saved it (WebAuthn §5.4).
- **RP ID:** Fermata's own host in each environment. It is permanent: a new host ends every passkey.
- **The backup set's fingerprint** amends D-355. `bootstrap.md` says today that backup codes survive a reset; change it. The incident runbook then says that a new set follows a reset, and that a stolen device leaves the syncing account before the passkey is replaced.
- **Restores.** `restore.md` says to check the Passkeys panel after Fermata's database is restored, because a removed passkey can come back, and to run the bootstrap reset if the restore follows a break-in.
- `webcrypto_modern_algorithms` must be on in every environment and in the tests, or a post-quantum passkey can't be registered.
- The passkey answer is larger than the code form's size cap, most of all with ML-DSA. It needs its own cap.
- Chromium's virtual authenticator can drive the whole flow in tests. It can't show Touch ID, Safari or Bitwarden.
- The Owner's check on staging: add a passkey in Apple Passwords in Safari (the first try is expected to fail, then ES256), release a Grant with it, confirm a Confirmation, replace it, remove it.
- The page needs a design board before the plan is approved.
- The build's plan answers notes 5, 7 and 8 of FER-0011's round 3 plan review.

## Out of scope
Switching authenticator codes off (FER-0016). Moving off ES256 (FU-905). Passkeys for Visitors. Signing in with no emailed link.
