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
  - "the first home Page holds what SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE say today, written through Fugue's Owner Tools on staging and production by the Owner's agent"
  - "Overture reads SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE no more, and a guard fails while anything still does (FU-799, closes FU-781)"
  - "PAGES is filled in staging and production from deploy config, and the deploy refuses a missing or malformed value before it changes anything; if the value is an Owner variable, the pre-flight names it"
  - "a staging live scenario asks for / and /index.md and finds a composed page: the spine with the MCP URL and the chat link, and a Panel, as its content under its source line or as its note; staging's home Page always holds one"
  - "Given readSource answering Lockdown on or unknown, a problem, or Fugue Disabled, or not answering in time (D-395), when a Page is composed, then none of the Page's own sections reach the composer, copies included"
  - "after a week with PAGES on in staging, the PR notes hold how many composed pages showed the general line (D-395), out of all of them and by reason (lockdown_unknown, no_answer, bad_answer, problem), from Overture's log lines, and the count goes to Stephen, who said to revisit D-395 if it shows often"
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
- **From CAD-0011's plan (2026-12-21):** the Page comes from `readSource("fugue.page", ...)` on every request, also when its Copy is fresh, so Lockdown and a Disabled Fugue always win over the Copy (D-384). A Motif bound but not yet probed (up to a minute after a first deploy) gives `not_found`: don't cache that 404.
- **Order in production:** (1) FUG-0014 reaches production through FUG-0011, (2) the Owner's agent publishes the home Page there, (3) Overture deploys the version that stops reading the three keys. A read-only pre-flight before (3) confirms a published Page holds Slot `home` in that environment and refuses the deploy otherwise.

## Out of scope
Posts' reading pages (FUG-0010, which now builds on the composer). Previewing drafts (FU-797).
