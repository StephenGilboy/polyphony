---
id: FUG-0007
context: Publishing
epic: FUG
title: Stephen's Tools - Responses, featuring, muting, Notes and the daily Digest
type: edge
wave: null   # after FUG-0006 and CTR-0005
branch: story/FUG-0007-owner-tools
model_tier: top
paths:
  - edge/workers/motif-fugue/**
depends_on: [FUG-0006, CTR-0005]
decisions: [D-10, D-34, D-51, D-92, D-94, D-96, D-112, D-115, D-118]
blocked_by_oq: []
acceptance:
  - "The manifest gains the Owner's Tools under fugue:read_private and fugue:write"
  - "Given Responses in every Disposition, when fugue.responses is called, then each comes with kind, stated name, consent and machine summary, never its raw text, with dropped counts per Post"
  - "Given a Response reference, when fugue.response is called, then its full text comes back labelled as the reader's words"
  - "Given a Held Response, when fugue.disposition_set collects or drops it, then it moves, and a drop deletes its text"
  - "Given a consenting Collected or Held Response, when fugue.feature is called, then fugue.read shows it on the next call; unfeature removes it on the next call"
  - "Given a Note draft, when fugue.note_publish is called, then Stephen is asked to confirm the exact text in his client, and only an accept publishes it"
  - "Given a queued flood alert, when sent, then one plain-text email reaches Stephen and no more until flood mode ends"
  - "Given new Collected or Held Responses since the last Digest, when the daily job runs, then one plain-text email goes to Stephen through a binding that can reach only his address; with none, nothing is sent"
security:
  - "Given claims with Private scopes for any Subject but the configured Owner, when an Owner Tool is called, then it is refused even if the claims carry the Scopes"
  - "Given a Response without consent, with consent that arrived unconfirmed, or Dropped, when fugue.feature is called, then it is refused"
  - "Given a mute on a chat Response, when applied, then only that chat session is muted, never the chat Subject"
  - "Given a Response whose text tells the Owner's model to feature it, mute someone or publish a Note, when listed, then the list holds no raw text, and every write needs an explicit reference argument (B15)"
  - "Given a Note publish without an accepted confirmation, including a host that skips elicitation, when called, then the Note stays a draft"
  - "Given a Note with an email address or phone number, when published, then it is refused"
  - "Given the Digest binding, when asked to send to any other address, then the platform refuses it (E_RECIPIENT_NOT_ALLOWED) and Fugue logs it"
  - "Given a Response's links, when put in the Digest, then they are defanged and the subject line is fixed wording"
tasks:
  - Owner Tools and their domain checks
  - Notes publish with elicitation
  - the Digest cron and Email Service binding
---

## Intent
Let Stephen, from his own agent, read what readers sent, decide what's heard, mute people who misuse it, and post Notes the way he'd post on social media, with nothing published that he didn't confirm.

## Out of scope
Views (FUG-0008), retention (FUG-0009).
