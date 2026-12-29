---
id: FUG-0016
context: Site
epic: FUG
title: Answering a Post on its page - buttons, tallies, featured Responses and /notes
type: edge
wave: null   # after FUG-0010, FUG-0012 and FUG-0015
branch: story/FUG-0016-answering-on-the-page
model_tier: top
paths:
  - edge/workers/overture/**
depends_on: [FUG-0010, FUG-0012, FUG-0015]
decisions: [D-438, D-381, D-382, D-113, D-115, D-117, D-86, D-120, D-123]
blocked_by_oq: []
acceptance:
  - "A post page shows the Post, its Polls with counts, Reaction counts and featured Responses labelled as readers' words, and offers 'Answer with your agent' and 'No agent? Answer in the chat'; there is no comment form"
  - "Reaction and Vote buttons send through FUG-0012's click-only PublicChat path after a Turnstile check, and pages show the verified and web tallies apart"
  - "Overture serves /notes from Fugue's published Notes, with a Markdown twin, on the reading pages' rules (D-438)"
  - "Reaction and Vote buttons say their state in text (pressed or not) and their counts, and the answer-with-your-agent block is reachable from the post's heading by keyboard"
security:
  - "Given a featured Response containing markup, when rendered, then it is escaped text built by pure functions (D-86, B16)"
  - "Given a Reaction or Vote posted from another origin, without a fresh Turnstile token, or without the chat session cookie, when received, then it is refused"
tasks:
  - "to be planned"
---

## Intent
Make answering a Post one step into an agent or the chat, never a comment box.

## Notes
- Split from FUG-0010 on 2026-12-23. The lines on Post pages, buttons and clicks moved word for word.
- FU-171 (Overture's side of the click-only path) and FU-772 (Fugue's side of chat sends) come first or with it.
- 2026-12-28 (FUG-0017): a Post can be published and kept off the lists. A featured Response to such a Post would name it in a list, so this story's plan says what `/notes` and the feeds do with one.

## Out of scope
The chat's send card form for Responses.
