---
id: FUG-0008
context: Publishing
epic: FUG
title: Views - the post view and the responses view as MCP Apps
status: parked
type: edge
wave: null   # parked (D-434); after FUG-0009, MUI-0001 and CTR-0008
branch: story/FUG-0008-views
model_tier: top
paths:
  - edge/workers/motif-fugue/**
depends_on: [FUG-0009, MUI-0001, CTR-0008, ACC-0002]
decisions: [D-62, D-63, D-111, D-115, D-117, D-120, D-121, D-122]
blocked_by_oq: []
acceptance:
  - "fugue.read names ui://fugue/post; its view renders the Post's Blocks, Polls and Reactions from the tool result and votes or reacts through fugue.vote and fugue.react"
  - "fugue.responses names ui://fugue/responses, an app-only view for Stephen with buttons for collect, drop, feature, handled and mute"
  - "Both views are listed in the manifest with the SHA-256 of their HTML and pass the MUI-0001 checks: inlined, CSP meta tag, no outside origins, no ui/message"
  - "Every Tool with a view still returns complete text content"
  - "Both views meet WCAG 2.2 AA (axe), follow host theme variables, and work at a phone width"
  - "both views pass the a11y testkit, Polls and Prompts are native labelled controls, and a Vote or Reaction result is announced through a polite status"
security:
  - "Given a Post or Response containing markup, when rendered in a view, then it appears as text through textContent only (B16)"
  - "Given a link in a Post, when clicked in the view, then it opens only through ui/open-link and only to allowlisted hosts"
  - "Given the post view, when it calls a Tool, then only fugue.vote and fugue.react are reachable and Cadence checks the caller's Scope as for any call"
tasks:
  - post view and responses view from the Echo template
---

## Intent
**Parked (2026-12-23, D-434):** don't build or plan this yet. Views in chat apps wait until a Motif in this repository has a good reason for one; D-434 says what counts and what comes back first. Until then Posts are read as text in a chat and on Overture's pages, and the Owner works through Responses with Fugue's Tools (FUG-0007).

Make Prompts and Polls feel interactive inside a reader's own client, and give Stephen a quick way to work through Responses, without a view ever being the only way to get the data.

## Out of scope
Overture's pages (FUG-0010).
