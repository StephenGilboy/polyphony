---
id: FER-0012
context: Access
epic: FER
title: The Owner re-enrols the authenticator in Fermata after recovering with a backup code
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
depends_on: [CAD-0005, FER-0007, FER-0008, FER-0009]
decisions: [D-34, D-36, D-37, D-170, D-330, D-353]
blocked_by_oq: []
acceptance:
  - "the approved plan replaces these lines (D-41)"
security:
  - "Given an attacker holding only the Owner's open Grants page session, when they try to re-enrol the authenticator, then nothing changes without a fresh Owner code"
tasks:
  - survey, plan, plan review
---

## Intent
If the Owner loses the phone that holds his authenticator, he gets back in with the emailed Sign-in link and a backup code, then enrols a fresh authenticator on the Grants page, in the browser, with no laptop, bootstrap run or deploy. Fermata owns the Owner's TOTP secret after that first re-enrolment, kept encrypted, and alerts the Owner every time it changes. The bootstrap's reset stays as the last resort and always wins. Staging stops deriving its secret from the state passphrase, so a state rotation never locks the Owner out again.

## Notes
- Stephen chose option A on 2026-12-14 from the research write-up on Owner authenticator recovery (NIST SP 800-63B-4 §4.1.2.1, §4.2; OWASP MFA cheat sheet "Changing MFA factors").
- Today: Fermata reads `OWNER_TOTP_SECRET` once at startup (D-330), production's from the bootstrap, staging's derived by HKDF from the state passphrase (D-170). Backup sets are made on the Grants page (FER-0008).

## Out of scope
Passkeys (FER-0011 spike). Recovery with no backup code and no authenticator stays the bootstrap reset (D-36).
