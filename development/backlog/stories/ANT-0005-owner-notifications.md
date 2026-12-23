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
blocked_by_oq: []
acceptance:
  - "Given a Notification job for an Urgent or High Message, when consumed, then antiphon-core's plan is followed and one plain-text email goes to the Owner through the Email Service send binding, and the Notification is recorded"
  - "Given Normal Messages, when the daily Cron Trigger runs, then one Digest is sent listing them, and each Message is recorded as notified; Low Messages are never emailed"
  - "Given flood mode, when it starts, then one flood alert is sent; while it lasts, no immediate email is sent; when it ends, the next Digest covers the gap"
  - "The send binding is restricted to the Owner's address with destination_address. The committed wrangler.jsonc holds a placeholder; the deploy job writes the address into the generated deploy config from a GitHub Environment secret (D-06, D-47), and the D-15 check that wrangler.jsonc holds no secret value stays green. The sender is an address on the onboarded domain"
  - "An email holds reference, Category, Tags, Priority and why, the stated name and organisation labelled as stated, verified or not, the machine summary labelled, the Answers as labelled lines with any Fit hint Tags, and the start of the Message, all rendered by antiphon-core"
  - "Given the Email Service fails, when sending, then the job retries within its limit and the Notification is recorded only after a send succeeds"
security:
  - "Given the binding's configuration, when the Worker tries to send to any other address (a test that tries), then Email Service refuses it with E_RECIPIENT_NOT_ALLOWED"
  - "Given Message text holding a link, an email address, HTML or a forged 'From:' line, when emailed, then the body shows it as defanged plain text and the headers come only from code"
  - "Given the same Notification job twice, when consumed, then one email is sent"
  - "Given more Messages than the configured flood threshold within its window, each from a different Subject, when processed, then the Owner receives one flood alert and no per-Message email"
  - "Given a Subject line, when built, then it contains no Message text"
tasks:
  - Notification consumer, the daily Digest Cron Trigger, flood state in the counter Durable Object
  - Email Service binding; the deploy step that fills destination_address from the Environment secret (the plan confirms it against current Wrangler)
  - a fake Email Service for tests (D-27)
---

## Intent
Tell Stephen about what matters, at the pace it matters, in an email he can trust to be plain, while making it impossible for Antiphon to mail anyone else and hard for anyone to bury him in mail.

## Notes
Email, as Stephen chose (D-94); another channel would plug in behind the same plan.

Emails and Digests use the Priority in effect, so the Owner's Correction wins over Triage's (the rest of FU-755).

## Out of scope
Replying to senders (D-95).
