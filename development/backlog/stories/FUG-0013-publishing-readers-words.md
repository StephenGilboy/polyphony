---
id: FUG-0013
context: Publishing
epic: FUG
title: Publishing core for readers' words - Responses, the Disposition policy, featuring, limits, Reactions, Votes, the Feed cursor and retention
type: domain
wave: null   # after FUG-0001
branch: story/FUG-0013-publishing-readers-words
model_tier: top
paths:
  - crates/fugue-core/**
  - Cargo.lock
depends_on: [FUG-0001]   # same crate; adds hmac to Cargo.lock
decisions: [D-24, D-30, D-32, D-35, D-51, D-82, D-103, D-104, D-110, D-113, D-114, D-115, D-116, D-118, D-119]
blocked_by_oq: []
acceptance:
  - "Given a Response naming a Post and a Prompt that Post has, with a kind, text, optional display name and featuring consent, when checked, then it is accepted; naming a Prompt the Post doesn't have, or another Post, it is refused"
  - "Given the safety classifier's output and the sorter's output for a Response, when the Disposition rule runs, then an unsafe verdict naming a category in the configured drop set (which always includes the hate, harassment and threat categories; check_config refuses a drop set without them, D-114 is DECIDED), or spam at or over the configured level, gives Dropped, a safe result at or over the configured on-topic and constructive levels gives Collected, and anything else gives Held"
  - "Given a muted sender, when the Disposition rule runs, then the result is Dropped without needing model output"
  - "Given a sender whose Dropped count in the window is more than the threshold in config, when the next Response is decided, then the sender is muted; at exactly the threshold, they are not"
  - "Given the daily moderation cap reached, when the next Response is decided, then it is Held with no model call"
  - "Given a Response without featuring consent, with a consent that arrived unconfirmed, or a Dropped Response, when feature is checked, then it is refused; with a person-made consent (confirmed form or chat send card) and Collected or Held, it is allowed"
  - "Given a sender's counts in the last hour and day, per Post and in total, when a Response is checked against the configured limits, then the answer is allowed or one fixed refusal, keyed by Subject for verified senders and by chat session and by hashed IP for chat senders"
  - "Given a sender's Reactions and Votes in the last hour, when another is checked against the configured per-hour limit, then the answer is allowed or the same fixed refusal, keyed as for Responses"
  - "Given the global count of stored Responses today at the configured cap, when a Response is checked, then the answer is the fixed 'the inbox is full today'"
  - "Given two Responses whose texts differ only in case, whitespace, composed or decomposed Latin letters or full-width forms, from the same Subject or chat session within the window, when keyed, then they are duplicates, whichever Post they name"
  - "Given Responses across all senders over the flood threshold in an hour, when the next one is decided, then flood mode says Held with no model call and one alert, and it ends when the rate falls below the threshold"
  - "Given Reactions and Votes from verified Subjects and from chat sessions, when counted, then two tallies come back, verified and web"
  - "Given a Subject's earlier Reaction or Vote, when they set another, then it replaces the first and the counts change by exactly one move"
  - "Given a featured Response, when its public form is built, then it holds the stated name or 'a reader', kind and text with links and link-like tokens removed, under the length cap, labelled as the reader's words"
  - "Given a Feed cursor, when the next page is computed over the feed log's entries since, then each entry appears once across pages, newest first within a page, older entries under the cursor drain before newer ones, and a new cursor is returned"
  - "Given a Response's Disposition, state and age, when the retention schedule runs, then it says purge exactly when the configured period for that state has passed; Dropped text is always purged and a featured Response is kept"
  - "Every public answer builder in this story (counts and featured Responses on a Post, the latest page, featured, the acknowledgement) carries FUG-0001's public frame"
security:
  - "Given raw HTML, an HTML character reference, a script tag or a javascript: link in a Response's text or display name, when checked, then it is refused, not escaped and kept, with a reason the reader can act on (B16)"
  - "Given an email address or phone number in the text or display name of a Response about to be featured, when featuring is checked, then it is refused by FUG-0001's net (D-51, FU-074's vectors)"
  - "Given sorter output that says Collected while the safety output names a drop-set category (which always includes the hate, harassment and threat categories), when decided, then the result is Dropped: the safety categories always win (B15)"
  - "Given a config whose drop set leaves out the hate, harassment or threat categories, when checked, then it is refused (D-114)"
  - "Given model output that is malformed, outside the schema, empty, carries an unknown category, or says safe with categories, when decided, then the result is Held, never Collected or Dropped, even when the other model's output names a drop-set category"
  - "Given a Response whose text claims to be safe, constructive or from the Owner, when decided, then the Disposition depends only on the models' structured output and the facts in the rule, never on the text"
  - "Given a forged, edited, expired, future-dated, other-environment or removed-key Feed cursor, when used, then it is refused and the first page is returned"
  - "Given the chat Subject, when muting is decided, then it is keyed by chat session and never mutes the chat Subject itself"
  - "Given the chat Subject without a chat session, or a chat session with another Subject, when a sender is built, then it is refused"
  - "Given a Subject and a chat session with the same characters, when any limit, mute, duplicate, Reaction or Vote key is made, then the keys differ"
  - "Given a display name equal to, containing or resembling a protected name from config or 'a reader' (case, spacing, punctuation, Unicode look-alikes, 0 for o, 1 for l, rn for m), when checked, then it is refused"
  - "Given a Dropped, muted or flood-Held Response, when the acknowledgement is built, then it equals a Collected one's"
  - "Given refused characters, oversized fields, deep nesting or invalid UTF-8 in a Response, model output or cursor, when checked, then it is refused before any other rule runs"
  - "Given the eval set's must-keep cases (civil but harsh criticism, corrections, blunt disagreement), when the Disposition rule runs over their labelled model outputs, then none is Dropped"
tasks:
  - check RustSec for hmac 0.13.0, ctutils and cmov before locking; record it in the PR notes
  - Sender, built from the call, and one sender key with a kind tag
  - the Response check, the display-name skeleton and the keyed duplicate key
  - the Disposition rule, muting, the moderation cap and flood mode
  - limits, including per-IP for chat senders, and the global cap
  - featuring, the featured form and the remaining public builders
  - Reaction and Vote counting (two tallies) and the Feed cursor (its own key type)
  - the retention schedule
  - property tests for Disposition, tallies, the cursor and limits; the eval set's synthetic cases and labels as fixtures
---

## Intent
Put every rule about readers' words in `fugue-core`, next to the Owner's (FUG-0001): what a Response may contain, what moderation's output means for it, who may be featured and in what form, how limits, duplicates, flood mode, Reactions, Votes and the Feed cursor work, and when the data goes. A stranger's words can change at most their own Response's Disposition between Held and Collected, and reach another reader only through the featuring rule. The Worker only reads, calls these and writes.

## Notes
- Split from FUG-0001 at its plan review (round 1, item 1). Start from FUG-0001's round 1 plan (git history of `development/backlog/plans/FUG-0001.md`) and the review items its round 2 plan hands over (5 to 9, the second half of 10, and the non-blocking notes).
- Use FUG-0001's fold, net, text types, config and public frame. Don't write another copy.
- Thresholds, caps, windows and the drop set are configuration (D-06), never constants.

## Out of scope
The Worker, storage, models, email, views and pages; the Owner's words (FUG-0001).
