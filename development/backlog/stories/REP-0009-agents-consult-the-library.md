---
id: REP-0009
context: Platform
epic: REP
title: The story process consults the library and proposes Lessons
type: platform
wave: null   # after REP-0007, REP-0008, REP-0004 and OVT-0015, which opens propose on production (D-434); OVT-0015 joins depends_on once #509 puts it on main
branch: story/REP-0009-process
model_tier: mid
paths:
  - AGENTS.md
  - development/backlog/plans/TEMPLATE.md
  - development/review/plan-checklist.md
  - development/review/checklist.md
  - development/orchestrator.md
  - development/samples/repertoire/**
  - development/scripts/backlog-lint.py
  - development/scripts/tests/backlog-lint/**
depends_on: [REP-0007, REP-0008, REP-0004]
decisions: [D-346, D-347, D-350]
blocked_by_oq: []
acceptance:
  - "The plan template has a Lessons consulted section and AGENTS.md's survey step says how to search"
  - "The plan checklist and Reviewer checklist gain D-346's and D-350's items"
  - "AGENTS.md's PR notes section has Proposed lessons, with the shareable checklist linked"
  - "The orchestrator proposes merged stories' Proposed lessons with repertoire.propose"
  - "Given a plan without a Lessons consulted section after this lands, when backlog lint runs, then it reports it"
security:
  - "Given a plan whose step copies a command from a Lesson without its own reason, when plan-reviewed, then the checklist item makes it a BLOCKING finding"
tasks:
  - template and checklist edits; the lint rule; the orchestrator step
---

## Intent
Make consulting and contributing to the library a normal part of every story, cheaply, once the library is live.

## Out of scope
Other projects' process files; they adopt the same steps in their own repos.
