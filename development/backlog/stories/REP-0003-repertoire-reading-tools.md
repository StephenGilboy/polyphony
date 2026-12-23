---
id: REP-0003
context: Library
epic: REP
title: Repertoire Worker - reading Tools over published Lessons, the Scope policy rows and full-text search
status: done
type: edge
wave: null   # after REP-0002 and CTR-0005
branch: story/REP-0003-reading-tools
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - crates/counterpoint/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/**
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/fermata/test/**
  - edge/workers/cadence/test/**
  - development/live/fermata/scenarios.mjs
  - development/scripts/deploy/held.json
  - development/scripts/tests/deploy/**
  - edge/pnpm-lock.yaml
  - edge/workers/overture/src/domain/legal/facts.ts
depends_on: [REP-0002, CTR-0005, MOT-0001]
decisions: [D-10, D-38, D-343, D-344, D-345, D-346, D-349, D-352]
blocked_by_oq: []
acceptance:
  - "Counterpoint's Scope policy lists repertoire:read as Public read, repertoire:join as Public write (not in the chat model Scope set) and repertoire:shelf, repertoire:propose and repertoire:curate as Private write"
  - "Given words and optional Themes, when repertoire.search is called, then published Lessons the caller may see are ranked by D1 full-text search, Themes filtering before the page is cut, and returned with id, title, Applies when, Basis, age and state; a withdrawn Lesson is never a search hit"
  - "Given a Lesson id, when repertoire.read is called, then the whole Lesson is returned as structured content with the Library framing line, the content licence and the Source line"
  - "Given a superseded or withdrawn Lesson, when read or found, then its state and pointers are shown and a withdrawn one has no text"
  - "repertoire.themes lists the configured Theme vocabulary"
  - "The chat model Scope set holds repertoire:read and nothing else of Repertoire's, repertoire:join included"
  - "Given a Library with nothing published, when repertoire.search is called, then the answer is exactly the Library framing line and the licence line with no Lessons"
  - "Given a Library with nothing published, when repertoire.read is called with any id, then the answer is the same bytes as for a missing id"
  - "Given a config with a Theme vocabulary and no Lessons, when repertoire.themes is called, then it lists the vocabulary (the live check where the empty state is served is REP-0007's)"
security:
  - "Given group, person and owner Lessons, when a caller outside their Audience searches or reads, then nothing matches and a read answers exactly as a missing id (B24)"
  - "Given a public Lesson superseded by a group or owner Lesson, when a caller outside that Audience reads it, then no hidden id appears in the answer"
  - "Given a Proposal or Sketch in storage, when any repertoire:read Tool is called, then it is never returned or matched by search (B24)"
  - "Given a search string with FTS5 operators or quotes, when searched, then it is treated as words and never as query syntax"
  - "Given unsigned, expired, wrong-audience or tampered Scope claims, when any Tool is called, then it is refused (B3)"
  - "Given a Lesson's text, when the Tool manifest and descriptions are built, then no Lesson text appears in them"
  - "Given hidden Lessons that match a search, when the chat or a Visitor without Groups searches, then the page is the same Lessons in the same order as if they didn't exist"
  - "Given hidden Lessons that link to a visible Lesson, when it is read or found, then the answer is byte-identical to the one without them, the link caps included"
  - "Given a viewer, owner or audience argument to any Tool, or a claim named owner, when called, then the Viewer still comes only from verified claims and the Worker's own OWNER_SUBJECT_ID, and a missing, malformed or unfilled Owner value answers unavailable (FU-789)"
tasks:
  - "PR 1 - Repertoire's Scope rows in Counterpoint and every test that pins the Public set or live-Motif lists"
  - "PR 2 - search_words, index_row, CallerWire and search_scope, framed_lessons/framed_lookup in repertoire-core and the binding"
  - "PR 3 - the Worker (template + Fugue's async pipeline), themes and read, D1 lessons/links/lesson_themes and two FTS5 tables, storeRecord replacing a Lesson's rows, held.json"
  - "PR 4 - search with the Audience prefilter before LIMIT, and the security set"
---

## Intent
Any Visitor's agent can find and read the Owner's published Lessons, framed as records, and nothing unpublished can leak out of the reading path.

## Out of scope
Shelves, Proposals and curation (REP-0004, REP-0005). Deploying (REP-0007).
