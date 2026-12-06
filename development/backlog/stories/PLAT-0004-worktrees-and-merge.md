---
id: PLAT-0004
context: Platform
epic: PLAT
title: Worktree and review-and-merge scripts
type: platform
wave: 3
branch: story/PLAT-0004-merge
model_tier: mid
paths:
  - development/scripts/new-worktree.sh
  - development/scripts/review-and-merge.sh
  - development/scripts/changed-scope.py
  - development/scripts/tests/merge/**
  - development/orchestrator.md
depends_on: [PLAT-0002, PLAT-0003]
decisions: [D-21, D-20, D-41]
blocked_by_oq: []
acceptance:
  - "new-worktree.sh creates .worktrees/<branch> from main for a story id and refuses an unknown id"
  - "review-and-merge.sh refuses a branch whose changed files fall outside the story's paths, always allowing the story's own story file, plan and PR notes"
  - "review-and-merge.sh refuses a story branch with no plan file, or whose plan's last Plan review is not APPROVE"
  - "review-and-merge.sh refuses a branch where a test or code commit comes before the commit that records the plan's APPROVE"
  - "review-and-merge.sh refuses a branch that changes requirements/ unless Stephen has approved the PR"
  - "review-and-merge.sh refuses when the PR's CI check is not green"
  - "review-and-merge.sh merges with --no-ff and never force-pushes"
  - "orchestrator.md has a State section and a table of where state lives"
tasks:
  - new-worktree.sh
  - changed-scope.py (glob match of the diff against paths)
  - review-and-merge.sh using gh api for check status
  - shell tests with a throwaway git repo
  - orchestrator.md first version
---

## Intent
Merges happen one way, through a script that checks scope and CI, so no agent merges by hand.
