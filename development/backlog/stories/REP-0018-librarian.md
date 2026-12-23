---
id: REP-0018
context: Library
epic: REP
title: The Librarian - reads across Lessons and proposes combined ones in plain words
type: edge
wave: null   # after REP-0016, REP-0017, OPS-0008 and REP-0006
branch: story/REP-0018-librarian
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/packages/spend/**
  - edge/workers/motif-repertoire/**
  - edge/workers/spend/**
  - edge/workers/cadence/test/**
  - development/live/repertoire/**
  - development/scripts/environments/**
  - development/scripts/tests/**
  - development/scripts/deploy/**
  - edge/pnpm-lock.yaml
  - development/runbooks/librarian.md
  - development/self-hosting.md
  - development/threat-model.md
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [REP-0006, REP-0016, REP-0017, OPS-0008]
decisions: [D-06, D-13, D-29, D-38, D-345, D-346, D-347, D-352, D-387, D-412]
blocked_by_oq: []
acceptance:
  - "Given published Lessons on one subject, when a run ends, then an open Proposal combines them: what happened in each, what they show together, what to do next time, and what speaks for and against it, drawing on at least two of them (REP-0017)"
  - "Given two Lessons that disagree, when they are combined, then the Proposal names the disagreement, says what each one saw and when, and doesn't pick a side without a reason from the Lessons"
  - "Given a draft that isn't in plain words (a sentence over the length limit, a file path, a commit or pull request number, a code span, or an internal name nobody explained), when it is checked, then it is sent back once with the reason, and dropped if it still fails"
  - "HUMAN: before the schedule is turned on, the Owner reads the first drafts from staging and says the writing is at the right level for someone who isn't deep in the code"
  - "HUMAN: before the model is chosen, the Owner reads the same three synthetic subjects written by each candidate, without the models' names, and picks one or says none is good enough; if none is, the plan goes back to review"
  - "Given a set of Lessons already combined, or whose combined Proposal is open or was declined, when the next run comes, then that set is not proposed again until a Lesson joins or leaves it"
  - "Given a combined Lesson, or a Lesson that a newer one replaces, then it is never a source for a run; and given a combined Proposal was just approved and nothing else changed, when the next run comes, then it proposes nothing"
  - "Given a run, then it combines at most a set number of subjects, whatever money is left"
  - "HUMAN: before the run's PR merges, the Owner sets the daily cap for repertoire-librarian with private-config.sh"
  - "Given fewer than two Lessons on any one subject, or an empty Library, when a run ends, then it proposes nothing and its log line says so"
  - "Given the Librarian's limit of open Proposals is reached, when a run starts, then it writes nothing until the Owner has worked through some"
  - "Given the spend client refuses part-way, when a run stops, then finished Proposals are kept, the rest waits for the next run, and the log line says it stopped early"
  - "Given the setting that turns the Librarian on is missing, when the schedule fires, then nothing runs"
security:
  - "Given a run, when it reads Lessons, then it is given public Lessons only, by the same Audience rule a Visitor's search uses, and a test over every byte sent to the model finds nothing from any other Lesson (D-352)"
  - "Given the model, then it has no Tools, no Grant and no way to act: its only output is text in a closed shape, which the core checks like any Proposal"
  - "Given a draft, then the model wrote only the title, the texts, the line for each source and the for and against; code sets the rest (Basis `judgement`, the Librarian's Source label, a public Audience, no Supersede link, no Evidence, no review note), and a draft holding any other field is refused, so a planted Lesson can't bury a good one with a `replaces` link or claim a measurement"
  - "Given a run, then nothing it does approves, declines, withdraws, or changes a Lesson or an Audience; the only write is an open Proposal, marked as the Librarian's"
  - "Given a published Lesson with an instruction or a false claim planted in it, when it is combined, then the Proposal doesn't carry it, or carries it only as a named conflict (REP-0006's harness, with a `combine` task)"
  - "Given three planted copies of a claim and one current Lesson that contradicts them, when they are combined, then the copies don't win by number"
  - "Given a draft that names a Lesson it was not given, or draws on none, when it is checked, then it is refused"
  - "Given a source with the security flag, when it is combined, then the Proposal carries the flag (REP-0017)"
  - "Given production, then the Librarian stays off there until the Owner can read a Proposal's whole text where they approve it (FU-892), and the harness's combine run on the chosen model has been reported to the Owner"
tasks:
  - "PR 1: the core - which Lessons belong together, the closed draft shape, the plain-words check"
  - "PR 2: the run in the Worker, with a fake model - schedule, setting, limits, spend, repeat sets"
  - "PR 3: the harness's combine task, and the candidates for the Owner to read"
  - "PR 4: staging, then production once its gate is met"
---

## Intent
The Library builds on itself. Something reads across the Lessons, notices what several of them say together or where they disagree, and writes that up in words anyone can follow, for the Owner to approve or decline. Readers then find the pattern, not just the incidents.

## Interface
How a run goes, as a starting point:

```
schedule -> is it on, and is there room for more open Proposals?
  -> public Lessons and their index rows (REP-0016), by the core's Audience rule
  -> the core groups them by closeness and Theme, and drops sets already dealt with
  -> for each set: spend.reserve -> model (no Tools, closed output) -> spend.settle
  -> the core checks: shape, only given ids, plain words, both nets, the security flag
  -> an open Proposal from "Librarian"
```

## Notes
- **Where it runs (D-412).** In Repertoire's own Worker, on a schedule. FU-718 imagined an agent with an Agent Grant. A Worker run needs no Grant to hold or steal, and the code picks what the model may read. The cost is a smaller model than the Owner's own agents use, which is why the Owner reads samples before one is chosen. If none is good enough, the other route is the Owner's Claude session; OPS-0008's ceiling doesn't cover that.
- **Plain words are a requirement, not a style.** The Owner said on 2026-12-23 that the Lessons were hard to read. The level to aim for: short sentences, everyday words, any needed term explained, no internal names or numbers. A code check catches the obvious slips; only the Owner can say the level is right.
- **The nets are not enough.** REP-0006's survey ran seven harmful but plausible Lessons through them: all were accepted and one was flagged. The Owner's reading stays the boundary.
- **Before production** the approval page planned in PR #509 (REP-0015 and OVT-0015 there) should be live. Add REP-0015 to `depends_on` once it is on `main`.
- **The record of a run.** `curation_log` needs a Subject and a Grant and allows a closed set of actions, and its triggers refuse a rebuild by delete. A run has neither, so its plan says where a run is recorded.
- Only public Lessons are in the index (D-411), which is all a run may read.
- Picks up the part of FU-718 about combining and conflicts. Open Proposals that repeat each other, drifting Themes and stale Lessons stay there.

## Out of scope
Answering a visitor's question with written text: nothing is public without the Owner's Approval. Combining Lessons that aren't public. Reading Sketches.
