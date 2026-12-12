---
id: PLAT-0011
context: Platform
epic: PLAT
title: One file per decision and follow-up, numbered by the merge script
type: platform
wave: 8
branch: story/PLAT-0011-numbers-at-merge
model_tier: mid
paths:
  - development/scripts/review-and-merge.sh
  - development/scripts/build-merge-message.py
  - development/scripts/lib/merge_rules.py
  - development/scripts/backlog-lint.py
  - development/scripts/tests/merge/**
  - development/scripts/tests/backlog/**
  - development/backlog/followups.md
  - development/backlog/followups/**
  - development/orchestrator.md
  - AGENTS.md
  - development/backlog/STORY-TEMPLATE.md
  - development/backlog/stories/PLAT-0011-numbers-at-merge.md
  - development/backlog/plans/PLAT-0011.md
  - development/backlog/pr-notes/PLAT-0011.md
  - development/backlog/readiness.md
depends_on: [PLAT-0003, PLAT-0004, PLAT-0010, PLAT-0012, PLAT-0014, PLAT-0008, INFRA-0001, INFRA-0003, INFRA-0004, INFRA-0006, CTR-0005, CAD-0002, FER-0002, OPS-0003]
decisions: [D-20, D-41, D-43]
blocked_by_oq: []
acceptance:
  - "Given a story PR that adds a pending decision or follow-up file named by story and slug, when it merges, then the merge script gives it the next free number and the squash commit carries the numbered file"
  - "Given two PRs that each add a pending follow-up, when they merge one after the other, then they get different numbers and neither PR had to change"
  - "Given a pending file that cites another pending file in the same PR, when it merges, then the citation is rewritten to the new number"
  - "Given the decisions and follow-ups already on main, then each is its own file with the same number and text, and a generated index lists them in order"
  - "Given a PR that edits the generated index by hand, when the lint runs, then it fails and says to regenerate it"
security:
  - "Given a pending file whose name claims a number, when the merge script runs, then it refuses rather than reuse or skip a number"
tasks:
  - survey how decisions.md and followups.md are cited today (stories, plans, code comments, the lint)
  - pick the file layout and the pending-name form; migrate the existing entries in one generated commit
  - number pending files in review-and-merge.sh before it builds the squash message; regenerate the indexes
  - lint rules for the indexes and pending names; retire number blocks in AGENTS.md and orchestrator.md
---

## Intent
Parallel threads keep colliding on D- and FU- numbers, and reserving blocks by hand is slow and error-prone (INFRA-0007 had to renumber after PLAT-0010 took its block). Stephen approved one file per decision and per follow-up on Dec 9. Let a PR add a pending file named by its story and a slug, and let the merge script give it the next free number when it merges, so threads never reserve or clash on numbers again.

## Notes
- Another agent project solved the same problem this way; the idea came in through the "adopt lessons" work on Dec 10.
- The plan adds `requirements/decisions.md` and `requirements/decisions/**` to `paths:` when it is written; they are left out until then because almost every story lists `decisions.md`, so listing it here would make the overlap lint order PLAT-0011 after every story in flight. `requirements/` changes still need Stephen's merge (D-20), so this story's migration PR is his to merge. Keep the migration commit generated and separate from the script change so it reviews quickly.
- Until this lands, threads keep reserving blocks; the plan should say how in-flight PRs with block numbers carry over.
- Split into a chain if the plan passes the ~400-line budget: likely the script change first, then the migration.

## Out of scope
Changing what a decision or follow-up says. Open questions (`OQ-nn`), which rarely clash, unless the plan finds it cheap to include them.
