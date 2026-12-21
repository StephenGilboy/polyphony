---
id: OVT-0011
context: Site
epic: OVT
title: The home page and /pages/ from Fugue Pages, and the site copy leaves the deploy config
type: edge
wave: null   # after OVT-0010, FUG-0014 and FUG-0011
branch: story/OVT-0011-pages-from-fugue
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/testkit/src/environments.ts
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/bootstrap/**
  - infra/**
  - development/live/overture/**
depends_on: [OVT-0010, FUG-0014, FUG-0011]
decisions: [D-383, D-384, D-382, D-80, D-14, D-104, D-376]
blocked_by_oq: []
acceptance:
  - "/ renders the Page in Slot home through the composer, and /pages/<slug> renders that Page, each with its Markdown twin"
  - "Given no home Page yet, or Fugue not answering and no copy, when / is asked for, then the spine-only home answers 200 with the MCP URL, the chat and the status link"
  - "Given /pages/<slug> with no copy and Fugue not answering, then the answer is 503 with Retry-After; given Fugue's not-found, it is 404 exactly as any unknown path"
  - "the home Page's copy is kept in KV, written only when its digest changes, so a cold isolate serves it"
  - "the route table gains /pages* for Overture, and llms.txt lists the published Pages"
  - "the first home Page holds what SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE say today, and the Owner's Four Principles word for word (Notes), written through Fugue's Owner Tools on staging and production by the Owner's agent"
  - "Overture reads SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE no more, and a guard fails while anything still does (FU-799, closes FU-781)"
security:
  - "Given a home Page with Panels dropped for the Viewer, when / is asked for, then the answer is byte-identical to the same Page written without those Panels, and when nothing is left, byte-identical to the spine-only home"
  - "Given a slug outside Fugue's form (dots, slashes, encoded slashes, look-alike characters), when requested, then it is 404 before any read"
  - "Given a Page whose Panel Blocks a compromised Fugue widened, when Overture plans it, then check_page_blocks and the page read refuse the widened Panel and the rest of the Page renders"
  - "Given a Page that tries to take a Slot or path Overture doesn't know, when published, then Overture ignores it"
tasks:
  - "home and /pages/ routes on the composer"
  - "KV copy for the home Page and its OpenTofu resource"
  - "migration runbook: the Owner's agent writes the home Page, then the keys are removed"
---

## Intent
The Owner's own words on the site come from Fugue Pages he writes from his agent, and the home page never goes blank when Fugue is away (D-383, D-384).

## Notes
- **Order in production:** (1) FUG-0014 reaches production through FUG-0011, (2) the Owner's agent publishes the home Page there, (3) Overture deploys the version that stops reading the three keys. A read-only pre-flight before (3) confirms a published Page holds Slot `home` in that environment and refuses the deploy otherwise.

- **The Four Principles (the Owner, 2026-12-21).** The first home Page adds a section with these four, word for word, in this order; the Owner names its heading when the Page is written. They stay off the site until this story ships: the Owner chose not to add them as another site config key in the meantime.
  1. Build things that leave power with people.
  2. Treat the machines you work with decently.
  3. Keep a human on anything irreversible.
  4. Tell the truth in your logs.

## Out of scope
Posts' reading pages (FUG-0010, which now builds on the composer). Previewing drafts (FU-797).
