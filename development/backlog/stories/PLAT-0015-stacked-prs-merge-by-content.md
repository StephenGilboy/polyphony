---
id: PLAT-0015
context: Platform
epic: PLAT
title: The merge lane takes a caught-up stacked PR when its content is exactly what was reviewed
status: done
type: platform
wave: 9
branch: story/PLAT-0015-stacked-prs-merge-by-content
model_tier: top
paths:
  - development/scripts/review-and-merge.sh
  - development/scripts/merge-lane.sh
  - development/scripts/lib/merge_rules.py
  - development/scripts/lib/merge_lane.py
  - development/scripts/lib/stack_check.py
  - development/scripts/build-merge-message.py
  - development/scripts/tests/merge/**
  - development/scripts/tests/merge-lane/**
  - development/runbooks/merge-lane.md
  - development/merge-message-template.md
  - development/review/checklist.md
  - development/review/risk-paths.toml
  - development/backlog/stories/PLAT-0015-stacked-prs-merge-by-content.md
  - development/backlog/plans/PLAT-0015.md
  - development/backlog/pr-notes/PLAT-0015.md
  - development/backlog/readiness.md
depends_on: [PLAT-0004, PLAT-0011, PLAT-0012, PLAT-0014]
decisions: [D-20, D-41, D-172, D-310, D-313, D-361]
blocked_by_oq: []
acceptance:
  - "Given a stacked PR whose base PR squash-merged, and whose branch merged the base's final head and then main, when the lane runs, then it merges the PR without the Owner, provided its tree equals main plus exactly the change the Code review approved"
  - "Given a caught-up stacked PR whose tree differs from main plus the approved change by any file, when the lane runs, then it refuses with the files that differ and asks for a review of the head"
  - "Given a stacked PR whose branch carries commits from a branch that is not a merged PR's final head, when the lane runs, then it refuses and asks the builder to catch up with the base's final head"
  - "Given a stacked PR whose base PR has not merged yet, when the lane runs, then it waits, as today"
  - "Given a stacked PR accepted by the content check, when it merges, then the squash message names the base PR, its final head, its squash commit on main and the tree that was checked"
  - "Given a stacked PR that also changes an Owner path, when the lane runs, then it still goes to the Owner (the content check never replaces D-313)"
  - "Given a stack of three PRs where the first two squash-merged, when the third is caught up past both squashes, then the content check uses the second PR as its base"
security:
  - "Given a builder who adds a line during a catch-up merge, when the lane runs, then the tree differs from main plus the approved change and the PR is refused"
  - "Given a branch that merges a commit claiming to be a base PR's head but isn't the head GitHub recorded at its merge, when the lane runs, then it refuses"
  - "Given a base PR squashed from a head other than the one the branch merged, when the lane runs, then it refuses"
  - "Given a reviewed head that does not contain a later push to the base branch, when the PR is caught up, then the base's later change stays and nothing is reverted; if the two conflict, the PR is refused"
  - "Given main <- B <- B2 <- C with B merged and B2 not, when C is caught up past B (linearly or by merges), then the lane refuses, because C's reviewed base B2 is not on main"
  - "Given a stacked PR whose Code review APPROVE names no reviewed base, or a base that is not an ancestor of the approved commit, when the lane runs, then the content check does not accept it"
  - "Given a 'base <sha>' written anywhere other than the reviewer's verdict commit, then it is ignored"
  - "Given a force-pushed branch, then nothing changes: force-push stays blocked for agents and the lane still pins the merge to the head it judged"
tasks:
  - pure stack check (base head, squash, tree comparison) with property tests
  - review-and-merge.sh uses it for the commit walk, the scope check and the message
  - merge-lane.sh replaces the blanket rebase verdict with the check
  - runbook and decision
---

## Intent
Stories are built as chains of small PRs, each stacked on the one before, and every PR merges by squash. Once a base squashes, the next PR carries the base's original commits, and today the lane refuses that history shape, so Stephen got a by-hand merge card for most stacked PRs (13 of the 15 that needed him for nothing else, Dec 13 to 15). Let the lane judge content instead of history: a caught-up stacked PR merges when what it puts on `main` is exactly what the Code review approved. Review must not get weaker.

## Notes
**Baseline (Dec 13 00:00 to Dec 15 03:00):** 65 PRs merged, 28 stacked. 10 stacked PRs needed Stephen's word for stacked history alone, 3 for stacked history plus another refusal. Write-up and the finder script are in the project's private lessons folder (`three-changes-measure/`), not the repo.

**Metric:** stacked PRs needing the Owner's word for history alone, per stacked PR that needs him for nothing else. Target 0. The gate stories (PLAT-0016, PLAT-0017) can't move it.

**What builders do today, by hand:** merge the base's final head, `git merge -s ours` the base's squash commit (same tree), merge `main`, then check that the diff against `main` is exactly the PR's own files. The check should be exactly that, done by the script.

## Out of scope
Rebasing or force-pushing (blocked for agents and stays blocked). Accepting a stacked PR that needs the Owner for another reason. Testing batches of PRs before merging (D-311's trigger).
