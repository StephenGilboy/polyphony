---
id: FUG-0018
context: Publishing
epic: FUG
title: The blog asks the Owner before anything changes in public
status: done
type: security
wave: null   # after FUG-0014 and KIT-0002
branch: story/FUG-0018-the-blog-asks-first
model_tier: top
paths:
  - crates/counterpoint/src/elicitation.rs
  - crates/counterpoint/src/version.rs
  - crates/counterpoint/Cargo.toml
  - crates/counterpoint/schema/**
  - Cargo.lock
  - crates/counterpoint/tests/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - crates/fugue-core/**
  - crates/fugue-wasm/**
  - edge/packages/fugue/**
  - edge/workers/motif-fugue/**
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - development/scripts/deploy/checks/fugue-d1.mjs
  - development/runbooks/home-page.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/deploy.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FUG-0014, CTR-0010, CAD-0012, KIT-0002]
decisions: [D-24, D-30, D-92, D-376, D-383, D-393, D-462]
blocked_by_oq: []
acceptance:
  - "Given a stored draft and an app that can show a form, when fugue.publish_post or fugue.publish_page is called with its version, then nothing changes and the Owner is asked, in words Fugue wrote: what would happen, whether it is new or a change, its slug, its title and its size, and what each button does"
  - "Given the Owner says yes, then exactly the version that was asked about is published, and the answer is today's"
  - "Given the Owner says no, closes the form or doesn't answer, then nothing changes, the draft stays, and the answer says so in one sentence that an agent can pass on"
  - "Given fugue.unpublish_post, fugue.unpublish_page or fugue.withdraw_version, or a publish_page that only moves the home Slot, then the Owner is asked in the same way before anything changes"
  - "Given a call that would change nothing, or that is refused today (a stale replaces, no draft, a finding), then it gets today's answer and nobody is asked"
  - "Given drafting, restoring a version as a draft, or discarding a draft, then nobody is asked"
security:
  - "Given an app that declares no forms, when any of the five Tools is called by anyone, the Owner included, then nothing changes and the answer says that this app can't ask the Owner"
  - "Given a draft that changed after the question, or anything published since, when the yes arrives, then nothing is published and the Owner has to be asked again"
  - "Given a yes with a requestState that is unknown, used, expired, from another Grant or Subject, or for another Tool or other arguments, then nothing changes"
  - "Given two retries with one yes at the same moment, then at most one of them changes anything"
  - "Given arguments, a title or a slug that try to add an answer, an address or an instruction to the question, then the fixed words come first, no address from the draft shows as one, and the title is cut to a fixed length"
  - "Given any title a stored draft can have, then the question passes Counterpoint's form check, so no draft is impossible to publish"
  - "Given the threat model and the runbooks, then they say that a yes proves the connected app's answer and not the Owner's, and what to do before Fugue is rolled back to a version that doesn't ask"
  - "Given the manifest, then every Tool that needs fugue:write is either in the list that asks or in the list that doesn't, and a new one in neither fails a test"
tasks:
  - a form with no fields in Counterpoint
  - the question's words and what it is bound to, in fugue-core
  - the stored question, claimed once, and publish_post, unpublish_post and withdraw_version
  - publish_page and unpublish_page; runbooks, threat model and Glossary
---

## Intent
The Owner asks an agent for something on the blog and the agent does it. What the public sees changes only after the app has asked the Owner and answered yes, and Fugue enforces the asking itself.

## Notes
- The Owner picked this on 2026-12-26: "Give me a link to the draft to read and let me click publish in the chat."
- It comes first of three. FUG-0019 adds the link to the draft, FER-0026 lets agents in. Agents get `fugue:write` only after both are on production.

## Out of scope
- Tonic's publishing Tools (FU-1050) and approving Lessons in the chat (a later Repertoire story).
- Readers' own confirmation when they answer a Post (FU-771).
