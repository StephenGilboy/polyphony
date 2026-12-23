---
id: REP-0017
context: Library
epic: REP
title: Combined Lessons - one Lesson that draws on several and says what each one adds
type: domain
wave: null   # after REP-0014; before the Librarian (REP-0018)
branch: story/REP-0017-combined-lessons
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/**
  - development/live/repertoire/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [REP-0014]
decisions: [D-344, D-345, D-346, D-347, D-352, D-412]
blocked_by_oq: []
acceptance:
  - "Given a Proposal that draws on two or more published Lessons, when it is imported, then it holds each one's id with one line on what that Lesson adds, and what speaks for and against the advice"
  - "Given a combined Lesson, when it is read, then each Lesson it draws on is shown with its id, its Source label taken from the Lesson itself, and its line"
  - "Given a combined Lesson on a search page, then the hit says how many Lessons it draws on that this caller may see"
  - "Given a Lesson that some combined Lessons draw on, when the Owner withdraws it or narrows its Audience, then the answer names those combined Lessons and the open Proposals that draw on it, and says that a published one stays as it is, and may repeat what was just removed, until the Owner withdraws or narrows it"
  - "Given a combined Lesson that draws on a withdrawn or superseded Lesson, when it is read, then it says so beside that Lesson"
  - "Given every Lesson and Proposal stored before this story, when read, then it is accepted unchanged and its answer has no new empty parts"
security:
  - "Given a combined Proposal whose Audience is wider than that of any Lesson it draws on, when it is approved or later widened, then it is refused and the answer names the Lesson; widening that Lesson first is the only way (D-352)"
  - "Given a combined Lesson that draws on a Lesson its reader may not see, because that one was narrowed later, when it is read, then that Lesson's id, Source label and line are left out, and nothing says one is missing, the count on a search page included"
  - "Given a Proposal that draws on a Lesson with the security flag, when it is classified, then it is flagged too and needs the Owner's separate tick, whatever its own words are (D-346)"
  - "Given an instruction, a private term or a credential shape in a line or in the for and against, or split between them, when imported, then the same nets refuse it as in the Lesson's other text"
  - "Given a Proposal that draws on a missing, withdrawn or repeated id, or on a Lesson narrowed since it was proposed to less than the Proposal's Audience, when it is approved, then it is refused and the answer names the entry"
tasks:
  - "PR 1: the core's shape and rules, with the binding"
  - "PR 2: storage, the forms and answers, Withdrawal's and narrowing's list, the live check"
---

## Intent
The Library can hold what several Lessons say together: what each project or incident saw, what the pattern is, what the advice costs and buys. A reader can follow it back to the Lessons it came from, and the Owner approves it like any other.

## Interface
A starting point, not a contract. Three optional fields on a Lesson:

| Field | Rule |
| --- | --- |
| `draws_on` | two to twelve entries: a published Lesson id and one plain-text line, at most 200 characters |
| `speaks_for` | plain text, at most 300 characters |
| `speaks_against` | plain text, at most 300 characters |

A Lesson with `draws_on` has both of the others. Drawing on a Lesson doesn't supersede it: a combined Lesson that also replaces one says so with a Supersede link.

## Notes
- Picks up FU-719, which let the Owner confirm an Audience wider than a source's. This story refuses it instead: text drawn from a hidden Lesson shows what that Lesson says, and the Owner can widen the Lesson itself first.
- A Withdrawal deletes the source's own text. It can't know whether a combined Lesson repeats the part that had to go, so it names the combined ones and the Owner decides.
- The forms get longer. FU-892 (Claude Code shows three lines of a form) and the approval page planned with FER-0013 decide where the Owner reads them.

## Out of scope
Writing combined Lessons (REP-0018). Until then the Owner can import one written by hand.
