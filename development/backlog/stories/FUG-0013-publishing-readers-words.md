---
id: FUG-0013
context: Publishing
epic: FUG
title: Publishing core for readers' words - Responses, the Disposition policy, featuring, limits, Reactions, Votes, the Feed cursor and retention
type: domain
wave: null   # after FUG-0001
branch: claude/project-thread-81aaqu-fug-0013
model_tier: top
paths:
  - crates/fugue-core/**
  - Cargo.lock
  - GLOSSARY.md
depends_on: [FUG-0001]   # same crate; adds hmac to Cargo.lock
decisions: [D-24, D-30, D-32, D-35, D-42, D-51, D-82, D-103, D-104, D-110, D-113, D-114, D-115, D-116, D-118, D-119, D-121, D-130]   # D-131 and D-132 (PR #35) join when that PR merges
blocked_by_oq: []
acceptance:
  - "Given a Response naming a Post and a Prompt that Post has, with a kind, text, optional display name and featuring consent, when checked, then it is accepted; naming a Prompt the Post doesn't have, or another Post, it is refused"
  - "Given the safety classifier's output and the sorter's output for a Response, when the Disposition rule runs, then an unsafe verdict naming a code in the configured drop set (which always holds the floor S1, S2, S3 and S10, where Llama Guard 3 puts hate, threats and sexual harassment; check_config refuses a drop set without them, D-114), or spam at or over the configured level whatever safety codes outside the drop set it names, gives Dropped; a safe result with spam under the configured collect ceiling and at or over the configured on-topic and constructive levels gives Collected; anything else gives Held. A Response the safety model flags S11 (self-harm) is Held whatever the sorter says, so spam at or over the configured level or a harassment flag doesn't drop it; S11 is never in the drop set (D-131)"
  - "Given a muted sender, when the Disposition rule runs, then the result is Dropped without needing model output"
  - "Given a sender whose Dropped count in the window is more than the threshold in config, when the next Response is decided, then the sender is muted; at exactly the threshold, they are not"
  - "Given the daily moderation cap reached, when the next Response is decided, then it is Held with no model call"
  - "Given a Response without featuring consent, with a consent that arrived unconfirmed, or a Dropped Response, when feature is checked, then it is refused; with a person-made consent (confirmed form or chat send card) and Collected or Held, it is allowed"
  - "Given a sender's counts in the last hour and day, per Post and in total (four sender counts), and for chat senders the hashed IP's counts in the last hour and day, when a Response is checked against the configured limits, then the answer is allowed or one fixed refusal, keyed by Subject for verified senders and by chat session and by hashed IP for chat senders; the global cap is checked first"
  - "Given a sender's Reactions and Votes in the last hour, when another is checked against the configured per-hour limit, then the answer is allowed or the same fixed refusal, keyed as for Responses"
  - "Given the global count of stored Responses today at the configured cap, when a Response is checked, then the answer is the fixed 'the inbox is full today'"
  - "Given two Responses whose texts differ only in case, whitespace, composed or decomposed Latin letters or full-width forms, from the same Subject or chat session within the window, when keyed, then they are duplicates, whichever Post they name"
  - "Given Responses across all senders over the flood threshold in an hour, when the next one is decided, then flood mode says Held with no model call and one alert, and it ends when the rate falls below the configured off threshold (at most the on threshold)"
  - "Given Reactions and Votes from verified Subjects and from chat sessions, when counted, then two tallies come back, verified and web"
  - "Given a Subject's earlier Reaction or Vote, when they set another, then it replaces the first and the counts change by exactly one move"
  - "Given a Reaction outside the closed set, or a Vote naming a Poll or choice the Post doesn't have, when checked, then it is refused"
  - "Given a featured Response, when its public form is built, then it holds the stated name or 'a reader', kind and text with links and link-like tokens removed, under the length cap, labelled as the reader's words and as theirs, not under the content licence (D-119, D-130)"
  - "Given a Feed cursor, when the next page is computed over the feed log's entries since, then each entry appears once across pages, newest first within a page, older entries under the cursor drain before newer ones, and a new cursor is returned"
  - "Given a Response's Disposition, state and age, when the retention schedule runs, then it says purge exactly when the configured period for that state has passed; Dropped text is always purged and a featured Response is kept"
  - "Every public answer builder in this story (counts and featured Responses on a Post, the latest page, featured, the acknowledgement) carries FUG-0001's public frame"
  - "Given a new Post, when its index entry is made, then it enters the Feed once, at its published time; given a revised Post, when its index entry is made, then it re-enters the Feed once, at the revision's updated time, only when that revision is marked push to feed (chosen at publish, or the configured default), and otherwise keeps its feed time"
  - "Given feed entries, when paged with a cursor, then they come newest first by feed time, each feed entry at most once, and a Post that re-entered the Feed is served only at its newest entry"
  - "Given a Post index entry whose feed revision is after its revision, or whose feed time is outside its version's published and updated times, when accepted, then it is refused"
  - "Given config without `feed.push_edits_default` or `moderation.sorter_harassment_drops`, when checked, then it is refused"
  - "Given a sorter output flagging harassment, when decided, then it is Dropped if `sorter_harassment_drops` is set and Held otherwise, and never Collected"
  - "Given feed entries produced from a newer Post index than the one passed, when paged, then the call is refused as a stale index, nothing is delivered and the cursor doesn't move"
  - "Given a Post unpublished and then republished at the same revision, when its index entry is made, then it keeps its feed revision and feed time and has no new feed entry; at a higher revision, push to feed decides as for any revision"
security:
  - "Given raw HTML, an HTML character reference (including legacy references without `;` such as `&lt` and `&copy`, FU-214), a script tag or a javascript: link in a Response's text or display name, when checked, then it is refused, not escaped and kept, with a reason the reader can act on (B16)"
  - "Given an email address or phone number in the text or display name of a Response about to be featured, when featuring is checked, then it is refused by FUG-0001's net (D-51, FU-074's vectors)"
  - "Given sorter output that says Collected while the safety output names a drop-set category (which always includes the hate, harassment and threat categories), when decided, then the result is Dropped: the safety categories always win (B15)"
  - "Given a config whose drop set leaves out any of S1, S2, S3 or S10, or includes S11, when checked, then it is refused (D-114, D-131)"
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
  - "Given a chat sender with a person-confirmed form, or a verified sender with a chat send card, when a Response is checked, then it is refused"
  - "Given a sorter summary holding markup, when checked, then it is a schema miss and the Response is Held; links and email addresses in it are replaced"
  - "Given a cursor with any one byte changed, when used, then the first page comes back"
  - "Given a safety output naming a code after S14, as a successor model might, when decided, then Held"
  - "Given a Response refused for its text or display name, when the refusal is built, then it holds no part of either"
  - "Given a display name holding a link or link-like token (`https://…`, `www.…`, `evil.example`, `192.0.2.1`, `evil。example`), when a Response is checked or featured, then it is refused with `link_in_name` and a hint"
  - "Given safety output in either form, when read, then only the rows of the accept table give Safe or Unsafe, and anything else is a schema miss and Held"
tasks:
  - check RustSec for hmac 0.13.0, digest 0.11.3, ctutils and cmov before locking; lock ctutils at a checked version at least a week old; record it in the PR notes
  - Sender, built from the call, and one sender key with a kind tag
  - the Response check, the display-name skeleton and the keyed duplicate key
  - the Disposition rule, muting, the moderation cap and flood mode; `moderate` as the one Disposition call
  - limits, including per-IP for chat senders, and the global cap
  - featuring, the featured form and the remaining public builders
  - Reaction and Vote counting (two tallies) and the Feed cursor (its own key type)
  - feed time, push to feed, index generations and unpublished records in the Post index
  - the retention schedule
  - property tests for Disposition, tallies, the cursor and limits; the eval set's synthetic cases and labels as fixtures
---

## Intent
Put every rule about readers' words in `fugue-core`, next to the Owner's (FUG-0001): what a Response may contain, what moderation's output means for it, who may be featured and in what form, how limits, duplicates, flood mode, Reactions, Votes and the Feed cursor work, and when the data goes. A stranger's words can change at most their own Response's Disposition between Held and Collected, and reach another reader only through the featuring rule. The Worker only reads, calls these and writes.

## Interface
A starting point; the approved plan (`development/backlog/plans/FUG-0013.md`) has the detail.
- `Sender::from_call`, `Confirmation`, `sender_key`, `ip_key`; `ReaderText`, `DisplayName`, `name_skeleton`; `check_response`, `duplicate_key` (`DuplicateKeyKey`).
- `before_models`, `ModelsAllowed`, `check_safety`, `check_sorter`, `decide`, `moderate` (the one Disposition call), `flood_step`, `DropSet`.
- `check_response_limits`, `check_tally_limits`; `check_reaction`, `check_vote`, `set`, `tally`, `Tallies::apply`, `Tallies::from_counts`.
- `read_cursor`, `next_page` (`FeedCursorKeys`, `FeedCursorKey`), `feed_candidates`, `feed_append`.
- `IndexEntry::{feed_revision, feed_at}`, `Generation`, `next_index_generation`, `UnpublishedEntry`, `unpublish_entry`, `PreviousEntry`, `PushToFeed`, `index_entry`; `Timestamp::to_unix_seconds`, `UnixSeconds::to_timestamp`.
- `feature`, `FeaturedResponse`; `public_post` with `PostAnswers`, `latest_page`, `featured`, `acknowledgement`; `retention`, `duplicate_key_expired`, `drop_count_expired`.

## Notes
- Split from FUG-0001 at its plan review (round 1, item 1). Start from FUG-0001's round 1 plan (git history of `development/backlog/plans/FUG-0001.md`) and the review items its round 2 plan hands over (5 to 9, the second half of 10, and the non-blocking notes).
- Use FUG-0001's fold, net, text types, config and public frame. Don't write another copy.
- Thresholds, caps, windows and the drop set are configuration (D-06), never constants.
- Llama Guard 3 has no code for non-sexual harassment; the sorter's optional `harassment` flag covers it, dropping only when `moderation.sorter_harassment_drops` is set (D-131).
- Feed time and push to feed (D-132, amends D-116): a Post enters the Feed once at publish, and again only for a revision marked push to feed; the default is the required config value `feed.push_edits_default`.
- Index generations assume one writer at a time (FUG-0004 serialises publishes and writes the index conditionally).

## Out of scope
The Worker, storage, models, email, views and pages; the Owner's words (FUG-0001); the publish command's push-to-feed option (FUG-0004).
