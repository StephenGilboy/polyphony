---
id: FER-0013
context: Access
epic: FER
title: The Owner's browser session, and a fresh code that confirms exactly what was shown
status: done
type: security
wave: null   # after FER-0012; before CAD-0014, OVT-0013 and any page where the Owner approves something
branch: story/FER-0013-owner-browser-session
model_tier: top
paths:
  - crates/counterpoint/src/owner_session.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/src/lockdown.rs
  - crates/counterpoint/src/retention.rs
  - crates/counterpoint/src/version.rs
  - crates/counterpoint/Cargo.toml
  - crates/counterpoint/data/**
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - Cargo.lock
  - edge/packages/counterpoint/**
  - edge/packages/testkit/**
  - edge/packages/backup/test/**
  - edge/workers/fermata/**
  - edge/workers/cadence/test/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/tests/**
  - development/live/**
  - development/runbooks/deploy.md
  - development/runbooks/lockdown.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/retention.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [FER-0005, FER-0007, FER-0008, FER-0009, FER-0010, FER-0012]
decisions: [D-06, D-34, D-37, D-87, D-240, D-325, D-326, D-353, D-360, D-372, D-374, D-381, D-386, D-398, D-426, D-452, D-462, D-463]
blocked_by_oq: []
acceptance:
  - "Given the Owner enters a valid Owner code at the Grants page's Owner step, when it releases, then the browser also gets an Owner session, and the Grants session keeps its own short life"
  - "Given a live Owner session, when Cadence asks Fermata who it stands for, then Fermata answers the Owner's SubjectId, the live Motifs' Scopes and when the session ends, 12 hours after it began at the latest"
  - "Given a live Owner session, when Cadence opens a Confirmation of a listed kind with a digest and counts, then Fermata stores it once for that session and answers its reference"
  - "Given an open Confirmation, when the Owner opens its page, then it says in fixed words and counts what will happen, and asks for an Owner code"
  - "Given an open Confirmation, when a valid Owner code is posted for it from any page on this site, then it is confirmed and the browser goes to that kind's fixed return path"
  - "Given a confirmed Confirmation, when Cadence uses it, then Fermata answers its kind and digest exactly once"
  - "Given the Owner signs out, then the Owner session, its Confirmations and the Grants session in that browser all end"
  - "Given the Grants session has ended and the Owner session has not, when the Owner opens the Grants page, then it still offers to sign out"
  - "Given a verified Grants session with no live Owner session, such as after a code entered during Lockdown, when Lockdown is off, then the page offers the code step again and a fresh code starts one"
  - "Given production, where the switch is off, when the Owner uses the Grants page, then everything is as before this story: one cookie, no offer to open the Owner's pages, and /oauth/confirm is a 404"
  - "Given a Confirmation this session already confirmed, when its form is sent again before it is used, then the browser goes to the same return path and no code is checked"
  - "Given the privacy page, then it names the Owner session's cookie and records and how long they last"
  - "Given no Owner session was ever started, when the Owner opens a Confirmation's page, then it says 'You are not signed in here.' and links to the sign-in page"
security:
  - "Given the Owner session cookie sent to /mcp as a cookie or a bearer token, then it is refused: it is never a Grant"
  - "Given a forged, altered, expired or signed-out cookie, when it is resolved, then the answer is the same single refusal"
  - "Given an Owner session unused for an hour, when it is resolved, then it is refused, and no use ever moves its final end"
  - "Given the Owner session cookie, then it has no Max-Age or Expires, so it ends with the browser"
  - "Given a live Owner session and no code, when a Confirmation is used before it is confirmed, then it is refused"
  - "Given a code confirmed for one digest, when anything else is asked with it, then Fermata only ever answers the digest it was opened with"
  - "Given a used, expired or replaced Confirmation, when it is posted to or used again, then it is refused"
  - "Given a Confirmation opened in one Owner session, when another session posts to it or uses it, then it is refused exactly as one that does not exist"
  - "Given wrong codes on Confirmations, when they are entered, then they share the one hourly budget and lockout of every Owner code, and a lockout ends the Confirmation"
  - "Given Lockdown turns on, by the button or from the terminal, then every Owner session and Confirmation made before it never works again, also after the clear, and none starts while it is on"
  - "Given a new authenticator is confirmed, then every Owner session but the one in that browser ends, with its Confirmations, also while the switch is off"
  - "Given the switch is turned off while a session is live, then no Owner session resolves, no Confirmation is opened, confirmed or used, and the Grants page asks for no code to start one"
  - "Given a backup code typed for a Confirmation, when its safety log entry can't be written, then the code is not spent and nothing is confirmed"
  - "Given an Owner session, when Cadence asks for its Scopes, then none of Reach Page is among them"
  - "Given a sign-out that lands before the commit of an Owner code that would start an Owner session, then no session starts and the code is not spent; with Lockdown on or the switch off, the step works as it did before this story"
  - "Given a Confirmation confirmed for one kind, when it is used as another, then it is refused and can still be used as its own"
  - "Given a cross-site POST to the confirm route, then it is refused and no code is counted; a null Origin counts as cross-site"
  - "Given a Visitor's Grants session, then no Owner session can start from it"
  - "Given Fermata's storage can't answer, when a session is resolved or a Confirmation used, then it is refused"
  - "Given a D1 export, when someone reads it, then no session id or Confirmation reference in it can be used"
  - "Given a session or a Confirmation, then its id, reference, digest and code appear in no log line"
  - "Given a Worker other than Cadence, when its config binds Fermata's OwnerPages entrypoint, then the environments check refuses it"
tasks:
  - the rules in Counterpoint (session life, Lockdown mark, Confirmation states, the closed list of kinds)
  - storage, the session at the Owner step, sign-out, Lockdown and re-enrolment
  - the confirm page and the OwnerPages entrypoint for Cadence
---

## Intent
The Owner signs in once in the browser and can then read and prepare things on the site's own pages for a while. Anything that adds trust from those pages (publishing, approving) still takes a fresh code, and that code is good only for exactly what was on the screen. Publishing the blog from the connected app keeps its own question there (D-462).

## Interface
```
cookie   __Host-fermata-owner   Secure; HttpOnly; SameSite=Strict; Path=/
page     GET, POST /oauth/confirm?c=<reference>
RPC (Cadence only)
  OwnerPages.session(cookie)                      -> { ok: true, subjectId, scopes, endsAt }
  OwnerPages.openConfirmation(cookie, kind, digest, counts) -> { ok: true, reference }
  OwnerPages.useConfirmation(cookie, kind, reference) -> { ok: true, kind, digest }  (once; another kind is refused and not used up)
  every refusal, whatever the reason              -> { ok: false }

  cookie   the Owner session's cookie alone, "__Host-fermata-owner=<id>"; the browser's Cookie header with anything beside it is refused
  scopes   one string, space-separated
  endsAt   Unix seconds
  counts   numbers by name, as the kind takes them
```

## Notes
- Checked against `main` again on 2026-12-27, when it came off the planning shelf. The plan's "What changed since round 3" lists what moved.
- Split from the first half of OVT-0013 on 2026-12-23, because the Lesson approval page (OVT-0015) and the plug-in Motif approval page both need it before the Owner's view of public pages.
- Reading, marking, declining to look, pausing and removing need only the session. What needs a code is each page's own story to say; the rule of thumb is "a code for anything that adds trust or publishes".

## Out of scope
Cadence's use of it (CAD-0014). Pages that render for the Owner (OVT-0013, OVT-0015). Visitors signed in on the web (FU-798). Passkeys (FER-0011).
