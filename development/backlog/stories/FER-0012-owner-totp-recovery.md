---
id: FER-0012
context: Access
epic: FER
title: The Owner re-enrols the authenticator in Fermata after recovering with a backup code
status: done
type: security
wave: null   # after CAD-0005; not a launch gate
branch: story/FER-0012-owner-totp-recovery
model_tier: top
paths:
  - development/backlog/stories/FER-0012-owner-totp-recovery.md
  - development/backlog/plans/FER-0012.md
  - development/backlog/pr-notes/FER-0012.md
  - development/backlog/epics/FER.md
  - development/backlog/readiness.md
  - requirements/decisions/**
  - development/backlog/followups/**
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/owner_totp_*.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/schema_export.rs
  - edge/packages/counterpoint/**
  - edge/workers/fermata/migrations/0013_owner_totp_enrolments.sql
  - edge/workers/fermata/src/**
  - edge/workers/fermata/test/**
  - edge/workers/fermata/package.json
  - edge/pnpm-lock.yaml
  - development/scripts/deploy/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/tests/live/**
  - development/live/lib/main.mjs
  - .github/workflows/deploy.yml
  - development/scripts/repo-settings/settings.json
  - development/scripts/environments/parity-allowed.json
  - development/scripts/tests/repo-settings/**
  - development/self-hosting.md
  - development/runbooks/bootstrap.md
  - development/runbooks/secret-rotation.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/self-hosting.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [CAD-0005, FER-0007, FER-0008, FER-0009]
decisions: [D-34, D-36, D-37, D-170, D-330, D-353, D-374]
blocked_by_oq: []
acceptance:
  - "Given no Authenticator enrolment, when an Owner code is checked, then the deploy's OWNER_TOTP_SECRET checks it exactly as before"
  - "Given a Live enrolment made over the current deploy secret, when a code from the deploy secret is entered, then it is refused, and a code from the enrolment releases"
  - "Given a Live enrolment made over an older deploy secret, when a code from the current deploy secret is entered, then it releases (the bootstrap reset outranks)"
  - "Given a Live enrolment over the current deploy secret that can't be unsealed, then Private scopes are refused and no code releases"
  - "Given a staging state rotation, when it completes, then the Owner's staging TOTP secret is unchanged"
  - "Given the bootstrap runs without staging's secret, then it makes one and shows it once; with --rotate owner-totp-staging it replaces it"
  - "Given no Authenticator enrolment, when the verified Owner opens the Grants page, then the Authenticator panel says the first-run text"
  - "Given a Live enrolment, when the Owner opens the Grants page, then the panel says when it was set up"
  - "Given the verified Owner, when he enters an Owner code under Set up a new authenticator, then a Pending enrolment is made and the page shows its QR, text and otpauth link once"
  - "Given a Pending enrolment, when a code from it is entered within 10 minutes, then it becomes Live, the old secret stops working, owner_totp_enrolled is logged and the Owner is emailed at once"
  - "Given a Pending enrolment, when a wrong code is entered, then it is refused, counted toward the lockout, and the secret is not shown again"
  - "Given a Pending enrolment older than 10 minutes, when its code is entered, then nothing changes and the page says the expired text"
  - "Given the enrolment began with a backup code, when it is confirmed, then the backup set is replaced, the ten new codes are shown once, and the page and the email say the old codes stopped working"
  - "Given Lockdown is on, when the Owner re-enrols, then it succeeds and no Grant or token is issued"
  - "Given OWNER_TOTP_KEY is absent, when re-enrolment starts, then the page says it is unavailable and nothing changes"
  - "Given a backup code was used, when the Owner is emailed, then the email says how many are left and where to make a new set"
security:
  - "Given an attacker holding only the Owner's open Grants page session, when they try to re-enrol the authenticator, then nothing changes without a fresh Owner code"
  - "Given a cross-site POST to either re-enrolment route, then it is refused and nothing is written"
  - "Given an attacker holding D1's rows, when they read owner_totp_enrolments, then no TOTP secret is readable without OWNER_TOTP_KEY"
  - "Given a confirmed enrolment, when any page or route is asked for it, then the secret is never returned"
  - "Given an attacker guessing confirm codes, when they pass five failures in an hour across every kind of Owner code, then the lockout holds and the Pending enrolment can't be confirmed"
  - "Given a Pending enrolment started in one Grants session, when another session or Subject posts a confirm code, then it is refused"
  - "Given a confirm code was used, when it is entered again in its step, then it is refused"
  - "Given a re-enrolment, then the secret, its base32 text and the otpauth URI appear in no log line, Audit entry, alert email, error page or URL"
  - "Given the enrol, confirm or done page, then it is served with cache-control: no-store"
  - "Given a confirm form with a began_with or enrolment id field added, then it is ignored"
tasks:
  - PR 1 rules, migration 0013, sealing and the stored-secret resolver (lane)
  - PR 4 staging stops deriving; bootstrap makes staging's secret (Owner merge; run the bootstrap from the branch first)
  - PR 2a OWNER_TOTP_KEY row (Owner merge), after PR 4
  - PR 2b re-enrol on the Grants page (lane), after PR 4 and 2a
  - PR 3 a used backup code offers a new set (lane)
---

## Intent
If the Owner loses the phone that holds his authenticator, he gets back in with the emailed Sign-in link and a backup code, then enrols a fresh authenticator on the Grants page, in the browser, with no laptop, bootstrap run or deploy. Fermata owns the Owner's TOTP secret after that first re-enrolment, kept encrypted, and alerts the Owner every time it changes. The bootstrap's reset stays as the last resort and always wins. Staging stops deriving its secret from the state passphrase, so a state rotation never locks the Owner out again.

## Notes
- Stephen chose option A on 2026-12-14 from the research write-up on Owner authenticator recovery (NIST SP 800-63B-4 §4.1.2.1, §4.2; OWASP MFA cheat sheet "Changing MFA factors").
- Today: Fermata reads `OWNER_TOTP_SECRET` once at startup (D-330), production's from the bootstrap, staging's derived by HKDF from the state passphrase (D-170). Backup sets are made on the Grants page (FER-0008).

- The empty-state panel text is Owner-only, so no live staging check reads it; Vitest page tests do.
- The `totp_reset_outranked` alert follow-up does not block the production release: the reset is itself the Owner's deliberate step behind an approved deploy.
- Rule 5 reads D-37 more narrowly than its words ("Fermata issues nothing"): no Grant or token, but the Owner's own factors stay changeable. D-374 says so.

## Out of scope
Passkeys (FER-0011 spike). Recovery with no backup code and no authenticator stays the bootstrap reset (D-36).
