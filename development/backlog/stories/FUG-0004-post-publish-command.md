---
id: FUG-0004
context: Publishing
epic: FUG
title: The Owner publishes Posts through Fugue - drafts, diff, signed publish, unpublish
status: done
type: edge
wave: null   # after FUG-0003
branch: story/FUG-0004-publish-command
model_tier: top
paths:
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - edge/workers/motif-fugue/**
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - requirements/decisions/**
  - development/backlog/followups/**
  - GLOSSARY.md
  - development/backlog/readiness.md
depends_on: [FUG-0003]
decisions: [D-06, D-34, D-112, D-115, D-119, D-121, D-132, D-347, D-351, D-376]
blocked_by_oq: []
acceptance:
  - "Given an Owner Grant, when fugue.draft_post is called with a Post document that check_post and the nets accept, then its canonical bytes are stored as that slug's draft and the answer names the draft's version, whether it is new, a revision or the same as listed, and its per-Block diff against the listed version"
  - "Given a refused Post document, when fugue.draft_post is called, then the answer lists each finding by path and rule, never a value, and nothing is stored"
  - "Given drafts stored, when any fugue:read Tool is called, then no answer is built from a draft"
  - "Given a draft, when fugue.publish_post names its version and the generation it replaces, then the next Post index is built by the core, signed with Fugue's key, swapped in only if still current, the floor raised and the draft dropped; publishing the listed version again writes nothing"
  - "Given a stored earlier version, when fugue.restore_version is called, then a new draft is made from it at the next revision with updated set to now, and it publishes like any draft; a lower revision is refused (revision_went_back)"
  - "Given a listed Post, when fugue.unpublish_post is called, then the next index leaves it out and keeps its feed record"
  - "Given a publish, when push_to_feed is given it is followed, otherwise the Owner config's default is (D-132)"
  - "Given a slug, when fugue.post_versions is called, then its stored versions come back newest first, the listed one marked from the verified index, history rows marked unsigned"
  - "Given a stored version that isn't listed, when fugue.withdraw_version is called, then it is deleted; the listed version is refused"
  - "Given nothing stored, the empty states answer as the plan lists: drafts [], not_found for show_draft, discard_draft and restore_version, versions [], a first publish with replaces 0 makes generation 1, a stale replaces is replaces_stale, and unpublishing an unlisted slug is not_listed"
security:
  - "Given a Public or Visitor Grant, when any of the new Tools is called, then Cadence refuses it and Fugue writes nothing; Fugue also refuses claims without the Tool's Scope"
  - "Given claims with fugue:write for a Subject that isn't the configured Owner, when a new Tool is called, then it is refused"
  - "Given claims for another environment, signed by another key, or expired, when they reach Fugue, then nothing is written"
  - "Given a draft holding an email address, a phone number, a credential shape or Fugue's own signing key material, when drafted or published, then it is refused by Block and rule and the value appears in neither answer nor log"
  - "Given a draft planted straight into D1, when the Owner publishes the version he read, then Fugue signs only bytes whose SHA-256 is that version and that pass every check again"
  - "Given a Post index written straight to R2, or an older signed index put back, when read, then its signature or the floor refuses it and Fugue answers unavailable"
  - "Given a publish whose replaces is no longer the current generation, when called, then it refuses and writes no index"
  - "Given a staging index replayed into production storage, when read, then it is refused because the environment is signed"
  - "Given a draft argument over the size cap, when drafted, then it is refused before parsing"
  - "Given a published or updated date later than now plus the configured skew, when drafted, then it is refused"
  - "Given a slug starting synthetic-, when published in production, then it is refused"
tasks:
  - "PR 1: the rules in fugue-core (next index, restored draft, diff, credential net, date rule); D-376. Their wasm and TS bindings land in the PR that first calls them (PR 2, PR 3)"
  - "PR 2: drafts (Fugue config's owner section, checkDraft, postDiff and isOwner bindings, migration 0002, draft_post, drafts, show_draft, discard_draft)"
  - "PR 3: publishing (next index, signing_input and assemble bindings, publish_post, unpublish_post, restore_version, post_versions, withdraw_version); FU-360's keys item rewritten"
---

## Intent
Let Stephen write and publish Posts in Fugue itself, so that only what he approved, checked and signed can ever be served, with no second repository or outside tool (D-376).

## Out of scope
Notes (FUG-0007), deploying Fugue and its key pair (FUG-0011, FU-360), a Markdown import (FU-770), key rotation (FU-270).

## Notes
DECIDED by Stephen, Dec 19: Posts through Fugue's own Tools instead of a private content repository. The story was first written for a publish command in a content source's CI, which GitHub Free can't run (D-351's Why).
