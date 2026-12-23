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
  - development/scripts/environments/**
  - development/scripts/tests/**
  - development/scripts/deploy/**
  - edge/pnpm-lock.yaml
  - development/runbooks/lesson-index.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [REP-0010, OPS-0008]
decisions: [D-06, D-13, D-29, D-343, D-346, D-352, D-387, D-411]
blocked_by_oq: []
acceptance:
  - "Given a published Lesson that answers a question without sharing its words, when a caller who may see it searches with that question, then the Lesson is on the page"
  - "Given Lessons that hold every word of a search, when it runs, then they come first, in the order they come today, and the Lessons closest in meaning fill the rest of the page"
  - "Given a public Lesson that isn't in the index yet, when a caller searches, then the page is the word search's own (FU-894) and meaning only fills places it leaves empty, so no search finds less than it would without the index"
  - "Given a public Lesson the model answered unusably once, when a caller searches, then it still counts as not in the index yet, and the next scheduled run tries it again"
  - "Given a public Lesson the model fails on every time, even when it is the only one left, then after five runs it is found by words only; and given the model is down for everyone, then nothing is counted"
  - "Given a Lesson that is found by words only (not public, past the most the index compares, or refused by the model again and again), when a caller who may see it searches, then its word hits take turns on the page with the hits by meaning, however many other Lessons match the words better"
  - "Given a page of hits, when it is answered, then each hit says whether it matched the words or is only close in meaning, and the answer says a close Lesson may not be about the question; no score is given"
  - "Given no Lesson the caller may see, or none with the Themes asked for, when they search, then the answer is the empty page it is today"
  - "Given the model or the spend counter can't be reached, is too slow, or refuses, when a caller searches, then the answer is the word search's own (FU-894) inside one fixed deadline, and the call doesn't fail"
  - "Given a Lesson is approved, when the model is down, then it is published all the same, is found by its words at once, and by its meaning after the next run that fills the index"
  - "Given Lessons with no index row, or rows made by another model, when the scheduled run comes, then it fills them, a limited number per run, replaces an older model's row, lets no failing Lesson hold up the others, and does nothing when none is missing"
  - "Given a Library of the largest size the index serves, when a search runs in the test pool, then its time is measured and written in the PR notes; past that size the word search still covers every Lesson"
  - "Given at least 24 synthetic public Lessons on staging, in groups close in subject, and 20 questions that share no telling word with their answers, when the chosen model is tried, then the right Lesson is first among the hits by meaning for at least 14 and in the first three for at least 17; until then search by meaning stays off in production"
  - "A live check on staging asks one of those questions and needs its Lesson first among the hits by meaning"
  - "HUMAN: before the index's PR merges, the Owner sets the daily cap for repertoire-search with private-config.sh, which checks everything first and lists every gap at once"
security:
  - "Given Lessons outside the caller's Audience, when the caller searches, then nothing about them is read from the index, which the query's plan shows too, and the answer is byte for byte the one a Library without them gives (D-352)"
  - "Given a published Lesson that isn't public, then its text is never sent to a model and it has no index row"
  - "Given a Lesson is withdrawn or narrowed, when that commits, then its index row is gone in the same transaction; and given an index run that read the Lesson before, when it writes after, then nothing is stored"
  - "Given a Lesson narrowed between the comparison and the reading of its Record, then it is left out of the page"
  - "Given any answer, log line, error or backup, then it holds no vector and no score, and no log line holds the words searched for"
  - "Given a search full of FTS5 syntax, instructions to a model or refused characters, when it runs, then it is refused as today or only embedded: no model that writes text ever sees it"
  - "Given a flood of searches past the day's spend for search, when more come, then each is answered by the word search and nothing more is spent, because no model is called before the spend counter has said yes (D-29)"
  - "Given local dev and every test, then no model is called: there is no `ai` binding at the local level (D-387)"
tasks:
  - "PR 1: the core's ordering, the vector's stored form, with the binding"
  - "PR 2: the index - table, filling after approval and on a schedule, Withdrawal, backup, the bindings"
  - "PR 3: repertoire.search uses it on staging - the page, the deadline, the longer search text and the Tool's description, the 20 questions"
  - "PR 4: production and the privacy page's line, once the 20 questions pass"
---

## Intent
A person or an agent asks the Library a question in their own words and gets the Lessons that bear on it, whatever words the Lesson uses. What each caller may see doesn't change, and a search never fails because a model is down.

## Notes
The Owner chose this on 2026-12-23, as the first half of a Library that builds on itself (REP-0018 is the second). It picks up FU-711. FU-894 (the closest Lessons by words, PR #529) is the fallback and lands first.

## Out of scope
Writing answers: Repertoire returns Lessons, and the caller's agent does the reasoning. Word endings in the word search (FU-894's second step). Sketches and Proposals in the index, and Lessons that aren't public (FU-920).
