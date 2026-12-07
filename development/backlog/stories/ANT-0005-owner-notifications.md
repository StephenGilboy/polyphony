---
id: ANT-0005
context: Contact
epic: ANT
title: Notifications - the Owner's email, Digests and flood mode
type: edge
wave: null   # after ANT-0004
branch: story/ANT-0005-owner-notifications
model_tier: top
paths:
  - edge/workers/motif-antiphon/**
  - infra/**
depends_on: [ANT-0004]
decisions: [D-06, D-33, D-46, D-47, D-93, D-94, D-95, D-97]
blocked_by_oq: [OQ-16]
acceptance:
  - "Given a Notification job for an Urgent or High Message, when consumed, then antiphon-core's plan is followed and one plain-text email goes to the Owner through the Email Service send binding, and the Notification is recorded"
  - "Given Normal and Low Messages, when the daily and weekly Cron Triggers run, then one Digest each is sent listing them, and each Message is recorded as notified"
  - "Given flood mode, when it starts, then one flood alert is sent; while it lasts, no immediate email is sent; when it ends, the next Digest covers the gap"
  - "The send binding is restricted to the Owner's address with destination_address, and that address reaches the deploy from a secret, never from the repo (D-06); the sender is an address on the onboarded domain"
  - "An email holds reference, Category, Tags, Priority and why, the stated name and organisation labelled as stated, verified or not, the machine summary labelled, and the start of the Message, all rendered by antiphon-core"
  - "Given the Email Service fails, when sending, then the job retries within its limit and the Notification is recorded only after a send succeeds"
security:
  - "Given the binding's configuration, when the Worker tries to send to any other address (a test that tries), then Email Service refuses it with E_RECIPIENT_NOT_ALLOWED"
  - "Given Message text holding a link, an email address, HTML or a forged 'From:' line, when emailed, then the body shows it as defanged plain text and the headers come only from code"
  - "Given the same Notification job twice, when consumed, then one email is sent"
  - "Given 1,000 Messages in an hour from 1,000 Subjects, when processed, then the Owner receives one flood alert and no per-Message email"
  - "Given a Subject line, when built, then it contains no Message text"
tasks:
  - Notification consumer, Digest Cron Triggers, flood state in the counter Durable Object
  - Email Service binding and its OpenTofu or wrangler config with the address from a secret (the plan settles where)
  - a fake Email Service for tests (D-27)
---

## Intent
Tell Stephen about what matters, at the pace it matters, in an email he can trust to be plain, while making it impossible for Antiphon to mail anyone else and hard for anyone to bury him in mail.

## Notes
OQ-16 has a default (email); another channel would plug in behind the same plan.

## Out of scope
Replying to senders (D-95).
