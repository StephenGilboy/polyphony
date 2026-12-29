---
id: FER-0021
context: Access
epic: FER
title: Pause, start again and remove a Motif from another repository
type: security
wave: null   # after FER-0020
branch: story/FER-0021-pause-and-remove-a-motif
model_tier: top
paths:
  - crates/counterpoint/src/lockdown.rs
  - crates/counterpoint/src/owner_session.rs
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - development/live/**
  - development/runbooks/lockdown.md
  - development/runbooks/incidents/outside-motif-turned-hostile.md
  - development/runbooks/restore.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/review/abuse-cases.md
depends_on: [FER-0020]
decisions: [D-34, D-37, D-414, D-419]
blocked_by_oq: []
acceptance:
  - "Given a running Motif, when the Owner presses Pause, then it is paused at once, without a code, and its row says 'Paused by you'"
  - "Given a paused Motif, when the Owner starts it again with a valid code, then it runs the version that was approved"
  - "Given a Motif, when the Owner removes it and confirms on the next page, then it is removed without a code and leaves the list of running Motifs"
  - "Given the page that asks before removing, then it says that every app loses access now, and names the addresses the Motif may already have sent things to"
  - "Given a removed Motif, when the Owner adds the same repository again, then it goes through the approval page like a new one"
  - "Given Fermata is restored from a copy, when the Owner opens Your Motifs, then every added Motif is paused, and the page says why"
  - "Given a Lockdown was cleared, when the Owner opens Your Motifs, then every added Motif is paused, and each can be started with a code"
  - "Given a paused Motif with no record of why, then its row says 'Paused' and nothing more"
security:
  - "Given a live Owner session and no code, when starting again is posted, then the Motif stays paused"
  - "Given GitHub can't be reached, when a Motif is paused or removed, then it still is"
  - "Given Lockdown is on, when the Owner pauses or removes, then it works; when they start again, then it is refused"
  - "Given a removed Motif's id, when another repository asks for it, then it is refused"
  - "Given a pause or a removal that races an approval, whichever is written first, then the Motif ends paused or removed"
  - "Given a removal that races a start, whichever is written first, then the Motif ends removed"
  - "Given a start confirmed for one adding of a Motif, when it was removed and added again since, then it is refused"
  - "Given a cross-site post, when it asks to pause or remove, then it is refused"
  - "Given a nightly copy older than a removal is restored, then the removed Motif doesn't run until a code starts it"
  - "Given the whole database went back to before a pause or a removal, when Lockdown is pressed and cleared, then that Motif doesn't run until a code starts it"
tasks:
  - "PR 1: pause, start again and remove"
  - "PR 2: paused after a restore or a Lockdown, and the runbooks for an author who turned hostile"
---

## Intent
If the Owner stops trusting a Motif, one press ends what it can do, with nothing to look up and nobody else to wait for. Trusting it again takes a code.

## Interface
```
POST /oauth/motifs/m/<id>/pause
POST /oauth/motifs/m/<id>/start      reference, code
GET, POST /oauth/motifs/m/<id>/remove
```

## Notes
- This comes before any story that gives a Motif something to do, so the way out exists before the way in is used.
- Runbook `incidents/outside-motif-turned-hostile.md`: pause, look at what it could reach and send, tell whoever that data belongs to, remove. Lockdown if more than one Motif is in doubt.

- `restore.md` already says to press Lockdown straight after going back in place. It gains the reason (added Motifs pause) and a step: open Your Motifs and remove again what was removed since. Going back also undoes the Audit log, so the Owner first notes down the list on Your Motifs.

## Out of scope
Deleting data and its undo (FU-918: there is no data until Motifs have storage). Going back a version (FER-0022).
