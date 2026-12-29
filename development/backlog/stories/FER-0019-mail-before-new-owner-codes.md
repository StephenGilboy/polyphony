---
id: FER-0019
context: Access
epic: FER
title: A mailed code before a new authenticator or new backup codes
status: done
type: security
wave: null   # after FER-0013; before OVT-0015's route goes live
branch: story/FER-0019-mail-before-new-owner-codes
model_tier: top
paths:
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/src/retention.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/data/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/packages/backup/test/**
  - edge/workers/fermata/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/retention.md
  - development/runbooks/bootstrap.md
  - development/runbooks/production-launch.md
  - development/runbooks/lockdown.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/live/fermata/**
  - development/scripts/tests/live/**
  - development/scripts/tests/deploy/**
  - GLOSSARY.md
  - development/scripts/deploy/checks/**
  - development/runbooks/deploy.md
  - development/threat-proofs.toml
depends_on: [FER-0012, FER-0013]
decisions: [D-34, D-36, D-325, D-326, D-353, D-355, D-360, D-374, D-398, D-426, D-441]
blocked_by_oq: []
acceptance:
  - "Given a valid Owner code to set up a new authenticator or make new backup codes, when it is entered, then a short code is mailed to the Owner's address, the page asks for it, and nothing new is made or shown yet"
  - "Given that mailed code, when the Owner types it within ten minutes in the session that asked, then the setup goes on as it does today, whatever device the mail was read on"
  - "Given the mail can't be sent, then the page says so, nothing changes, and the old authenticator and backup codes still work"
  - "Given the mail, then it says what was asked for and, above the code, what to do if the Owner didn't ask; that whoever has the code can make their own lasting way in; and, where they do, that the old backup codes stop working"
  - "Given the mail failed or didn't arrive, when the Owner presses Send it again, then a new code is mailed with no new Owner code, at most three in all, only the newest works, and neither the ten minutes nor the tries start over"
  - "Given Lockdown is already on, then the mail says so instead of telling the Owner to press it"
security:
  - "Given one captured Owner code and a live Grants session, but not the inbox, then no authenticator or backup code can be made with them"
  - "Given a mailed code typed in another session, used before, or older than ten minutes, then nothing is made and the answer is the same for each"
  - "Given the mail, then it holds no link, and no address on the site holds the code or anything that finishes a request"
  - "Given Fermata's storage or mail can't answer, then nothing is made"
  - "Given a D1 export or the logs, then no code in them can be used"
  - "Given five wrong inbox codes for one request, also at the same moment, then the request is over and the right code no longer works"
  - "Given an open request, or an authenticator setup not yet confirmed, when Lockdown is turned on, from the page or the terminal, then it never works again, also after Lockdown is off; one started during Lockdown does"
  - "Given a request that was waiting when the bootstrap secret changed, or when another request made a new authenticator or new backup codes, then its code makes nothing"
  - "Given a taken-over Overture with a captured Owner code, the live session, a service worker and error reports on, when the Owner opens the mail and the connections page but doesn't type the code, then nothing is made"
  - "Given anything that can be used again to pass an Owner step (an authenticator, backup codes, a passkey), then it can be made only with an inbox code, whatever opened the step; an Owner session or a Grant is not one, and can't make one without it"
  - "Given any use of an Owner code, then Counterpoint's list says whether it needs the inbox, and one that does can't be carried out without it"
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
- **What it doesn't close:** a taken-over Overture may still be able to interfere with a setup the Owner really started, or learn a mailed code that the Owner types, since both share one origin. The attacker then has a way in that lasts: a bootstrap reset ends a stolen authenticator, but stolen backup codes end only when the Owner makes a new set after it. D-441 (PROPOSED) has the Owner accept this; FU-939 would close it later.
- Clearing Lockdown stays as it is: it makes nothing that lasts, and it must work in a hurry.

## Out of scope
Adding passkeys themselves (FER-0015, planned in #518); the mailed code's rule covers them. The confirm page and the Owner session (FER-0013).
