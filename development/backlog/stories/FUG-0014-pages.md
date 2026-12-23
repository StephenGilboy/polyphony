---
id: FUG-0014
context: Publishing
epic: FUG
title: Pages - Owner-written Pages with Slots and Panel Blocks, and the fugue.page Tool
status: done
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
  - crates/counterpoint/src/panels/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/panels_*.rs
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/motif-fugue/migrations/**
  - edge/workers/cadence/test/fugue.test.ts
  - development/scripts/deploy/checks/fugue-d1.mjs
  - development/live/fugue/**
  - development/live/tonic/index.mjs
  - development/scripts/tests/live/unit/fake.mjs
  - development/scripts/tests/live/unit/fugue.test.mjs
  - GLOSSARY.md
depends_on: [FUG-0004, CTR-0009]
decisions: [D-393, D-383, D-382, D-376, D-111, D-112, D-117, D-121, D-347]
blocked_by_oq: []
acceptance:
  - "a Page is a slug, a title, a revision, dates and Blocks (D-111's non-interactive Blocks and Panel Blocks); a published Page may hold one Slot from the closed list, kept in the signed Page index (D-393)"
  - "a Poll or Prompt Block on a Page is refused when drafted and before signing (D-393)"
  - "the Owner drafts, diffs, publishes and unpublishes Pages through Fugue's Owner Tools under fugue:write, with the same checks, signing and forward-only revisions as Posts"
  - "the Page diff names every Panel Block added, removed or changed, and a Slot that moves; show_page_draft with a slot names the Slot change before publishing, and publish_page's answer names the change it made"
  - "fugue.page reads the published Page by slug or by Slot under fugue:read, with its Blocks as structured content and complete text content"
  - "a missing, draft or unpublished Page answers the same not-found"
  - "publishing a Page into a taken Slot moves the Slot to it, and at most one published Page holds a Slot; the Page that held it stays published under its slug; publishing the listed version again with another Slot changes only the Slot, with no new revision; slot none clears it without unpublishing; unpublishing frees it"
  - "before any Page is published (no stored Page index, or one listing nothing), fugue.page by slug and by Slot answers the same not-found as a missing Page, byte for byte; with no stored Page index fugue.pages answers its exact empty answer and the fixed text, and with one listing nothing the same plus the generation to replace"
  - "a slug is lowercase letters, digits and single hyphens, bounded in length"
  - "each environment has its own Pages, and staging's are synthetic"
  - "fugue.page joins Counterpoint's Panel list as the page source, with its Tool and bounds, and CTR-0009's vocabulary tests cover it; a source kind is refused as a Panel Block in any Page, so Pages never nest (D-393)"
security:
  - "Given Page text with markup, script, a link outside D-121's rules or a credential shape, when drafted or before signing, then it is refused"
  - "Given a Panel Block naming an unknown kind, an Owner or write Tool, or arguments outside its bounds, when drafted or before signing, then it is refused by check_page_blocks"
  - "Given a Page row planted in D1 without a signed index entry, when read, then it is never served"
  - "Given claims with fugue:write whose Subject isn't the Owner, when a Page Tool is called, then it is refused"
  - "Given a slug that looks like a path (dots, slashes, percent signs, look-alike characters), when drafted, then it is refused"
  - "Given a Post index presented as a Page index or the reverse (same key, other tag), when verified, then it is refused"
  - "Given fugue.page with both or neither of slug and slot, or an unknown Slot, when called, then it answers invalid_arguments and reads nothing"
tasks:
  - "PR 1: the Page and its rules (fugue.page Panel kind as page source; fugue-core Page, check_page, printer, Block and Panel diff)"
  - "PR 2a: the signed Page index and Slots (pure Rust)"
  - "PR 2b: the wasm and TS bindings for Page drafts, diffs and the Page index, migration, the six Owner Tools, the deploy D1 check list (Stephen's merge: deploy path)"
  - "PR 3: the public fugue.page Tool, Cadence test lists, staging live check"
---

## Intent
Let the Owner write and arrange the site's own pages from his agent, with the same signing, diffs and versions as Posts, so the home page's words stop living in a deploy variable (D-383, FU-781).

## Out of scope
How Pages look (OVT-0010, OVT-0011). Previewing a draft on the web (FU-797).
