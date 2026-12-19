---
id: FUG-0014
context: Publishing
epic: FUG
title: Pages - Owner-written Pages with Slots and Panel Blocks, and the fugue.page Tool
type: domain
wave: null   # after FUG-0004 and CTR-0009
branch: story/FUG-0014-pages
model_tier: top
paths:
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - edge/workers/motif-fugue/**
  - crates/counterpoint/data/panels.json
  - crates/counterpoint/tests/panels_*.rs
  - GLOSSARY.md
depends_on: [FUG-0004, CTR-0009]
decisions: [D-383, D-382, D-376, D-111, D-112, D-117, D-121, D-347]
blocked_by_oq: []
acceptance:
  - "a Page is a slug, a title, an optional Slot from the closed list and Blocks, which may include Panel Blocks"
  - "the Owner drafts, diffs, publishes and unpublishes Pages through Fugue's Owner Tools under fugue:write, with the same checks, signing and forward-only revisions as Posts"
  - "the Page diff names every Panel Block added, removed or changed, and a Slot that moves"
  - "fugue.page reads the published Page by slug or by Slot under fugue:read, with its Blocks as structured content and complete text content"
  - "a missing, draft or unpublished Page answers the same not-found"
  - "publishing a Page into a taken Slot moves the Slot to it, and at most one published Page holds a Slot"
  - "a slug is lowercase letters, digits and single hyphens, bounded in length"
  - "each environment has its own Pages, and staging's are synthetic"
  - "fugue.page joins Counterpoint's Panel list as the page source, with its Tool and bounds, and CTR-0009's vocabulary tests cover it"
security:
  - "Given Page text with markup, script, a link outside D-121's rules or a credential shape, when drafted or before signing, then it is refused"
  - "Given a Panel Block naming an unknown kind, an Owner or write Tool, or arguments outside its bounds, when drafted or before signing, then it is refused by check_page_blocks"
  - "Given a Page row planted in D1 without a signed index entry, when read, then it is never served"
  - "Given claims with fugue:write whose Subject isn't the Owner, when a Page Tool is called, then it is refused"
  - "Given a slug that looks like a path (dots, slashes, percent signs, look-alike characters), when drafted, then it is refused"
tasks:
  - "Page and Slot in fugue-core, the Page index beside the Post index"
  - "Owner Tools for Pages reusing FUG-0004's draft, diff and publish machinery"
  - "fugue.page Tool and its manifest entry"
---

## Intent
Let the Owner write and arrange the site's own pages from his agent, with the same signing, diffs and versions as Posts, so the home page's words stop living in a deploy variable (D-383, FU-781).

## Out of scope
How Pages look (OVT-0010, OVT-0011). Previewing a draft on the web (FU-797).
