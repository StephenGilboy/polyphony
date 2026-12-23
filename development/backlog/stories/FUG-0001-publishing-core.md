---
id: FUG-0001
context: Publishing
epic: FUG
title: Publishing core - Blocks, the Markdown subset, Posts, Notes, the Post index and the public frame
status: done
type: domain
wave: null   # after CTR-0001 and ANT-0001
branch: story/FUG-0001-publishing-core
model_tier: top
paths:
  - crates/fugue-core/**
  - Cargo.lock
depends_on: [CTR-0001, ANT-0001]   # ANT-0001 first: both add a crate to Cargo.lock
decisions: [D-24, D-30, D-32, D-35, D-51, D-103, D-104, D-110, D-111, D-112, D-119, D-121, D-130]
blocked_by_oq: []
acceptance:
  - "Given a Post document (JSON, as the publish command writes it) with Text, Code, Quote, Prompt and Poll Blocks, when checked, then it becomes a typed Block tree whose author-written Prompt and Poll ids are kept and unique across the Post"
  - "Given Text with headings, lists, emphasis, inline code and https links, when parsed, then each becomes a node and each link is kept as text and URL, never markup; constructs outside the subset (block quotes, fences, nested lists, images, reference links, footnotes, level 1, 5 and 6 headings, runs of three or more emphasis marks) are refused with their rule"
  - "Given any accepted Text, when its tree is printed back to the Markdown subset and parsed again, then the same tree comes back"
  - "Given a Note over its length limit, or with any Block but one Text block, when checked, then it is refused with the rule it broke"
  - "Given a Poll with fewer than two or more than six choices, or duplicate choice ids or labels, when checked, then it is refused"
  - "Given two texts that differ only in case, whitespace, composed or decomposed Latin letters or full-width forms, when folded, then they are equal, and folding again changes nothing"
  - "Given a Post index and Post version with their signatures already verified, when accepted, then the environment must match and every listed version's hash, slug and revision must match its content; otherwise it is refused with the rule it broke"
  - "Every public answer builder in this story (a Post's Blocks, a Note, not found) adds the licence, licence notice and licence-request pointer, `about` and `source`, from required config (D-103, D-104), through one public answer type"
  - "Given a Post or Note whose Blocks skip a heading level, have a link whose text is empty, a bare URL or a word like 'here', or a Poll option without a label, when it is checked, then it is refused with the Block and the reason (D-121's content rules)"
security:
  - "Given raw HTML, an HTML character reference, a script tag or a javascript:, vbscript: or data: link anywhere in a Post or Note outside a Code Block or code span, when checked, then it is refused, not escaped and kept (B16)"
  - "Given markup or a script link hidden by a backslash escape, an unclosed code span or a split across inline nodes, when parsed, then it is refused, because the check runs on the parsed tree"
  - "Given a Code language tag or link URL holding a quote, angle bracket, space, backtick, brace, non-ASCII character, userinfo, port or IP host, when checked, then it is refused"
  - "Given an email address or phone number anywhere in a Post or Note, Code and link URLs included, when checked, then it is refused by the same net as Arpeggio, tested against FU-074's vectors (D-51)"
  - "Given a config whose licence-request pointer or other frame text holds an email address, phone number or markup, or whose licence or source URL isn't https, when checked, then it is refused"
  - "Given refused characters, oversized fields, deep nesting or invalid UTF-8 in a Post, Note, Post index or config, when checked, then it is refused before any other rule runs"
tasks:
  - property tests for the parser (never panics; round trip; no markup outside Code) and the fold
  - the Block model and Markdown subset parser, with refusals checked on the parsed tree
  - Post, Note and Post index acceptance
  - the config check, the public frame and the Post, Note and not-found builders
  - schema export with a drift test
---

## Intent
Put every rule about the Owner's published words in one pure, tested place: what a Post or Note may contain, which Post versions are accepted, and the frame every public answer carries. The Worker only reads, calls these and writes. Readers' words are FUG-0013.

## Notes
- A third copy of Arpeggio's email and phone net, tested against Arpeggio's vector file, until FU-176; Counterpoint's refused-character table used directly.
- Thresholds and lengths are configuration passed in, not constants (D-06), except structural limits that are Counterpoint-style constants.
- Renderers escape every Text and Code node and never link a bare URL (FU-209).

## Out of scope
The Worker, storage, models, email, views, pages. Responses, moderation, featuring, limits, Reactions, Votes, the Feed cursor and retention (FUG-0013).
