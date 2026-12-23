---
id: FUG-0017
context: Publishing
epic: FUG
title: A published Post can be kept off the lists
type: domain
wave: null   # after FUG-0014 and OVT-0002; before FUG-0010's PR 4
branch: story/FUG-0017-keep-a-post-off-the-lists
model_tier: top
paths:
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - edge/workers/motif-fugue/**
  - development/runbooks/deploy.md
  - development/runbooks/restore.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [FUG-0014]
decisions: [D-438, D-111, D-112, D-116, D-393, D-402]
blocked_by_oq: []
acceptance:
  - "a Post's entry in the signed Post index may hold discoverable, written only as false; an entry without it is discoverable, so every index signed before this story reads as all discoverable, and any value but false is refused"
  - "fugue.publish_post and fugue.show_draft take discoverable: true, false, or left out to keep what the Post has; a new Post starts discoverable"
  - "Given a published Post with no draft, when its listed version is published again with another discoverable, then only the mark changes: no new revision, no new feed entry"
  - "the mark is kept through new versions, a change to another Post and an unpublish"
  - "the draft, preview and publish answers say whether the Post is or will be listed, before it goes live, and how to turn that off"
  - "a Post that is turned off is left out of fugue.latest and fugue.search, and so out of the home page's latest list, /posts and the feeds; fugue.read still gives it to anyone with its slug"
  - "the publish answer for a Post that is off, and the argument's description, say that anyone with its address can read it, that a crawler that finds a link can index it, and that nothing is taken back from a feed reader or agent that already has it"
  - "a Fugue that reads and keeps the mark is on production before the one that sets it"
security:
  - "Given a Post that is turned off, then no answer of fugue.latest or fugue.search, and no list or feed made from them, shows its slug, title or words, except from a Copy within D-402's bounds"
  - "Given claims whose Subject isn't the Owner, when a Tool is called with discoverable, then it is refused as today and nothing changes"
tasks:
  - "to be planned"
---

## Intent
Let the Owner publish a Post at its address without listing it, before Overture's reading pages and feeds make every list public on the web.

## Notes
- From FUG-0010's plan (2026-12-23). OVT-0002's plan does the same for Pages; use its mark, its order of release and its rollback and restore steps.
- For the plan: whether a turned-off Post still uses a place in the feed log, and where it stands when it is turned on later. A restored backup can lose a mark.
- It changes the same crates and Worker as OVT-0002's PRs 3 and 4: one builder at a time.

## Out of scope
A listing of all Posts (FU-931). Pages (OVT-0002).
