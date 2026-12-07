---
id: FER-0005
context: Access
epic: FER
title: The Grants page - see and revoke your own Grants; the Owner sees every Grant
type: security
wave: null   # after FER-0003 and FER-0007
branch: story/FER-0005-grants-page
model_tier: top
paths:
  - edge/workers/fermata/src/domain/grants/**
  - edge/workers/fermata/src/shell/grants/**
  - edge/workers/fermata/test/grants/**
depends_on: [FER-0003, FER-0007, ACC-0001, ACC-0002]
decisions: [D-09, D-10, D-26, D-30, D-32, D-34, D-35, D-37, D-39, D-86, D-87, D-104, D-120, D-123]
blocked_by_oq: []
acceptance:
  - "Given a Visitor signed in by email link, when they open the Grants page under Fermata's paths, then they see each of their Grants: client name, Scopes, created, expires and last used (V3)"
  - "Given a Visitor's own Grant, when they revoke it, then the next call with its tokens fails and revoked is in the Audit log with who revoked it (D-09)"
  - "Given a Visitor without a sign-in session, when they open the page, then they are sent to sign in and come back to it"
  - "Given the Owner signed in by email, when they confirm with a TOTP code (FER-0007's check), then the page shows every Grant by Subject with its email, Scopes and last used, and they can revoke any (O2)"
  - "Given the Owner signed in without a code, then the page shows only the Owner's own Grants, as for any Visitor"
  - "Overture links to the page from / and /connect, and the page uses Overture's stylesheet from its stable path (D-87, FU-080)"
  - "page copy comes from config, not code (D-104, FU-208)"
  - "the list is a table with headers, the revoke control is a native button that names the Grant, a revoke is announced, and the page passes the a11y testkit (D-123, FU-192)"
security:
  - "Given a Visitor who posts a revoke for another Subject's Grant id, then it is refused with the same answer as an unknown id and nothing changes"
  - "Given a revoke posted from another origin or without the form's token, then it is refused as cross-site"
  - "Given an attacker with only the Owner's inbox, when they open the page, then they see only the Owner's own Grants and no Visitor's email"
  - "Given the Owner's confirmed view, when it has been idle past its short lifetime, then it falls back to own Grants and asks for a code again"
  - "Given a client name with markup or control characters, when it is listed, then it is escaped text"
  - "Given the page, then it is served with Cache-Control no-store and D-86's headers"
tasks:
  - domain - a Grant row from the library's record, last-used and the Audit log; who may see and revoke what, as pure functions
  - shell - list and revoke through the library (listUserGrants, revokeGrant) by SubjectId; the Owner's confirmed view through FER-0007's code check
---

## Intent
Showing the lockdown is a point of the project (D-09): anyone can see and end their own connections, and the Owner can see and end everyone's, without an inbox alone being enough to read every Visitor's email.

## Notes
- The Owner's every-Grant view asking for a TOTP code is this story's best guess; D-34 asks for the code only for Private scopes. The PR that filed this story asks Stephen.
- The panic button lives on this page (FER-0009); Forget me too (FER-0010).

## Out of scope
Lockdown (FER-0009). Forget me (FER-0010). Backup codes standing in for the code (FER-0008 adds them wherever a code is asked).
