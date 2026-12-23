---
id: FER-0011
context: Access
epic: FER
title: Spike - passkeys (WebAuthn) as an Owner factor, for Touch ID and password managers
type: spike
wave: null   # after CAD-0005; not a launch gate
branch: story/FER-0011-passkeys
model_tier: top
paths:
  - development/backlog/plans/FER-0011.md
  - development/backlog/pr-notes/FER-0011.md
  - development/backlog/stories/FER-0011-owner-passkeys.md
  - development/backlog/stories/FER-0015-owner-passkeys-for-owner-steps.md
  - development/backlog/stories/FER-0016-switch-authenticator-codes-off.md
  - development/backlog/epics/FER.md
  - development/backlog/readiness.md
  - development/backlog/followups/**
  - requirements/decisions/**
depends_on: [CAD-0005, FER-0007, FER-0008]
decisions: [D-34, D-36, D-266, D-358, D-374, D-410]
blocked_by_oq: []
acceptance:
  - "a written finding, with current sources (W3C WebAuthn Level 3, FIDO passkey guidance, NIST SP 800-63B-4 on syncable authenticators, OWASP), on using a passkey to release an Owner Grant and confirm Owner steps, in place of or beside the TOTP code"
  - "the finding covers platform passkeys (Touch ID) and password-manager passkeys (Bitwarden), synced versus device-bound, how a passkey is enrolled and re-enrolled after launch (beside the TOTP recovery story), and what changes in Fermata, its storage and the Grants page"
  - "it names a WebAuthn server library that runs on Workers, or the parts Fermata would write itself, with a verdict on each"
  - "a recommended option put to Stephen as a proposed decision, with the stories it would need"
security:
  - "Given the finding, then it says how a passkey resists phishing on the release page, and what an attacker holding the Owner's inbox, or one synced device, could still do"
tasks:
  - read the current sources and the libraries
  - write the finding and the proposed decision
---

## Intent
Stephen wants to release Owner Grants and confirm Owner steps with Touch ID or a password manager's passkey instead of typing a TOTP code. Find out whether and how, after launch.

## Notes
- From the Dec 14 security audit: no phishing-resistant Owner factor today (TOTP and backup codes only).
- Today's factors: TOTP (FER-0007, D-34), backup codes (FER-0008, D-36). The TOTP recovery story (option A, after launch) moves the Owner's TOTP secret into Fermata; a passkey would enrol through the same path.

## Out of scope
Building it: the finding proposes the stories.
