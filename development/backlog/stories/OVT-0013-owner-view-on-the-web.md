---
id: OVT-0013
context: Site
epic: OVT
title: The Owner's own view on the web - a Fermata browser session that pages render for
type: security
wave: null   # blocked by OQ-24 (Stephen's pick in D-386); after OVT-0012 and FER-0007
branch: story/OVT-0013-owner-view
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/workers/fermata/**
  - edge/workers/cadence/**
  - crates/counterpoint/src/panels/**
  - development/threat-model.md
  - development/review/abuse-cases.md
depends_on: [OVT-0012, FER-0007, FER-0009]
decisions: [D-386, D-382, D-384, D-385, D-10, D-34, D-37, D-61, D-82]
blocked_by_oq: [OQ-24]
acceptance:
  - "after TOTP on Fermata's page, the Owner's browser holds a short-lived __Host- session cookie that Fermata issued and alone can resolve"
  - "Overture forwards the cookie unread to the page read, and Cadence asks Fermata for the Scope set it stands for"
  - "for the Owner's session, pages render Owner-only Panels and /status shows reasons and recent transitions"
  - "every page rendered for a session is Cache-Control private, no-store, with Vary Cookie, and never reads or writes the shared copies"
  - "the Owner can sign out from any page, and the session ends at its lifetime from config"
security:
  - "Given the session cookie sent to /mcp as a bearer or cookie, when used, then it is refused: it is never a Grant"
  - "Given Lockdown, when it starts, then every Owner browser session ends"
  - "Given a forged, expired or replayed cookie, when a page is asked for, then it renders for the public Viewer, exactly as with no cookie"
  - "Given a page rendered for the Owner, when the same URL is asked for without the cookie, then no Owner data comes back from any cache"
  - "Given Overture's logs, when a session is used, then the cookie's value never appears"
  - "Given a cross-site request carrying the cookie, when it reaches a page, then the page changes nothing (pages are reads only) and SameSite=Strict keeps the cookie off it"
tasks:
  - "research (D-42): browser session guidance at the time, BFF patterns, cookie prefixes"
  - "Fermata: session issue, resolve RPC for Cadence, end on Lockdown and sign-out"
  - "Cadence: second Viewer source on the page read"
  - "threat model row B26"
---

## Intent
The Owner sees the site as he can use it, private parts included, without Overture ever holding a token or a claim, and without any visitor being able to tell the Owner's parts exist (D-386).

## Notes
Written as the recommended next step; it is blocked by OQ-24, Stephen's pick on the design board. If he picks "public only", this story is dropped; if he picks "everyone signs in", FU-798 joins it.

## Out of scope
Visitors signed in on the web (FU-798). Draft previews (FU-797).
