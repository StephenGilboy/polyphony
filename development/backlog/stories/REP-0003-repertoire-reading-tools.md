---
id: REP-0003
context: Library
epic: REP
title: Repertoire Worker - reading Tools over published Lessons, the Scope policy rows and full-text search
type: edge
wave: null   # after REP-0002 and CTR-0005
branch: story/REP-0003-reading-tools
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - crates/counterpoint/**
  - edge/packages/counterpoint/**
depends_on: [REP-0002, CTR-0005, MOT-0001]
decisions: [D-10, D-38, D-343, D-344, D-345, D-346, D-349, D-352]
blocked_by_oq: []
acceptance:
  - "Counterpoint's Scope policy lists repertoire:read as Public read, repertoire:join as Public write (not in the chat model Scope set) and repertoire:shelf, repertoire:propose and repertoire:curate as Private write"
  - "Given words and optional Themes, when repertoire.search is called, then published Lessons are ranked by D1 full-text search and returned with id, title, Applies when, Basis, age and state"
  - "Given a Lesson id, when repertoire.read is called, then the whole Lesson is returned as structured content with the Library framing line, the content licence and the Source line"
  - "Given a superseded or withdrawn Lesson, when read or found, then its state and pointers are shown and a withdrawn one has no text"
  - "repertoire.themes lists the configured Theme vocabulary"
  - "The chat model Scope set holds repertoire:read and nothing else of Repertoire's, repertoire:join included"
security:
  - "Given group, person and owner Lessons, when a caller outside their Audience searches or reads, then nothing matches and a read answers exactly as a missing id (B24)"
  - "Given a public Lesson superseded by a group or owner Lesson, when a caller outside that Audience reads it, then no hidden id appears in the answer"
  - "Given a Proposal or Sketch in storage, when any repertoire:read Tool is called, then it is never returned or matched by search (B24)"
  - "Given a search string with FTS5 operators or quotes, when searched, then it is treated as words and never as query syntax"
  - "Given unsigned, expired, wrong-audience or tampered Scope claims, when any Tool is called, then it is refused (B3)"
  - "Given a Lesson's text, when the Tool manifest and descriptions are built, then no Lesson text appears in them"
tasks:
  - Worker from Echo's template; D1 schema for Lessons with an FTS5 table over published text only
  - the three reading Tools; Scope policy rows; synthetic sample Lessons for tests
---

## Intent
Any Visitor's agent can find and read the Owner's published Lessons, framed as records, and nothing unpublished can leak out of the reading path.

## Out of scope
Shelves, Proposals and curation (REP-0004, REP-0005). Deploying (REP-0007).
