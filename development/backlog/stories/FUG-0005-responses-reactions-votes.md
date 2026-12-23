---
id: FUG-0005
context: Publishing
epic: FUG
title: Responses, Reactions and Votes under fugue:respond
status: done
type: edge
wave: null   # after FUG-0004
branch: story/FUG-0005-respond
model_tier: top
paths:
  - edge/workers/motif-fugue/**
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - GLOSSARY.md
  - requirements/decisions/**
  - development/threat-model.md
  - development/backlog/followups/**
  - development/backlog/stories/FUG-0006-moderation.md
  - development/backlog/stories/FUG-0009-retention-and-forget.md
  - development/backlog/stories/FUG-0011-fugue-on-staging.md
depends_on: [FUG-0004]   # FUG-0004 shares motif-fugue paths
decisions: [D-04, D-06, D-11, D-38, D-82, D-91, D-92, D-97, D-113, D-114, D-118, D-119, D-377]
blocked_by_oq: []
acceptance:
  - "The manifest gains fugue.respond, fugue.react, fugue.vote, fugue.my_responses and fugue.withdraw, each requiring fugue:respond, with closed input schemas"
  - "Until FU-090 lands, when any client calls fugue.respond, the Response is stored unconfirmed and no InputRequiredResult is returned"
  - "Given a stored Response, when fugue.respond returns, then the answer is the fixed acknowledgement, and a moderation job with the reference only goes on the Queue, and the sender learns the reference only from fugue.my_responses"
  - "Given a Subject's Reaction or Vote, when they send another, then it replaces the first and the counts come back"
  - "Given a sender, when fugue.my_responses is called, then only that Subject's Responses come back, each with Post, sent time and received or seen"
  - "Given claims with the reserved chat Subject, when any fugue:respond Tool is called, then the fixed refusal comes back and nothing is stored, read or queued"
  - "Given a sender with no Responses, when fugue.my_responses is called, then it answers an empty list and no error"
  - "Given a sender's Response older than the listing window, when fugue.my_responses is called, then it is not listed, whatever its Disposition"
  - "Given a Post revision without a Poll that has Votes, when fugue.read is called, then it answers ok and ignores those Votes"
  - "Given a sender and one of their own Responses, when fugue.withdraw is called, then it is unfeatured if featured and deleted, and the answer is the same whether it existed or not"
  - "Given a Response stored without elicitation, when stored, then its featuring consent is recorded as unconfirmed"
security:
  - "Given claims without fugue:respond, when any write Tool is called, then it is refused"
  - "Given a caller that names another Subject anywhere in the arguments, when any write runs, then the closed schema refuses it and only the claims' Subject is used"
  - "Given a sender over a per-Post, hourly or daily limit, or the global cap reached, when they write, then a fixed refusal comes back before any Response, Reaction, Vote or Queue message, a refused call's reservation is removed, and it doesn't say which limit"
  - "Given a muted sender, when they respond, then the answer is identical to anyone else's in shape and timing class (B15)"
  - "Given many Votes from one Subject in a burst, when counted, then the Poll moves by at most one vote for that Subject"
  - "Given the same normalised text twice from one Subject or chat session within the window, when sent, then one Response exists and no second moderation job is queued"
  - "Given two calls racing against a limit of one, when both run, then at most one Response is stored"
  - "Given a Response withdrawn, when the sender sends again, then the withdrawn one still counts toward every limit"
  - "Given two identical Responses sent at once, when both run, then one Response exists and one moderation job is queued"
  - "Given Dropped, Held and Collected Responses of the same age within the listing window, when fugue.my_responses is called, then each is listed as received"
  - "Given the shared chat Subject, when fugue.my_responses or fugue.withdraw is called, then it is refused"
  - "Given another Subject's Response reference, when fugue.withdraw is called, then nothing changes and the answer matches an unknown reference"
  - "Given D1 or the Queue unavailable, when fugue.respond is called, then an internal error comes back and nothing is half-stored"
  - "Given a display name or Response text, when any log line or error is written, then it holds no part of it (redaction test, D-118)"
tasks:
  - rate limits, duplicates, Queue send
---

## Intent
Let a reader's agent answer a Post, react and vote, with the person confirming what is sent, while every write is the caller's own and nothing tells them how it was judged.

## Out of scope
Moderation (FUG-0006), Stephen's Tools (FUG-0007), Overture's send card (FU-171). The confirmation round trip (FU-771, after FU-090) and chat sends (FU-772, after FUG-0012); see the plan's drifts 1 and 2.
