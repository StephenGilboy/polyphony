---
id: OVT-0002
context: Site
epic: OVT
title: Agent discovery - llms.txt, AI Catalog and MCP Server Card
type: edge
wave: null
branch: story/OVT-0002-discovery
model_tier: mid
paths:
  - edge/workers/overture/**
  - edge/workers/cadence/src/shell/**
depends_on: [OVT-0001, CAD-0003]
decisions: [D-06, D-14, D-35, D-42, D-80, D-81]
blocked_by_oq: []
acceptance:
  - "GET /llms.txt lists the MCP URL, what the server is for, and links to every page's Markdown twin"
  - "GET /llms.txt lists the published Pages under /pages/, and none when nothing is published (moved from OVT-0011; needs FU-868)"
  - "GET /.well-known/ai-catalog.json links Polyphony's MCP Server Card, in the format of the AI Catalog and Server Card extension current when the plan is written"
  - "the Server Card names the remote endpoint, supported protocol versions, name, description, repository and website, and lists no Tools, resources or prompts (D-81)"
  - "the Server Card validates against the extension's published schema in a test"
  - "both documents are built from environment config, so staging's card names staging's URL"
  - "both are served with open CORS, cache headers and the right media type"
security:
  - "Given any request, then the card and catalog carry no Tool, Scope list, user data, internal host or secret"
  - "Given a flood of requests for discovery documents, then they are rate-limited and served from cache without touching Cadence's MCP handling or any Motif"
  - "Given a request with crafted Host or forwarding headers, then no URL in a document comes from a request header"
  - "Given the card on Cadence's path, when a non-GET request, an encoded or dot-segment path, or a suffix on server-card arrives, then OAuth still applies and only the exact GET path is public"
  - "Given the card, when a client connects, then access still comes only from tools/list under the client's own Scopes (the card cannot widen anything)"
tasks:
  - survey the Server Card extension's current schema and discovery document (D-42, recording sources with dates)
  - decide where the card lives (Cadence's `<MCP URL>/server-card` or an Overture path) and say why in the plan
  - build llms.txt from OVT-0001's page models
---

## Intent
Let agents and registries find and configure Stephen's MCP server on their own, from documents that carry only public metadata and can never say anything about access.

## Notes
Plan review at top tier. The Cadence shell path applies only if the plan puts the card on Cadence's path (handler and router). SEP-2127 (MCP Server Cards) is Final on the Extensions Track; the wire format lives in the extension repository. Read it fresh.

## Out of scope
Listing Tools anywhere but `tools/list`. Submitting to registries (a follow-up once production is live).
