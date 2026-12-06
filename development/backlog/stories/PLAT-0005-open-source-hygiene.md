---
id: PLAT-0005
context: Platform
epic: PLAT
title: Open-source hygiene - disclosure policy and dependency updates
type: platform
wave: 2
branch: story/PLAT-0005-hygiene
model_tier: mid
paths:
  - SECURITY.md
  - .github/dependabot.yml
  - development/scripts/tests/hygiene/**
depends_on: [PLAT-0002]
decisions: [D-40, D-43, D-15, D-16, D-35]
blocked_by_oq: []
acceptance:
  - "Given the repo, when someone looks for how to report a vulnerability, then SECURITY.md says to use private vulnerability reporting, what is in scope, and the response-time goal"
  - "Given a week has passed, when Dependabot runs, then it opens update PRs for Cargo, npm and GitHub Actions that keep exact versions"
  - "Given a Dependabot PR, when it opens, then it goes through the gate and review like any other change and nothing merges automatically"
  - "HUMAN: private vulnerability reporting, secret scanning with push protection, and branch protection on main (PRs only, gate required, linear history, no force pushes), squash merging only with the PR title and description as the default message (default message already set 2026-12-06), and head branches deleted after merge (D-43) are on, recorded in PR notes"
  - "HUMAN (from PLAT-0002): the repo Actions policy requires actions pinned to a full-length commit SHA; fork pull request workflows need approval for all outside collaborators; `check` is the required status check on main; a CODEOWNERS file covers .github/** and development/scripts/** with review from code owners required, because the gate cannot protect its own files"
security:
  - "Given a dependency update PR, when its workflows run, then they have a read-only token and no secrets"
  - "Given a commit that contains something shaped like a secret, when it is pushed, then push protection blocks it"
  - "Given a vulnerability reported publicly in an issue, when the maintainer sees it, then SECURITY.md tells them how to move it to a private advisory"
tasks:
  - SECURITY.md
  - dependabot.yml with exact-version strategy for each ecosystem
  - a hygiene test that fails if dependabot.yml enables auto-merge or drops an ecosystem
---

## Intent
The public repo is easy to report problems to, stays up to date, and uses GitHub's own guards.

## Notes on D-47
The HUMAN repo-settings lines here become a committed settings file applied by INFRA-0004's bootstrap command. If PLAT-0005 lands first, Stephen applies them by hand once and INFRA-0004 takes them over.
