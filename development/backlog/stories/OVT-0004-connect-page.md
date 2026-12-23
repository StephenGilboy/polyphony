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
  - crates/counterpoint/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/cadence/src/shell/visitor_tools.ts
  - edge/workers/cadence/src/shell/public_chat.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/domain/**
  - edge/workers/cadence/test/**
  - edge/packages/site-shell/asset-manifest.json
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/environments.test.ts
  - development/threat-model.md
  - development/scripts/environments/parity-allowed.json
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/live/**
  - development/live/overture/**
  - development/live/production/**
depends_on: [OVT-0001, OVT-0003, ACC-0001]
decisions: [D-07, D-08, D-09, D-10, D-34, D-37, D-39, D-80, D-82, D-86, D-87, D-88, D-120, D-121, D-369, D-379, D-384, D-395, D-422]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /connect, then it shows the MCP URL, steps for Claude, ChatGPT, Claude Code, Codex and any other MCP client, each named agent with a link to its own guide and the date it was read, and what happens when you connect, step by step (V5)"
  - "production names only agents whose sign-in and one Tool call finished against it; the others stay under any other agent"
  - "the Public Tools listed on the page come from PublicChat.visitorTools(), which lists what the /mcp door answers a Public Grant, writes included (a test compares the two), so the page can't drift from what a Public Grant sees"
  - "the Scopes are listed from Counterpoint's scopeFacts(): every Scope of a Motif live in the environment (D-379), who can be granted it and what it allows, in plain words, and marks Private scopes as the Owner's only, with a second factor (D-10, D-34)"
  - "the page explains expiry, revocation, last used, signed calls to Motifs and the panic button in plain words, and links to the Grants page (D-87) and the privacy note (D-39)"
  - "Given Cadence is unreachable, when /connect renders, then it still renders, says the Tool list is unavailable right now, and logs once; the same for a late answer, a refused limit, an unknown Lockdown or an answer of the wrong shape"
  - "Given Lockdown is on, when /connect renders, then it says 'Paused by the owner', lists the Scopes and no Tool"
  - "Given a Public Scope with no Tool right now, then the page shows its words and 'No Tools right now.'"
  - "the Tool list is cached briefly so page views don't become Cadence calls one for one"
  - "the Markdown twin at /connect.md carries the same facts, with every agent's steps, and the HTML's steps can all be read without scripts"
  - "production serves /connect and /connect.md, the home page and the chat link it, it links the Grants page, and a live check covers each"
  - "axe passes on /connect in light and dark and at phone width"
  - "/connect passes the a11y testkit, and the Scope and Tool lists are real lists with headings, so a screen reader user can move through them"
security:
  - "Given a Tool name or description containing markup or a link, when the page renders it, then it shows as escaped text"
  - "Given a flood of /connect requests, then Cadence sees at most one visitorTools call per cache lifetime per isolate, also while that call fails or never answers"
  - "Given a flood of /connect requests, then the limits of the chat and of the composed pages are untouched"
  - "Given arguments of any kind to visitorTools, then the list is the same, and nothing on that path contacts a Motif"
  - "Given a kept list older than its lifetime, then it is never shown, whatever the next read does, and the lifetime has a fixed ceiling whatever Cadence says (D-422)"
  - "Given a Tool text with an address, Markdown or instructions to an agent, then the twin shows plain words with no live link, under a line saying it is content"
  - "Given a site name with quotes, $() or a line break, then the server name in a command holds only a to z, 0 to 9 and hyphens, and never starts with a hyphen"
  - "Given the page, then it shows no Private Tool's name or description, even though the Scopes table names Private scopes"
tasks:
  - PR 1, Scope words and scopeFacts() in Counterpoint, with no new Contract version
  - PR 2, PublicChat.visitorTools in Cadence, in a file of its own, listing through one function with /mcp
  - PR 3, connection page model, twin and per-client steps in layout A of the design board ("Pick your agent", chosen by Stephen 2026-12-23), on staging and linked from nowhere
  - PR 4, the live Tool list with a short per-isolate cache, and the paused and unavailable states
  - PR 5, each named agent tried against production, then the production route, CONNECT_PAGE retired, live checks, FU-080, FU-482 and FU-630 closed
---

## Intent
Show, not just tell, how locked down a connection is: what a visitor's agent will be able to do, what it never can, and how they stay in control, with the Tool list read live so it is always true.

## Out of scope
The Grants page itself (FER-0005, D-87). Sign-in pages (FER-0003).
