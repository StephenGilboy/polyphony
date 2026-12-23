---
id: PLAT-0011
context: Platform
epic: PLAT
title: One file per decision and follow-up, numbers claimed from a ledger and checked at merge
status: done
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
  - development/scripts/tests/backlog-lint/**
  - development/backlog/followups.md
  - development/backlog/followups/**
  - development/orchestrator.md
  - AGENTS.md
  - development/backlog/STORY-TEMPLATE.md
  - development/backlog/stories/PLAT-0011-numbers-at-merge.md
  - development/backlog/plans/PLAT-0011.md
  - development/backlog/pr-notes/PLAT-0011.md
  - development/backlog/readiness.md
  - requirements/decisions.md
  - requirements/decisions/**
  - development/scripts/numbers.sh
  - development/scripts/lib/number_ledger.py
  - development/scripts/tests/numbers/**
  - development/scripts/changed-scope.py
  - development/scripts/owner-name-check.mjs
  - development/scripts/affected.py
  - development/scripts/tests/runbook-check/runbook-check.test.sh
  - development/scripts/tests/owner-name-check/**
  - development/scripts/tests/affected/**
  - edge/packages/a11y-testkit/src/announcements.ts
  - edge/packages/a11y-testkit/src/browser/sound.ts
  - development/runbooks/merge-lane.md
  - CONTRIBUTING.md
depends_on: [PLAT-0003, PLAT-0004, PLAT-0010, PLAT-0012, PLAT-0014, PLAT-0008, INFRA-0001, INFRA-0003, INFRA-0004, INFRA-0006, CTR-0005, CAD-0002, FER-0002, OPS-0003]
decisions: [D-20, D-41, D-43]
blocked_by_oq: []
acceptance:
  - "Given a story that needs a new follow-up, when its author runs numbers.sh claim FU, then it gets a number no other claim or file has, and the file it adds under that number merges unchanged"
  - "Given two threads that claim a follow-up number at the same moment, then they get different numbers, and both PRs merge in either order with no conflict and no change"
  - "Given a PR that adds a decision and a follow-up that cites it, then both carry their final numbers from the first commit, so nothing is rewritten"
  - "Given the decisions and follow-ups already on main, then each is its own file with the same number and text, file names sort in number order, and numbers.sh index prints them in order"
  - "Given a PR that adds a ### D- entry to decisions.md or a row to followups.md, when the lint runs, then it fails and names the file to add instead"
  - "Given an open PR that added rows to the old files before the migration, when its author merges main and runs numbers.sh carry, then its entries become files with the same numbers"
security:
  - "Given a PR that adds a decision or follow-up file whose number is already on main, or above the floor and not claimed in the ledger for its key, when the merge script runs, then it refuses rather than reuse or skip a number"
  - "Given a ledger comment by anyone but the owner's login, then no claim counts it"
  - "Given no ledger issue, or two, when a thread claims a number or the merge script runs, then it refuses and says why"
tasks:
  - numbers.py core and numbers.sh (make-ledger, claim, index, split, carry) with tests (PR 1)
  - migrate the existing entries in one generated commit; move every reader to the new layout; PROPOSED decision (PR 2, Stephen merges)
  - check claims in review-and-merge.sh and merge_rules.py; runbook steps for floors and carry (PR 3, Stephen merges)
---

## Intent
Parallel threads keep colliding on D- and FU- numbers, and reserving blocks by hand is slow and error-prone (INFRA-0007 had to renumber after PLAT-0010 took its block). Stephen approved one file per decision and per follow-up on Dec 9. Let a PR add one file per entry under a number it claims from a ledger when it writes the file, and let the merge script refuse a number that wasn't claimed or is already taken, so threads never reserve or clash on numbers again (the approved plan says why claims are made at write time rather than at merge).

## Notes
- Another agent project solved the same problem this way; the idea came in through the "adopt lessons" work on Dec 10.
- The plan adds `requirements/decisions.md` and `requirements/decisions/**` to `paths:` when it is written; they are left out until then because almost every story lists `decisions.md`, so listing it here would make the overlap lint order PLAT-0011 after every story in flight. `requirements/` changes still need Stephen's merge (D-20), so this story's migration PR is his to merge. Keep the migration commit generated and separate from the script change so it reviews quickly.
- Until this lands, threads keep reserving blocks; the plan should say how in-flight PRs with block numbers carry over.
- Split into a chain if the plan passes the ~400-line budget: likely the script change first, then the migration.

## Out of scope
Changing what a decision or follow-up says. Open questions (`OQ-nn`), which rarely clash, unless the plan finds it cheap to include them.
