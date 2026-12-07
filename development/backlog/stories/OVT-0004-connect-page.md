---
id: OVT-0004
context: Site
epic: OVT
title: The connection page, with Scopes and Tools read live
type: edge
wave: null
branch: story/OVT-0004-connect
model_tier: top
paths:
  - edge/workers/overture/**
depends_on: [OVT-0001, OVT-0003, ACC-0001]
decisions: [D-07, D-08, D-09, D-10, D-34, D-37, D-39, D-80, D-82, D-86, D-87, D-88, D-120, D-121]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /connect, then it shows the MCP URL, steps for Claude, ChatGPT, Claude Code and any other MCP client, and what happens when you connect, step by step (V5)"
  - "the Public Tools listed on the page come from PublicChat.listTools(), so the page can't drift from what a Public Grant sees"
  - "the Scopes table lists every Scope that exists, who can be granted it and what it allows, and marks Private scopes as the Owner's only, with a second factor (D-10, D-34)"
  - "the page explains expiry, revocation, last used, signed calls to Motifs and the panic button in plain words, and links to the Grants page (D-87) and the privacy note (D-39)"
  - "Given Cadence is unreachable, when /connect renders, then it still renders, says the Tool list is unavailable right now, and logs once"
  - "the Tool list is cached briefly so page views don't become Cadence calls one for one"
  - "the Markdown twin at /connect.md carries the same facts"
  - "axe passes on /connect in light and dark and at phone width"
  - "/connect passes the a11y testkit, and the Scope and Tool lists are real lists with headings, so a screen reader user can move through them"
security:
  - "Given a Tool name or description containing markup or a link, when the page renders it, then it shows as escaped text"
  - "Given a flood of /connect requests, then Cadence sees at most one listTools call per cache lifetime per isolate"
  - "Given the page, then it shows no Private Tool's name or description, even though the Scopes table names Private scopes"
tasks:
  - connection page model and renderers from the design board
  - shell call to PublicChat.listTools with a short per-isolate cache and a fallback
  - per-client steps checked against each client's current docs (record dates in the plan)
---

## Intent
Show, not just tell, how locked down a connection is: what a visitor's agent will be able to do, what it never can, and how they stay in control, with the Tool list read live so it is always true.

## Out of scope
The Grants page itself (FER-0005, D-87). Sign-in pages (FER-0003).
