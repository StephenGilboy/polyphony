---
id: PLAT-0022
context: Platform
epic: PLAT
title: Plans check proportion and empty states, and a release lists every follow-up tied to it
status: done
type: platform
wave: 9
branch: story/PLAT-0022-release-checks-in-plans
model_tier: top
paths:
  - development/review/plan-checklist.md
  - development/backlog/plans/TEMPLATE.md
  - development/backlog/followups.md
  - development/scripts/backlog-lint.py
  - development/scripts/lib/number_ledger.py
  - development/scripts/numbers.sh
  - development/scripts/tests/backlog-lint/**
  - development/scripts/tests/numbers/**
  - development/runbooks/deploy.md
  - requirements/decisions/D-0371-a-follow-up-can-block-a-release.md
  - AGENTS.md
  - GLOSSARY.md
  - development/backlog/stories/PLAT-0022-release-checks-in-plans.md
  - development/backlog/plans/PLAT-0022.md
  - development/backlog/pr-notes/PLAT-0022.md
  - development/backlog/readiness.md
depends_on: [PLAT-0003, PLAT-0011, PLAT-0013, PLAT-0016, PLAT-0017, PLAT-0018, PLAT-0019, PLAT-0020, PLAT-0021]
decisions: [D-41, D-371]
blocked_by_oq: []
acceptance:
  - "Given a plan that adds a check, test suite or guard, when plan-reviewed, then the checklist asks what it protects today, and one that protects only something not yet built waits for it"
  - "Given a story that adds or changes something a visitor or the Owner reads, when plan-reviewed, then the checklist asks for an acceptance line for its first-run, empty state with the exact answer"
  - "Given a follow-up with a release field, when the backlog lint runs, then the field must name a story that exists"
  - "Given a release story's plan, when plan-reviewed, then its Release gate section names the generated listing of follow-ups tied to it, and the reviewer asks for any missing tag in that plan PR"
  - "Given a release story, when numbers.sh index followups --open --release <ID> runs, then it prints exactly the open follow-ups tied to it, and --release with no id prints every tied follow-up grouped by release"
  - "Given a release story's production approval, when the release step is reached, then the runbook stops it while any follow-up tied to the release is still open (closed or waived by Stephen passes)"
tasks:
  - plan checklist lines for proportion, empty states and the release gate
  - optional release field on follow-ups (D-371); backlog lint checks it names one story
  - numbers.sh index --release filter
  - release step in the production runbook
---

## Intent
The launch retrospective (Dec 17) found three process gaps: checks were built before what they protect (about ten a11y PRs before any page), a first-run empty state shipped untested (Tonic's unpublished Profile answered "The tool failed."), and a follow-up the launch needed (FU-480) wasn't on the launch plan's gate list, so production served 503. Stephen approved fixing all three before new work. This story puts proportion and empty-state questions into plan review, and ties follow-ups to the release they block so a release plan can't forget one.

## Notes
Retro recommendations 10, 12 and 15 (Story D of the rollout). LRN-0006, LRN-0055, LRN-0056. Proportion applies here too: checklist lines and a lint rule, not a new workflow.

## Out of scope
A hard block in the merge scripts or the deploy workflow (Owner paths); the plan says why a lint plus the release step is enough for now. Tagging existing open follow-ups with releases. Environment parity and the production dry run (PLAT-0020, PLAT-0021).
