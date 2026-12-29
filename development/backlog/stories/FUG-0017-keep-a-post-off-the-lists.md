---
id: FUG-0017
context: Publishing
epic: FUG
title: A published Post can be kept off the lists
type: domain
wave: null   # before FUG-0010's PR 4; one builder at a time with OVT-0002's PRs 3 to 5
branch: story/FUG-0017-keep-a-post-off-the-lists
model_tier: top
paths:
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - edge/workers/motif-fugue/**
  - development/runbooks/deploy.md
  - development/runbooks/restore.md
  - edge/workers/cadence/test/**
  - development/scripts/tests/live/unit/fugue.test.mjs
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FUG-0014]
decisions: [D-466, D-438, D-111, D-112, D-116, D-132, D-393, D-402, D-462]
blocked_by_oq: []
acceptance:
  - "a Post's entry in the signed Post index may hold discoverable, written only as false; an entry without it is discoverable, so every index signed before this story reads as all discoverable, and any value but false is refused"
  - "fugue.publish_post and fugue.show_draft take discoverable: true, false, or left out to keep what the Post has; a new Post starts discoverable"
  - "Given a published Post with no draft, when its listed version is published again with another discoverable, then only the mark changes: no new revision, no history row and no second feed entry; a Post the Feed never held enters it once, when it is first turned on"
  - "the mark is kept through new versions, a change to another Post and an unpublish"
  - "the draft, preview and publish answers, and the question the Owner is asked, say whether the Post is or will be listed; for a draft that will be, the answer says how to turn that off"
  - "Given a published Post, when a call would turn it on or off, with or without a new version, then the Owner is asked first, in words that name that change, and a yes given for one value doesn't work for the other"
  - "Given a listed Post that the Feed holds is turned off and on again, then it is back at its old place"
  - "Given a feed log that holds a Post now turned off, when another Post is published, then the new one still enters the Feed"
  - "fugue.posts tells the Owner which Posts are published and which are off, the unpublished ones that are off included; with nothing published it answers generation 0 and empty lists; and it is unavailable when the index can't be used"
  - "a Post that is turned off is left out of fugue.latest and fugue.search, and so out of the home page's latest list, /posts and the feeds; fugue.read still gives it to anyone with its slug"
  - "the publish answer for a Post that is off, and the argument's description, say that anyone with its address can read it, that a crawler that finds a link can index it, and that nothing is taken back from a feed reader or agent that already has it"
  - "a Fugue that reads and keeps the mark is on production before the one that sets it"
security:
  - "Given a Post that is turned off, then no answer of fugue.latest or fugue.search, and no list or feed made from them, shows its slug, title or words, except from a Copy within D-402's bounds"
  - "Given claims whose Subject isn't the Owner, when a Tool is called with discoverable, then it is refused as today and nothing changes"
  - "Given a feed log line or a search row planted for a Post that is off, then no answer shows it"
  - "Given an app without the Owner's fugue:read_private, then fugue.posts is neither listed nor answered"
tasks:
  - "PR 1: the index reads and keeps the mark; the Feed and search obey it; nothing sets it"
  - "PR 2: fugue.posts, and the drafts' answers say whether the Post will be listed"
  - "PR 3: publishing sets the mark, the question names it, runbooks and threat model (labelled merge-ready only once PR 1 is on production)"
---

## Intent
Let the Owner publish a Post at its address without listing it, before Overture's reading pages and feeds make every list public on the web.

## Notes
- From FUG-0010's plan (2026-12-23). Listing by default is settled: D-438, accepted with #739 on 2026-12-28.
- 2026-12-28 (the plan): this story goes before OVT-0002's PRs 3 to 5, which do the same for Pages in the same crates and Worker and reuse its word and sentences. One builder at a time.
- FU-935 closes in the PR that records Stephen's try on staging and the production release of PR 3.

## Out of scope
A listing of all Posts (FU-931). Pages (OVT-0002).
