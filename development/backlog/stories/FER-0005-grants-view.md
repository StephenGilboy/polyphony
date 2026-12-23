---
id: FER-0005
context: Access
epic: FER
title: Grants page - see and revoke your own Grants; the Owner sees all
status: done
type: security
wave: null   # after FER-0003 and ACC-0002
branch: story/FER-0005-grants-view
model_tier: top
paths:
  - edge/workers/fermata/src/domain/grants_view/**
  - edge/workers/fermata/src/shell/grants_view/**
  - edge/workers/fermata/src/pages/grants/**
  - edge/workers/fermata/test/**
  - edge/workers/fermata/src/index.ts
  - edge/workers/fermata/src/shell/oauth/routes.ts
  - edge/workers/fermata/src/shell/oauth/link.ts
  - edge/workers/fermata/src/shell/oauth/ends.ts
  - edge/workers/fermata/src/shell/oauth/app.ts
  - edge/workers/fermata/src/shell/oauth/log.ts
  - edge/workers/fermata/src/shell/oauth/sign_in/**
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/domain/oauth/index.ts
  - edge/workers/fermata/src/domain/owner_grant/**
  - edge/workers/fermata/src/shell/owner_grant/alert.ts
  - edge/workers/fermata/src/domain/oauth/grant.ts
  - edge/workers/fermata/vitest.config.ts
  - edge/workers/fermata/src/domain/audit/**
  - edge/workers/fermata/src/domain/pages/**
  - edge/workers/fermata/src/domain/sign_in/**
  - edge/workers/fermata/migrations/0005_grants.sql
  - edge/workers/overture/src/**
  - edge/workers/overture/test/**
  - development/live/fermata/**
  - development/scripts/deploy/checks/fermata-d1.mjs
  - development/scripts/tests/deploy/unit/fermata.test.mjs
  - development/scripts/tests/live/**
  - development/threat-model.md
  - GLOSSARY.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/stories/FER-0007-owner-totp.md
  - development/backlog/stories/FER-0009-panic-lockdown.md
depends_on: [FER-0003, ACC-0002, FER-0007]
decisions: [D-09, D-11, D-26, D-34, D-39, D-87, D-104, D-120, D-123, D-30, D-32, D-35, D-255, D-266, D-267, D-268, D-269, D-325, D-326]
blocked_by_oq: []
acceptance:
  - "Given a Visitor signed in to the Grants page by a Grants link (a Sign-in link), when they open the Grants page, then they see each of their Grants with its client, Scopes, when it was granted, when it expires and when it was last used, and nobody else's"
  - "Given a Visitor's Grant, when they revoke it, then revoked is in the Audit log and the Grant's next call through Cadence fails (D-09)"
  - "Given the Owner signed in, when they open the Grants page after confirming with a TOTP code (D-34, D-326), then they see every Grant with its Subject's email and can revoke any of them"
  - "Given a Grant that ended, when the page lists Grants, then it shows how it ended (revoked, revoked by the Owner, expired) when the Audit log records it, and a neutral Ended otherwise, for as long as its Audit log entries are kept"
  - "the revoke control is a native button in a form with a labelled confirmation; after revoking, focus moves to a status message that says what was revoked; the page passes the a11y testkit (D-123)"
  - "Overture links to the Grants page from / (FU-630 for /connect), and the page uses Overture's stylesheet from its stable path (D-87, FU-080)"
security:
  - "Given a Visitor edits a Grant id in the revoke form to another Subject's, when it is sent, then nothing is revoked and the answer matches an unknown id"
  - "Given a revoke posted from another origin, or without the page's session, when Fermata receives it, then it is refused"
  - "Given the page's session cookie, when it is set, then it is host-only, Secure, HttpOnly and SameSite=Strict, and expires at the Grants session's end (the Sign-in link's lifetime after it was opened), checked on the server, never renewed or extended, even by the Owner's TOTP step"
  - "Given a Visitor's Grants page, when it is rendered, then client names and Scopes are escaped text and no other Subject's email appears"
  - "Given an Owner session without a TOTP step, when the page loads, then it lists only the Owner's own Grants and no other Subject's email"
  - "Given wrong codes at the Grants page's TOTP step, when they are submitted, then they count toward the same per-Owner hourly lockout as FER-0007's, are logged and alert the Owner"
  - "Given a Grants link opened in another browser, or a session id the server never issued, when it is used, then no session starts and nothing is listed"
  - "Given a Grants link posted as approve or deny, or an authorize link posted as Open, when Fermata receives it, then nothing is consumed, completed or started"
  - "Given a GET to the revoke path, when it reaches Fermata, then it is 405 and nothing is revoked"
  - "Given a page link with another Subject's or a made-up Grant id in revoked=, when it is opened, then no status names a client"
tasks:
  - a Sign-in link purpose for managing Grants, giving a short-lived host-only session
  - list Grants through the OAuth library joined with last-used and the Audit log; revoke through the library
  - page render functions and the Owner's all-Grants view
  - migration 0005 - grants_link_requests, grants_sessions, purpose-exclusive triggers (D-325)
  - new proofs subject_revoked and owner_revoked; new audit events grants_session_started and revoked_by_owner
  - live scenario fermata.grants-page
---

## Intent
Anyone who connected an agent can see what it can do and when it was last used, and switch it off in one step; the Owner can do the same for every connection. This is the visible half of the lockdown the project exists to show (D-09, D-87).

## Notes
- D-87 puts this page on Fermata's paths; FU-080 covers the Overture links.
- Open product question for the plan: D-34 guards tokens with Private scopes, not this page. Without a second factor, someone holding only the Owner's inbox would see every Visitor's email and could revoke any Grant. The plan should propose whether the Owner's all-Grants view asks for a TOTP code (which would add FER-0007 to `depends_on`), and the Plan reviewer escalates it if no decision covers it.
- FU-192's form lines and FU-208's copy-from-config apply. Forget me (FER-0010) adds its button here.
- Approved plan: `development/backlog/plans/FER-0005.md`. Stephen chose a TOTP step for the Owner's all-Grants view (card, 2026-12-12; D-326), so PR 4 waits for FER-0007. The Lockdown line moved to FER-0009, where Lockdown is built.

## Out of scope
Forget me and retention (FER-0010), the panic button and Lockdown's effect on this page (FER-0009), building the Owner's TOTP step (FER-0007; this page reuses it), the `/connect` link (FU-630).
