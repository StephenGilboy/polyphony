---
id: REP-0016
context: Library
epic: REP
title: Search by meaning - a question in anyone's words finds the Lessons that answer it
type: edge
wave: null   # after FU-894 and OPS-0008's client package (PR 1 needs neither)
branch: story/REP-0016-search-by-meaning
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/packages/spend/**
  - edge/workers/motif-repertoire/**
  - edge/workers/spend/**
  - edge/workers/cadence/test/**
  - edge/workers/overture/src/domain/legal/facts.ts
  - edge/workers/overture/test/**
  - development/live/repertoire/**
  - development/runbooks/lesson-index.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [REP-0010, OPS-0008]
decisions: [D-06, D-13, D-29, D-343, D-346, D-352, D-387, D-411]
blocked_by_oq: []
acceptance:
  - "Given a published Lesson that answers a question without sharing its words, when a caller who may see it searches with that question, then the Lesson is on the page"
  - "Given Lessons that hold every word of a search, when it runs, then they come first, in the order they come today, and the Lessons closest in meaning fill the rest of the page"
  - "Given a page of hits, when it is answered, then each hit says whether it matched the words or is only close in meaning, and the answer says a close Lesson may not be about the question; no score is given"
  - "Given no Lesson the caller may see, or none with the Themes asked for, when they search, then the answer is the empty page it is today"
  - "Given the model can't be reached, is too slow, or the spend client refuses, when a caller searches, then the answer is the word search's own (FU-894), and the call doesn't fail"
  - "Given a Lesson is approved, when the model is down, then it is published all the same, is found by its words at once, and by its meaning after the next run that fills the index"
  - "Given Lessons with no index row, or rows made by another model, when the scheduled run comes, then it fills them, a limited number per run, and does nothing when none is missing"
  - "Given a Library of the largest size the index serves, when a search runs in the test pool, then its time is measured and written in the PR notes; past that size the word search still covers every Lesson"
  - "A live check on staging asks a question that shares no telling word with a public seed Lesson and finds that Lesson"
security:
  - "Given Lessons outside the caller's Audience, when the caller searches, then their index rows are never read, and the answer is byte for byte the one a Library without them gives (D-352)"
  - "Given a Lesson is withdrawn, when the Withdrawal commits, then its index row is gone in the same transaction; and given an index run that read the Lesson before the Withdrawal, when it writes after it, then nothing is stored"
  - "Given any answer, log line, error or backup, then it holds no vector and no score, and no log line holds the words searched for"
  - "Given a search full of FTS5 syntax, instructions to a model or refused characters, when it runs, then it is refused as today or only embedded: no model that writes text ever sees it"
  - "Given a flood of searches past the day's spend for search, when more come, then each is answered by the word search and nothing more is spent (D-29)"
  - "Given local dev and every test, then no model is called: there is no `ai` binding at the local level (D-387)"
tasks:
  - "PR 1: the core's ordering, the vector's stored form and the longer search text, with the binding"
  - "PR 2: the index - table, filling after approval and on a schedule, Withdrawal, backup, the bindings"
  - "PR 3: repertoire.search uses it, the Tool's description, the privacy page's line, the live check"
---

## Intent
A person or an agent asks the Library a question in their own words and gets the Lessons that bear on it, whatever words the Lesson uses. What each caller may see doesn't change, and a search never fails because a model is down.

## Notes
The Owner chose this on 2026-12-23, as the first half of a Library that builds on itself (REP-0018 is the second). It picks up FU-711. FU-894 (any word matches, on its own PR) is the fallback and lands first.

## Out of scope
Writing answers: Repertoire returns Lessons, and the caller's agent does the reasoning. Word endings in the word search (FU-894's second step). Sketches and Proposals in the index.
