---
id: PLAT-0004
context: Platform
epic: PLAT
title: Worktree and review-and-merge scripts
status: done
type: platform
wave: 3
branch: story/PLAT-0004-merge
model_tier: mid
paths:
  - development/scripts/new-worktree.sh
  - development/scripts/review-and-merge.sh
  - development/scripts/changed-scope.py
  - development/scripts/build-merge-message.py
  - development/scripts/tests/merge/**
  - development/orchestrator.md
  - development/scripts/lib/merge_rules.py
  - .gitignore
  - AGENTS.md
  - development/merge-message-template.md
  - development/scripts/tests/hygiene/hygiene-check.mjs
  - development/scripts/tests/hygiene/hygiene.test.sh
  - development/backlog/followups.md
  - development/backlog/stories/PLAT-0004-worktrees-and-merge.md
  - development/backlog/plans/PLAT-0004.md
  - development/backlog/pr-notes/PLAT-0004.md
depends_on: [PLAT-0002, PLAT-0003, PLAT-0005]
decisions: [D-21, D-20, D-41, D-43]
blocked_by_oq: []
acceptance:
  - "new-worktree.sh creates .worktrees/<branch> from main for a story id and refuses an unknown id"
  - "review-and-merge.sh refuses a branch whose changed files fall outside the story's paths, always allowing the story's own story file, plan and PR notes and follow-ups.md, and readiness.md when a story file changes and only its generated block differs"
  - "review-and-merge.sh refuses a story branch with no plan file, or whose plan's last Plan review is not APPROVE"
  - "review-and-merge.sh refuses a branch where a test or code commit comes before the commit that records the plan's APPROVE, while allowing a later CHANGES then APPROVE re-review"
  - "review-and-merge.sh uses the story's paths as frozen at the last commit before the first code commit that follows the latest APPROVE"
  - "review-and-merge.sh refuses a branch that changes requirements/ unless the repository owner, not the PR's author, has approved the PR's current head"
  - "review-and-merge.sh refuses when the PR's CI check is not green"
  - "review-and-merge.sh takes the story id from the PR title, agreeing with the changed plan file, and refuses a non-story PR"
  - "review-and-merge.sh refuses to run inside CI"
  - "review-and-merge.sh rebuilds the PR description from the story, the approved plan, the PR notes and the review verdicts (the plan's Plan review and the PR notes' Code review) in the PR template's layout, updates the PR, then squash-merges with that title and body, and never force-pushes"
  - "review-and-merge.sh refuses to merge when any required section of the message would be empty, naming the missing section"
  - "the built message's subject is <type>(<ID>): <story title> (#<PR>) and is at most 72 characters, shortening the title rather than dropping the id"
  - "orchestrator.md has a State section and a table of where state lives"
security:
  - "Given a branch that edits files outside its story's paths, when it is merged, then it is refused naming each file; a rename out of scope counts as an add"
  - "Given a branch that widens its own paths: after its first test or code commit, when it is merged, then the frozen scope applies and the extra files are refused"
  - "Given a changed path containing glob characters or differing from an allowed path only in case, when the scope is checked, then it is a violation, not a match"
  - "Given a PR title naming another story than the plan file it changes, or an unknown story, when it is merged, then it is refused"
  - "Given tests or code committed before the plan's APPROVE, a merge commit in the branch, or an ambiguous verdict line, when it is merged, then it is refused"
  - "Given a change to requirements/ reviewed by someone other than the owner, on an older head, or by the PR's author, when it is merged, then it is refused"
  - "Given a check run named check from another app, or a failing, pending or missing one, when it is merged, then it is refused; and the merge sends the head sha so a moved head is refused by GitHub"
  - "Given PR notes or a story holding a session link, an email address or a --- line, or a trailer that is not exactly Co-Authored-By, when the message is built, then it is refused"
  - "Given a PR title or note holding shell syntax, when the script runs, then it is passed only as data and never evaluated"
  - "Given the script run from a workflow, when it starts, then it refuses, and a workflow step naming it fails the hygiene check"
tasks:
  - new-worktree.sh
  - changed-scope.py (glob match of the diff against paths)
  - review-and-merge.sh using gh api for check status and the squash merge (merge_method=squash with commit_title and commit_message)
  - build-merge-message.py, tested against fixture stories, plans and PR notes
  - shell tests with a throwaway git repo
  - orchestrator.md first version
  - merge_rules.py, the pure order, CI, requirements and PR-state checks
  - the hygiene tripwire for review-and-merge, AGENTS.md and merge-message-template.md wording
---

## Intent
Merges happen one way, through a script that checks scope and CI, so no agent merges by hand.

## Interface
PR notes gain `## Why` and an optional `## Follow-ups`; the Reviewer appends `## Code review` to the PR notes. A plan's verdict line is `### Round <n>: <APPROVE|CHANGES|ESCALATE> (<date>)`, optionally with `top tier` or `mid tier`.
