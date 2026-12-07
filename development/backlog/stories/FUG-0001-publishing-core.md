---
id: FUG-0001
context: Publishing
epic: FUG
title: Publishing core - Blocks, Posts, Notes, Responses, the Disposition policy, featuring, Reactions, Votes, the Feed cursor and retention
type: domain
wave: null   # after CTR-0001 and ANT-0001
branch: story/FUG-0001-publishing-core
model_tier: top
paths:
  - crates/fugue-core/**
  - Cargo.lock
depends_on: [CTR-0001, ANT-0001]   # ANT-0001 first: both add a crate to Cargo.lock
decisions: [D-24, D-30, D-32, D-35, D-51, D-110, D-111, D-112, D-113, D-114, D-115, D-116, D-118, D-119, D-121]
blocked_by_oq: []
acceptance:
  - "Given a Post document with Text, Code, Quote, Prompt and Poll Blocks, when checked, then it becomes a typed Block tree with stable Prompt and Poll ids"
  - "Given Text with headings, lists, emphasis, inline code and https links, when parsed, then each becomes a node and each link is kept as text and URL, never markup"
  - "Given a Note over its length limit, or with any Block but one Text block, when checked, then it is refused with the rule it broke"
  - "Given a Poll with fewer than two or more than six choices, or duplicate choices, when checked, then it is refused"
  - "Given a Response naming a Post and a Prompt that Post has, with a kind, text, optional display name and featuring consent, when checked, then it is accepted; naming a Prompt the Post doesn't have, it is refused"
  - "Given the safety classifier's output and the sorter's output for a Response, when the Disposition rule runs, then a confident hate, harassment or threat category or confident spam gives Dropped, a clearly constructive and safe result gives Collected, and anything else gives Held"
  - "Given a muted sender, when the Disposition rule runs, then the result is Dropped without needing model output"
  - "Given a sender whose recent Dropped count passes the threshold in config, when the next Response is decided, then the sender is muted"
  - "Given a Response without featuring consent, with a consent that arrived unconfirmed, or a Dropped Response, when feature is checked, then it is refused; with a person-made consent (confirmed form or chat send card) and Collected or Held, it is allowed"
  - "Given a sender's counts in the last hour and day, per Post and in total, and the global count today, when a Response is checked against the configured limits, then the answer is allowed or one fixed refusal, keyed by Subject for verified senders and by chat session for the chat Subject"
  - "Given two Responses whose texts differ only in case, whitespace and Unicode form, from the same Subject or chat session within the window, when normalised, then they are duplicates"
  - "Given Responses across all senders over the flood threshold in an hour, when the next one is decided, then flood mode says Held with no model call and one alert, and it ends when the rate falls below the threshold"
  - "Given a Post index and Post version with their signatures already verified, when accepted, then the environment must match and every listed version's hash must match its content"
  - "Given Reactions and Votes from verified Subjects and from chat sessions, when counted, then two tallies come back, verified and web"
  - "Given a featured Response, when its public form is built, then it holds the stated name or 'a reader', kind and text with links removed, under the length cap, labelled as the reader's words"
  - "Given a Subject's earlier Reaction or Vote, when they set another, then it replaces the first and the counts change by exactly one move"
  - "Given a Feed cursor, when the next page is computed over items published since, then each item appears once across pages, newest first, and a new cursor is returned"
  - "Given a Response's Disposition, state and age, when the retention schedule runs, then it says purge exactly when the configured period for that state has passed"
  - "Every public answer builder adds the Content licence and the open-source line as fixed fields"
  - "Given a Post or Note whose Blocks skip a heading level, have a link whose text is empty, a bare URL or a word like 'here', or a Poll option without a label, when it is checked, then it is refused with the Block and the reason (D-121's content rules)"
security:
  - "Given raw HTML, a script tag or a javascript: link anywhere in a Post, Note or Response, when checked, then it is refused, not escaped and kept (B16)"
  - "Given an email address or phone number in a Post, Note or a Response about to be featured, when checked, then it is refused by the same net as Tonic and Arpeggio (D-51, FU-074's vectors)"
  - "Given sorter output that says Collected while the safety output flags hate, when decided, then the result is Dropped: the safety categories always win (B15)"
  - "Given model output that is malformed, outside the schema, empty or carries an unknown category, when decided, then the result is Held, never Collected or Dropped"
  - "Given a Response whose text claims to be safe, constructive or from Stephen, when decided, then the Disposition depends only on the models' structured output and the facts in the rule, never on the text"
  - "Given a forged, edited, expired or other-environment Feed cursor, when used, then it is refused and the first page is returned"
  - "Given the chat Subject, when muting is decided, then it is keyed by chat session and never mutes the chat Subject itself"
  - "Given a display name equal to or resembling the Owner's or the site's name (case, spacing, Unicode look-alikes), when checked, then it is refused"
  - "Given refused characters, oversized fields, deep nesting or invalid UTF-8 in any input, when checked, then it is refused before any other rule runs"
  - "Given the eval set's must-keep cases (civil but harsh criticism, corrections, blunt disagreement), when the Disposition rule runs over their labelled model outputs, then none is Dropped"
tasks:
  - property tests for parsing, counts, cursor and Disposition
  - the Block model and Markdown subset parser, with refusals
  - the Disposition rule, muting and featuring checks
  - limits, duplicate normalisation, flood mode, global cap, Post index acceptance
  - Reaction and Vote counting (two tallies), Feed cursor (signing key passed in), retention schedule
  - the eval set's synthetic cases and labels as fixtures
---

## Intent
Put every Publishing rule in one pure, tested place: what a Post, Note or Response may contain, what moderation's output means, who may be featured, how counts and the Feed work, and when data goes. The Worker only reads, calls these and writes.

## Notes
- Reuse Counterpoint's refused-character table and Arpeggio's email and phone net (FU-073, FU-074, FU-176) rather than writing a third.
- Thresholds and lengths are configuration passed in, not constants (D-06), except structural limits that are Counterpoint-style constants.

## Out of scope
The Worker, storage, models, email, views, pages.
