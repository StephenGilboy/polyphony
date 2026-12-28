---
id: OVT-0013
context: Site
epic: OVT
title: The Owner's own view on the web - a Fermata browser session that pages render for
type: security
wave: null   # after OVT-0012, FER-0013 and CAD-0014 (D-386 decided 2026-12-19; the session itself is FER-0013 since 2026-12-23)
branch: story/OVT-0013-owner-view
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/workers/cadence/**
  - edge/workers/fermata/wrangler.jsonc
  - crates/counterpoint/src/panels/**
  - development/scripts/environments/**
  - development/live/**
  - development/threat-model.md
  - development/review/abuse-cases.md
depends_on: [OVT-0012, FER-0013, CAD-0014]
decisions: [D-386, D-382, D-384, D-385, D-426, D-10, D-34, D-37, D-61, D-82]
blocked_by_oq: []
acceptance:
  - "given the Owner session FER-0013 started, every public page can render for the Owner"
  - "Overture forwards the cookie unread to the page read, and Cadence asks Fermata for the Scope set it stands for"
  - "for the Owner's session, pages render Owner-only Panels and /status shows reasons and recent transitions"
  - "every page rendered for a session is Cache-Control private, no-store, with Vary Cookie, and never reads or writes the shared copies"
  - "every page rendered for the Owner sends form-action 'self' and referrer-policy same-origin, so its sign-out reaches Fermata; the public view keeps its stricter headers"
  - "the Owner can sign out from any page, and the session ends when FER-0013 says it does"
  - "once this story is released, the Owner's session works on production: OWNER_PAGES is on there, its parity-allowed.json entry is gone and the live check no longer expects a 404 at /oauth/confirm, unless an earlier story did this"
  - "given staging, when the Owner signs in there, then the session works on a page and ends at sign-out; the result is in the PR notes before OWNER_PAGES goes on in production, unless an earlier story turned it on"
security:
  - "Given the session cookie sent to /mcp as a bearer or cookie, when used, then it is refused: it is never a Grant"
  - "Given Lockdown, when it starts, then every Owner browser session ends"
  - "Given a forged, expired or replayed cookie, when a page is asked for, then it renders for the public Viewer, exactly as with no cookie"
  - "Given a page rendered for the Owner, when the same URL is asked for without the cookie, then no Owner data comes back from any cache"
  - "Given Overture's logs, when a session is used, then the cookie's value never appears"
  - "Given a cross-site request carrying the cookie, when it reaches a page, then the page changes nothing (pages are reads only) and SameSite=Strict keeps the cookie off it"
tasks:
  - "research (D-42): browser session guidance at the time, BFF patterns, cookie prefixes"
  - "Cadence: second Viewer source on the page read"
  - "threat model: extend the Owner session's row (FER-0013)"
---

## Intent
The Owner sees the site as he can use it, private parts included, without Overture ever holding a token or a claim, and without any visitor being able to tell the Owner's parts exist (D-386).

## Notes
Stephen picked this as the next step on 2026-12-19 (D-386, OQ-24 closed). On 2026-12-23 its Fermata half (the session, its sign-out and Lockdown) moved to FER-0013, which this story now depends on. CAD-0014 is a dependency only for Cadence's binding to Fermata's `OwnerPages`; this story uses none of its writes. The security lines stay here as checks on the pages. Visitors signed in on the web stay FU-798.

## Out of scope
Visitors signed in on the web (FU-798). Draft previews (FU-797).
