---
id: REP-0014
context: Library
epic: REP
title: Themes grow from published Lessons
type: edge
wave: null   # after REP-0007; before agents propose (REP-0004) and the seed (REP-0012)
branch: story/REP-0014-themes-grow-from-lessons
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/repertoire.test.ts
  - development/live/repertoire/**
  - development/scripts/environments/lib/repertoire.mjs
  - development/scripts/deploy/lib/repertoire-config-set.mjs
  - development/scripts/tests/**
  - development/runbooks/deploy.md
  - development/self-hosting.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [REP-0005, REP-0007]
decisions: [D-344, D-345, D-346, D-347, D-349, D-352, D-401]
blocked_by_oq: []
acceptance:
  - "Given published Lessons, when repertoire.themes is called, then it lists the Themes on the Lessons the caller may see, most used first and then by name, followed by any configured Themes and security Themes no such Lesson uses, each once"
  - "Given no Lessons and a config with no Themes, when repertoire.themes is called, then it answers []"
  - "Given a Proposal with a Theme no published Lesson and no config names, when imported, then it is stored, and the Theme is on no list and in no Library answer until that Proposal is approved"
  - "Given a Proposal with a new Theme, when the Owner sees the approval form, then the form marks that Theme as new, names up to three existing Themes close to it, and says publishing adds it to the list"
  - "Given that Proposal is approved, when repertoire.themes is next called by a caller who may see the Lesson, then the Theme is listed, and later Proposals using it are not marked"
  - "Given the only Lesson with a Theme is withdrawn, when repertoire.themes is next called, then the Theme is gone unless the config names it"
  - "Given a search filtered by a Theme that is on no Lesson the caller may see, then the answer is the empty page"
  - "Given a Library config written before this story, when read, then it is accepted unchanged, a Proposal with only configured Themes is judged as before, and its themes are the starting Themes; themes may now be empty or left out"
  - "Given no published Lessons and several Proposals with close new Themes, when they are imported together or shown in one approval form, then each is marked as close to the others"
  - "Given a Theme that only non-public Lessons use and the config doesn't name, when the Owner is asked to publish or widen a Lesson with it, then the form says it is not on any public Lesson yet"
  - "A live check on staging sees a Visitor's repertoire.themes hold the public seed Lessons' Themes, each once, in the order the Lessons give"
security:
  - "Given a new Theme that carries an instruction, a private term or a credential shape, when imported, then it is refused by the same nets as the Lesson's text, also when an instruction is split across Themes or between a Theme and the title, or a private term is split across Themes or written as one word (B23)"
  - "Given a new Theme of more than three words, when imported, then it is refused, so a Theme can't be a list of search keywords"
  - "Given a Proposal with a new Theme, when repertoire.proposals or repertoire.import answers, then the answer says how many Themes are new and which published ones and which other Proposals (by reference) are close, never the new Theme's own words (B23: lists show no proposed text)"
  - "Given a Theme that names a security control, or holds every word of a configured security Theme, respelled, with or without its hyphens, or with words added, when the Proposal is classified, then it is flagged and needs the Owner's security tick"
  - "Given a Theme used only by Lessons a caller can't see, when that caller lists Themes or filters by it, then every answer is the one an unused Theme gives (D-352)"
tasks:
  - "PR 1: the list comes from published Lessons - the Theme query, repertoire.themes, the search filter, the live check"
  - "PR 2: new Themes are marked - closeness, the forms, the framed Proposal, the import and list answers"
  - "PR 3: new Themes are allowed - nets, word limit, security flag, optional starting Themes, deploy check, docs"
---

## Intent
The Library's topics come from the Lessons the Owner publishes, not from a list guessed in advance. An agent reuses a Theme that fits or suggests a new one, and a new one joins the list only when the Owner publishes the Lesson that carries it. The Themes that act as a safety check stay the Owner's fixed config.

## Notes
The Owner asked for this on 2026-12-22: a ready-made list assumes the lessons are known in advance. D-401 amends D-344, D-345 and D-349. D-344 chose a configured vocabulary over free tags because of search noise and keyword stuffing; the plan answers both.

## Out of scope
Merging or renaming Themes once Lessons use them (FU-866). Agents' `propose` (REP-0004), which gets these rules through the same core check.
