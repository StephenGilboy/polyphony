---
id: ANT-0007
context: Contact
epic: ANT
title: Retention, the daily purge and Antiphon's side of Forget me
type: edge
wave: null   # after ANT-0006
branch: story/ANT-0007-retention-and-forget
model_tier: top
paths:
  - edge/workers/motif-antiphon/**
  - crates/antiphon-core/**
  - crates/antiphon-wasm/**
  - edge/packages/antiphon/**
  - crates/counterpoint/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/test/domain/privacy.test.ts
  - development/runbooks/retention.md
  - development/runbooks/restore.md
  - GLOSSARY.md
  - development/threat-model.md
  - development/threat-proofs.toml
depends_on: [ANT-0003, ANT-0006]
decisions: [D-04, D-39, D-99, D-444, D-447, D-448]
blocked_by_oq: []
acceptance:
  - "Given Messages past antiphon-core's retention schedule, when the daily Cron Trigger runs, then they and their Triage results and Notification records are deleted, with a Triage record or without, and also when the stored text can't be read; the Priority in effect decides what is spam, and its 30 days run from when it became Spam, never past the date it would have gone anyway (D-448); each step logs one line with a count"
  - "Given a forget(subject) request signed by Fermata's key (FU-093, D-99), when it reaches Antiphon over its binding, then every Message, Known or Blocked row, change record, Mark change, Blocked send and send count for that Subject is deleted, and the answer says how many, for the log and never shown to the Visitor"
  - "Overture's privacy facts say what Antiphon keeps, for how long (checked against antiphon-core's periods), that emails already sent to the Owner are outside Polyphony, and that Forget me doesn't reach Antiphon until it does (FU-768)"
  - "Given send counts whose day has ended, when the purge runs, then they are deleted (FU-768)"
  - "Given nothing is due, or nothing is stored, when the purge runs, then every step logs 0; given a Subject with nothing stored, then forget answers 0"
  - "Given a Message past its date that is still stored, when any Tool reads, then it is not shown, and no write can bring it back"
security:
  - "Given a forget request that is unsigned, signed by another key (Cadence's claim key included), expired or replayed, when received, then it is refused and nothing is deleted; Scope claims are refused as a request, and a request as claims"
  - "Given a request made for another Motif, or for the chat Subject, or no keys configured, then it is refused and nothing is deleted"
  - "Given a Message judged spam and one that wasn't, sent the same day, when their sender lists their Messages on any later day, then both are listed or neither is (D-447)"
  - "Given Messages of any age corrected to Spam, when the purge runs that night, then none is deleted that wasn't due before"
  - "Given an erased Subject, when the D1 tables are searched, then no row holds their SubjectId or anything they wrote"
  - "Given the purge fails partway, when it runs again, then it finishes the work and deletes nothing that wasn't due"
tasks:
  - purge Cron Trigger
  - Counterpoint's Forget request
  - AntiphonForget, the forget entrypoint and its signature check
---

## Intent
Keep what strangers wrote only as long as it's useful, and let any of them erase it in the same step that erases the rest of their data.

## Out of scope
The Forget me page itself (FER-0010) and Fermata's side of the fan-out (FU-093).
