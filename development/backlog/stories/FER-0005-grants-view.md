---
id: FER-0005
context: Access
epic: FER
title: Grants page - see and revoke your own Grants; the Owner sees all
type: security
wave: null   # after FER-0003 and ACC-0002
branch: story/FER-0005-grants-view
model_tier: top
paths:
  - edge/workers/fermata/src/domain/grants_view/**
  - edge/workers/fermata/src/shell/grants_view/**
  - edge/workers/fermata/src/pages/grants/**
  - edge/workers/fermata/test/grants_view/**
depends_on: [FER-0003, ACC-0002]
decisions: [D-09, D-11, D-26, D-34, D-39, D-87, D-104, D-120, D-123, D-30, D-32, D-35]
blocked_by_oq: []
acceptance:
  - "Given a Visitor signed in by Sign-in link, when they open the Grants page, then they see each of their Grants with its client, Scopes, when it was granted, when it expires and when it was last used, and nobody else's"
  - "Given a Visitor's Grant, when they revoke it, then revoked is in the Audit log and the Grant's next call through Cadence fails (D-09)"
  - "Given the Owner signed in, when they open the Grants page, then they see every Grant with its Subject's email and can revoke any of them"
  - "Given a Grant that ended, when the page lists Grants, then it shows how it ended (expired or revoked) for as long as its Audit log entries are kept"
  - "the revoke control is a native button in a form with a labelled confirmation; after revoking, focus moves to a status message that says what was revoked; the page passes the a11y testkit (D-123)"
  - "Overture links to the Grants page from / and /connect, and the page uses Overture's stylesheet from its stable path (D-87, FU-080)"
security:
  - "Given a Visitor edits a Grant id in the revoke form to another Subject's, when it is sent, then nothing is revoked and the answer matches an unknown id"
  - "Given a revoke posted from another origin, or without the page's session, when Fermata receives it, then it is refused"
  - "Given the page's session cookie, when it is set, then it is host-only, Secure, HttpOnly and SameSite=Strict, and expires with the Sign-in link's session"
  - "Given a Visitor's Grants page, when it is rendered, then client names and Scopes are escaped text and no other Subject's email appears"
  - "Given Lockdown is on, when the page loads, then it still shows Grants and revoking still works"
tasks:
  - a Sign-in link purpose for managing Grants, giving a short-lived host-only session
  - list Grants through the OAuth library joined with last-used and the Audit log; revoke through the library
  - page render functions and the Owner's all-Grants view
---

## Intent
Anyone who connected an agent can see what it can do and when it was last used, and switch it off in one step; the Owner can do the same for every connection. This is the visible half of the lockdown the project exists to show (D-09, D-87).

## Notes
- D-87 puts this page on Fermata's paths; FU-080 covers the Overture links.
- Open product question for the plan: D-34 guards tokens with Private scopes, not this page. Without a second factor, someone holding only the Owner's inbox would see every Visitor's email and could revoke any Grant. The plan should propose whether the Owner's all-Grants view asks for a TOTP code (which would add FER-0007 to `depends_on`), and the Plan reviewer escalates it if no decision covers it.
- FU-192's form lines and FU-208's copy-from-config apply. Forget me (FER-0010) adds its button here.

## Out of scope
Forget me and retention (FER-0010), the panic button (FER-0009), the Owner's TOTP step (FER-0007).
