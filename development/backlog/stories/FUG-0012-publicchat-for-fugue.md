---
id: FUG-0012
context: Gateway
epic: FUG
title: Cadence's PublicChat methods for Fugue - a read-only reader for pages and the click-only writes
type: edge
wave: null   # after FUG-0005, OVT-0003 and CTR-0005
branch: story/FUG-0012-publicchat-for-fugue
model_tier: top
paths:
  - edge/workers/cadence/**
depends_on: [FUG-0005, OVT-0003, CTR-0005]
decisions: [D-04, D-37, D-38, D-82, D-83, D-91, D-97, D-113, D-117]
blocked_by_oq: []
acceptance:
  - "PublicChat gains a read method that calls only fugue.latest and fugue.read with the Public scope set, runs no model, and has its own rate limit apart from the chat's cap (FU-172)"
  - "The click-only send method (FU-091) accepts a closed list of Tools, antiphon.send, fugue.respond, fugue.react and fugue.vote, each carrying Overture's hashed chat session id into the claims' call (FU-171)"
  - "Both methods honour Lockdown and the Motif registry like every other path"
security:
  - "Given the read method, when asked for any Tool but fugue.latest or fugue.read, then it is refused before any call to a Motif"
  - "Given the click-only method, when asked for any Tool not on its list, including Owner Tools, then it is refused"
  - "Given a call without a hashed chat session id, or with one that isn't the expected form, when the click-only method runs, then it is refused"
  - "Given the chat model's own Tool list, when built, then it still comes from ScopeSet::chat_model() and holds no fugue:respond Tool"
tasks:
  - extend PublicChat; tests against a fake Fugue binding
---

## Intent
Let Overture show Posts without a model in the loop and let a visitor's click, never the chat model, react, vote or send a Response, through the same Scope rules as everything else.

## Notes
- 2026-12-19 (D-382): the read-only reader moves to CAD-0011's page read, where `fugue.latest`, `fugue.read` and `fugue.page` are Panel kinds. If CAD-0011 lands first, this story keeps only the click-only writes and its read acceptance and security lines are met there.

## Out of scope
Overture's pages and buttons (FUG-0010), the send card's form (the OVT chat stories).
