---
id: PLAT-0014
context: Platform
epic: PLAT
title: Review evidence a tool made - a risk map, weakened tests, tests that fail before and pass after, and what reviewers could not check
type: security
wave: 9
branch: story/PLAT-0014-review-evidence
model_tier: top
paths:
  - .github/workflows/review-map.yml
  - .github/pull_request_template.md
  - development/scripts/review-map.py
  - development/scripts/lib/review_map/**
  - development/scripts/tests/review-map/**
  - development/review/risk-paths.toml
  - development/review/checklist.md
  - development/review/plan-checklist.md
  - development/scripts/build-merge-message.py
  - development/scripts/lib/merge_rules.py
  - development/scripts/tests/merge/**
  - development/merge-message-template.md
  - AGENTS.md
  - GLOSSARY.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/epics/PLAT.md
  - development/backlog/stories/PLAT-0014-review-evidence.md
  - development/backlog/plans/PLAT-0014.md
  - development/backlog/pr-notes/PLAT-0014.md
  - development/backlog/readiness.md
  - development/backlog/stories/PLAT-0011-numbers-at-merge.md
depends_on: [PLAT-0010, PLAT-0012, OPS-0009]
decisions: [D-20, D-41, D-43, D-172, D-205, D-270, D-310]
blocked_by_oq: []
acceptance:
  - "Given a pull request, when its review map is made, then every changed file is placed in a risk tier by path rules read from the base commit, and the map lists the highest tier first with each rule's reason"
  - "Given a pull request from this repository, when the review map job runs, then one comment on the pull request holds the map and is edited in place on every push, never added to"
  - "Given a diff that deletes a test, adds a skip, ignore or only marker, removes assertions from a test file or adds a lint allow, when the map is made, then each one is listed under Weakened tests with its file and line"
  - "Given a diff that adds a skip, ignore or only marker to a test, when the review map job runs, then the job fails, naming each marker"
  - "Given a pull request whose added or changed tests can be run alone, when the proof job runs them on the base commit's code and on the head, then the map reports for each test file whether it failed before and passed after, and says plainly when a test passed before (it proves nothing new) or could not be built before"
  - "Given a test file the proof job can't separate from its code (a Rust test inside a source file, a shell suite), when the map is made, then it says that test was not proved, rather than leaving it out"
  - "Given a code review verdict, when the merge message is built, then it refuses a review with no Not checked list, and the squash message carries that list"
security:
  - "Given a pull request that edits the review map's script or its path rules, when the map is made, then the base commit's copy of both is used, so a change can't pick the rules it is judged by"
  - "Given a pull request from a fork, when the review map runs, then it gets no write token and no secret, and writes the map to the job summary only"
  - "Given head code run by the proof job, when it runs, then that job holds a read-only token and no secret, and the job that edits the comment runs no code from the head"
  - "Given text from the pull request (file names, diff lines, test output), when it is put in the comment, then it is escaped so it can't form links, mentions, HTML or a fake section of the map"
tasks:
  - See the approved plan, development/backlog/plans/PLAT-0014.md.
---

## Intent
Agent-written pull requests are hard for the Owner to follow when he isn't in the code every day, and the only story of a change is the agent's own narration. Put a small amount of evidence that a tool made, not the agent, at the top of every pull request: which hunks are risky and should be read first, which tests were deleted or loosened, which new tests fail without the change and pass with it, and what the agent reviewers could not check. The Owner should be able to decide where to spend his attention in a minute, and trust that the evidence wasn't written by the thing it is judging.

## Interface
One edited comment per pull request, `Review map`, with four parts: Read first (files by risk tier, with reasons), Weakened tests, Before and after (per test file: failed before, passes now / passed before / not proved, why), Not checked by reviewers (copied from the PR notes' last code review).

## Notes
- Every tool runs from the base commit, as PLAT-0010's `affected.py` does (D-270).
- `merge_lane.py`'s `OWNER_PATHS` is the seed for the top tier; keep one list or make one read the other.
- CI must stay fast: the map is one quick job; the proof job runs only the changed test files and runs beside `check`, not before it.

## Out of scope
Mutation testing, generated diagrams and call graphs, a reading-order tour written by an agent, and an "explain it back" quiz for the Owner. Each may come later as its own follow-up once the cheap parts have been used for a while.
