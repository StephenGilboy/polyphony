---
id: FUG-0005
context: Publishing
epic: FUG
title: Responses, Reactions and Votes under fugue:respond
type: edge
wave: null   # after FUG-0004
branch: story/FUG-0005-respond
model_tier: top
paths:
  - edge/workers/motif-fugue/**
depends_on: [FUG-0004]   # FUG-0004 shares motif-fugue paths
decisions: [D-04, D-06, D-11, D-38, D-82, D-91, D-92, D-97, D-113, D-114, D-118, D-119]
blocked_by_oq: []
acceptance:
  - "The manifest gains fugue.respond, fugue.react, fugue.vote, fugue.my_responses and fugue.withdraw, each requiring fugue:respond, with closed input schemas"
  - "Given a valid Response and a client that declares elicitation, when fugue.respond is called, then it returns a form-mode elicitation with the Response, display name and featuring consent pre-filled and a signed requestState"
  - "Given the retried call with an accept, when received, then the accepted content is checked again by fugue-core and stored as confirmed; on decline or cancel nothing is stored"
  - "Given a client without elicitation, when fugue.respond is called, then the Response is stored as unconfirmed"
  - "Given a stored Response, when fugue.respond returns, then the answer is the fixed acknowledgement, and a moderation job with the reference only goes on the Queue"
  - "Given a Subject's Reaction or Vote, when they send another, then it replaces the first and the counts come back"
  - "Given a sender, when fugue.my_responses is called, then only that Subject's Responses come back, each with Post, sent time and received or seen"
  - "Given a chat send (reserved chat Subject with a hashed chat session id), when stored, then it is marked unverified and limits and duplicates are keyed by the session"
  - "Given a sender and one of their own Responses, when fugue.withdraw is called, then it is unfeatured if featured and deleted, and the answer is the same whether it existed or not"
  - "Given a chat send, Reaction or Vote, when stored, then it is keyed by the hashed chat session and counted in the web tally"
  - "Given a Response stored without elicitation, when stored, then its featuring consent is recorded as unconfirmed"
security:
  - "Given claims without fugue:respond, when any write Tool is called, then it is refused"
  - "Given a caller that names another Subject anywhere in the arguments, when any write runs, then the closed schema refuses it and only the claims' Subject is used"
  - "Given a sender over a per-Post, hourly or daily limit, or the global cap reached, when they write, then a fixed refusal comes back before any write or Queue message and it doesn't say which limit"
  - "Given a muted sender, when they respond, then the answer is identical to anyone else's in shape and timing class (B15)"
  - "Given many Votes from one Subject in a burst, when counted, then the Poll moves by at most one vote for that Subject"
  - "Given the same normalised text twice from one Subject or chat session within the window, when sent, then one Response exists and no second moderation job is queued"
  - "Given an elicitation response with a missing, tampered, expired, used or other-Subject requestState, when received, then nothing is stored"
  - "Given the shared chat Subject, when fugue.my_responses or fugue.withdraw is called, then it is refused"
  - "Given another Subject's Response reference, when fugue.withdraw is called, then nothing changes and the answer matches an unknown reference"
  - "Given D1 or the Queue unavailable, when fugue.respond is called, then an internal error comes back and nothing is half-stored"
  - "Given a display name or Response text, when any log line or error is written, then it holds no part of it (redaction test, D-118)"
tasks:
  - elicitation round trip (reuse Antiphon's once ANT-0003 has it; FU-090 for Cadence)
  - rate limits, duplicates, Queue send
---

## Intent
Let a reader's agent answer a Post, react and vote, with the person confirming what is sent, while every write is the caller's own and nothing tells them how it was judged.

## Out of scope
Moderation (FUG-0006), Stephen's Tools (FUG-0007), Overture's send card (FU-171).
