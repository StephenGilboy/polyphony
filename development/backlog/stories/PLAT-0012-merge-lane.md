---
id: PLAT-0012
context: Platform
epic: PLAT
title: One merge lane - a steward merges labelled PRs in order and keeps main green
status: done
type: platform
wave: 8
branch: story/PLAT-0012-merge-lane
model_tier: mid
paths:
  - development/scripts/merge-lane.sh
  - development/scripts/lib/merge_lane.py
  - development/scripts/tests/merge-lane/**
  - development/scripts/review-and-merge.sh
  - development/scripts/tests/merge/merge.test.sh
  - development/runbooks/README.md
  - requirements/decisions.md
  - development/runbooks/merge-lane.md
  - development/orchestrator.md
  - AGENTS.md
  - development/backlog/followups.md
  - development/backlog/stories/PLAT-0012-merge-lane.md
  - development/backlog/plans/PLAT-0012.md
  - development/backlog/pr-notes/PLAT-0012.md
  - development/backlog/readiness.md
depends_on: [PLAT-0003, PLAT-0004, CAD-0002, CTR-0005, FER-0001, FER-0002, FER-0004, INFRA-0001, INFRA-0004, INFRA-0006, OPS-0003, PLAT-0008, PLAT-0010]
decisions: [D-20, D-41, D-43, D-172, D-310, D-311, D-312, D-313, D-314]
blocked_by_oq: []
acceptance:
  - "Given several PRs labelled merge-ready, when the lane runs, then it merges them one at a time through review-and-merge.sh, oldest first, and a stacked PR never before the PR it sits on"
  - "Given a labelled PR that review-and-merge.sh refuses, when the lane runs, then the PR gets merge-blocked, the label merge-ready comes off, and one comment quotes the script's refusal; the lane goes on to the next PR"
  - "Given a labelled PR that no longer merges cleanly onto main, when the lane runs, then it is marked merge-blocked with the conflicting files named, and the lane never resolves a conflict outside generated files by itself"
  - "Given a labelled PR that changes requirements/ or a deploy path, when the lane runs, then it does not merge it and lists it for the Owner instead"
  - "Given the lane merged PRs, when it ends, then it prints the main commit after each merge, and the next run stops while main's check on its tip is red (the steward's re-run and revert are in the runbook)"
  - "Given the lane runs twice at the same time, then only one merges and the other stops at once"
  - "Given a lock older than 30 minutes, when the lane runs with --break-stale-lock, then it takes the lock; without the flag it stops"
  - "Given main's check finished red, when the lane runs, then it merges nothing and says main is red"
  - "Given a brief GitHub error while merging, when the lane runs, then the PR keeps merge-ready and is listed to retry"
  - "Given a stacked PR whose base is no longer an open PR, or that still carries its merged base's commits, when the lane runs, then it is sent back to rebase"
  - "Given a labelled PR that is not a story PR (a revert, plan, backlog-only or Dependabot), when the lane runs, then it is listed for the steward and never passed to the merge script"
security:
  - "Given anyone who can add a label (including an agent using the Owner's token), when they label a requirements/ or deploy PR merge-ready, then the lane still refuses it: a label is a queue signal, never the Owner's approval"
  - "Given a workflow run (CI, Actions), when it tries to run the lane, then the lane refuses, as review-and-merge.sh already does"
  - "Given a PR pushed to after the lane judged its files, when the lane merges it, then review-and-merge.sh refuses because the head moved"
  - "Given a lane that lost its lock to another, when it reaches its next merge, then it stops and leaves the other's lock in place"
tasks:
  - pure core lib/merge_lane.py - verdicts, owner paths, stale lock, red main, refusal kinds, comment text
  - merge-lane.sh - red-main stop, lock, labels made by the lane, queue from fetched heads, merge pinned with --expect-head
  - review-and-merge.sh --expect-head
  - runbook, AGENTS.md, orchestrator.md, D-310..D-314
---

## Intent
Today any thread that finishes a review can merge, so merges arrive in bursts (eight in five minutes on Dec 10 at 19:44 UTC, each starting a full `check` on `main`), stacked PRs depend on someone remembering the order, and nobody owns `main` going red. Give merging one owner: reviewers label a PR `merge-ready`, and one steward merges labelled PRs in order through `review-and-merge.sh`, hands back the ones that won't merge, and fixes or reverts quickly when `main` breaks. Keep it as cheap as the repo's scale: a script does the routine work, and an agent steps in only for conflicts and a red `main`.

## Notes
**What the numbers say (Dec 10).** From Dec 7 to the change on Dec 10, 81 PRs merged; `main` went red 3 times, all from flakes and none from two PRs clashing. The "branch up to date" rule cost about 19% of PR check minutes and serialized merges, so Stephen turned it off on Dec 10 (thread "Measure dropping the up-to-date gate", LRN-0031). This story keeps the speed that bought and adds the ordering and ownership it lost.

**Proposed decisions** (numbers D-310..314; the plan writes them into `requirements/decisions.md`, which makes the plan PR Stephen's to merge, D-20):
- D-310 One merge lane. Story PRs reach `main` only through the steward. A reviewer that returns APPROVE adds `merge-ready`; it does not merge. Stephen can still merge anything in the GitHub UI.
- D-311 Merge first, then verify. The lane does not test PRs together before merging; it watches `main` after each run and reverts by PR when a merge broke it. Testing batches first (bors style) waits for a trigger: `main` red from two PRs clashing twice in 14 days, or more than about 30 merges a day.
- D-312 Script plus agent, no merging from Actions. `merge-lane.sh` does the sweep; an agent session (a scheduled trigger, or the thread that plans and merges) runs it and handles conflicts and red `main`. A GitHub Actions workflow does not merge, because `review-and-merge.sh` refuses CI on purpose (merging is a person's act) and a merging workflow would need a write token in CI.
- D-313 A label is never approval. Agents act with Stephen's token (D-172), so a label added "by StephenGilboy" can't prove he added it. PRs that change `requirements/` or a deploy path get `needs-owner`, go on his checklist, and he merges them in the GitHub UI.
- D-314 One lane at a time. The lane takes a lock (for example a short-lived ref or an open "lane" issue) and a second run stops at once.

**Why not a full merge queue now.** GitHub's merge queue needs an organisation-owned repo, and the repo stays personal. A DIY bors queue (batch the labelled PRs onto a temporary branch from `main`, run the gate once, then merge, and bisect on failure) can't fast-forward `main` here anyway: both rulesets require a PR and have no bypass actors, and adding one for an agent token would weaken `main`. It would also need a new trigger in `check.yml`, which FU-293 and `gate.test.sh` guard. Its value is catching two PRs that each pass but break together, which has not happened yet. The design above leaves room to add it: the batch would be built and tested in the steward's own session (the full gate, as agents already run it), then merged PR by PR in the same order.

**Order with PLAT-0011.** This story goes first (Stephen said go on Dec 10; PLAT-0011 is not started). A single lane that merges one PR at a time is what makes PLAT-0011's numbering at merge safe, so PLAT-0011 builds on the lane.

**Also for the plan:** whether `main`'s `check` should cancel superseded runs during a burst (it saves minutes but drops per-commit results the steward would bisect with; `deploy.yml` doesn't wait for `check`); how a stack is detected (a PR's base branch is another open PR's head); what the lane does with a draft PR that carries the label (refuse).

## Out of scope
A GitHub merge queue or moving the repo to an organisation. Testing batches before merging (D-311's trigger). Changing what `review-and-merge.sh` checks. Resolving real code conflicts by itself: the PR's own thread does that.
