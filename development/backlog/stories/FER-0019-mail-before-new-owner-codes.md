---
id: FER-0019
context: Access
epic: FER
title: A mailed code before a new authenticator or new backup codes
type: security
wave: null   # after FER-0013; before OVT-0015's route goes live
branch: story/FER-0019-mail-before-new-owner-codes
model_tier: top
paths:
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/runbooks/owner-sign-in.md
  - GLOSSARY.md
depends_on: [FER-0012, FER-0013]
decisions: [D-34, D-36, D-325, D-326, D-374]
blocked_by_oq: []
acceptance:
  - "Given a valid Owner code to set up a new authenticator or make new backup codes, when it is entered, then a short code is mailed to the Owner's address, the page asks for it, and nothing new is made or shown yet"
  - "Given that mailed code, when the Owner types it within ten minutes in the session that asked, then the setup goes on as it does today, whatever device the mail was read on"
  - "Given the mail can't be sent, then the page says so, nothing changes, and the old authenticator and backup codes still work"
  - "Given the mail, then it says what was asked for and, above the code, what to do if the Owner didn't ask"
security:
  - "Given one captured Owner code and a live Grants session, but not the inbox, then no authenticator or backup code can be made with them"
  - "Given a mailed code typed in another session, used before, or older than ten minutes, then nothing is made and the answer is the same for each"
  - "Given the mail, then it holds no link, and no address on the site holds the code or anything that finishes a request"
  - "Given Fermata's storage or mail can't answer, then nothing is made"
  - "Given a D1 export or the logs, then no code in them can be used"
tasks:
  - plan
  - the held request, its mail and its field
  - the threat model row and the runbook
---

## Intent
An Owner code is worth one action. Today one code can also make a new authenticator or a new set of backup codes, which work long after it. Once codes are typed on Overture's pages (OVT-0015), that is worth closing first: it takes the Owner's inbox as well.

## Notes
- Found in FER-0013's second plan review, finding 4.
- A second Owner code instead of a mail was considered. Whoever can capture one code on a page can ask for a second there, so it closes little. The mail goes to a place no page on this site can read.
- A mailed link was planned first. Two plan reviews found that a taken-over Overture can learn its address when it is opened, so the mail holds a code to type instead.
- Signing in already needs the inbox, so an Owner without it is no worse off. The bootstrap reset stays the way back (D-374).
- **What it doesn't close:** a taken-over Overture may still be able to interfere with a setup the Owner really started, or learn a mailed code that the Owner types, since both share one origin. The plan says how far.
- Clearing Lockdown stays as it is: it makes nothing that lasts, and it must work in a hurry.

## Out of scope
Adding passkeys themselves (FER-0015, planned in #518); the mailed code's rule covers them. The confirm page and the Owner session (FER-0013).
