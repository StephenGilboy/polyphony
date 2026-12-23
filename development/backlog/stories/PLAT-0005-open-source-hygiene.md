---
id: PLAT-0005
context: Platform
epic: PLAT
title: Open-source hygiene - disclosure policy and dependency updates
status: done
type: platform
wave: 2
branch: story/PLAT-0005-hygiene
model_tier: mid
paths:
  - SECURITY.md
  - .github/dependabot.yml
  - .github/CODEOWNERS
  - development/scripts/tests/hygiene/**
depends_on: [PLAT-0002]
decisions: [D-40, D-43, D-15, D-16, D-35, D-47]
blocked_by_oq: []
acceptance:
  - "Given the repo, when someone looks for how to report a vulnerability, then SECURITY.md says to use private vulnerability reporting, what is in scope, and the response-time goal"
  - "Given a week has passed, when Dependabot runs, then it opens update PRs for Cargo, npm, the Rust toolchain and GitHub Actions that keep exact versions, and the gate fails if an ecosystem or a tracked lockfile is left out"
  - "Given a Dependabot PR, when it opens, then it goes through the gate and review like any other change and nothing merges automatically"
  - "Given a GitHub Actions or pnpm update PR, then the gate stays red until a reviewer adds the new action SHA to the workflow policy or matches packageManager in the same PR"
  - "Given CODEOWNERS, then the gate fails unless the last matching rule for the gate's own files under .github/** and development/scripts/** names an owner, or if it uses a pattern the check does not support"
  - "HUMAN: the repo settings in the PR notes' checklist table are applied and recorded (private vulnerability reporting when public, Dependabot alerts and security updates, no Dependabot secrets, secret scanning and push protection, the main ruleset, squash only, Allow auto-merge off, auto-delete head branches, select actions only with full-length SHA required, read-only workflow permissions, Actions cannot approve PRs, fork PR approval); INFRA-0004's settings file takes them over (D-47)"
  - "HUMAN: required code-owner review on main is on or off as Stephen decides, recorded in PR notes; no test depends on the answer"
security:
  - "Given a dependency update PR, when its workflows run, then they have a read-only token and no secrets, and the gate fails if any job a pull request triggers asks for write permissions, an environment or a secret, if any workflow uses a trigger outside the allowed set (pull_request, push to main, workflow_dispatch, schedule), or if dependabot.yml declares a registry"
  - "HUMAN: Given a commit with a secret-shaped string of a supported pattern, when Stephen pushes it once from a scratch branch, then push protection blocks it, recorded in PR notes; the gate's gitleaks step stays the automated check"
  - "Given a vulnerability reported publicly in an issue, when the maintainer sees it, then SECURITY.md tells them how to move it to a private advisory"
  - "Given a change that adds merge automation to any workflow step (gh pr merge, an auto-merge, approve or merge API call, a merge or approve action, a local or docker action), when the gate runs, then it fails; this is a tripwire backed by the repo settings and the workflow policy's action allowlist, and a push-to-main workflow may still hold write permissions and environments"
  - "Given a dependabot.yml change that allows external code execution, adds a registry, an ignore or allow rule, a zero PR limit, an unknown key or a cooldown under 7 days, when the gate runs, then it fails"
tasks:
  - "SECURITY.md"
  - "dependabot.yml for cargo, npm, rust-toolchain and github-actions, weekly, 7-day cooldown, a versioning strategy that moves exact pins (cargo auto, npm increase), block style"
  - "CODEOWNERS for .github/** and development/scripts/**"
  - "a hygiene check and suite (development/scripts/tests/hygiene/) over dependabot.yml, every workflow, CODEOWNERS and SECURITY.md"
  - "PR notes with the HUMAN settings checklist table"
---

## Intent
The public repo is easy to report problems to, stays up to date, and uses GitHub's own guards.

## Notes on D-47
The HUMAN repo-settings lines here become a committed settings file applied by INFRA-0004's bootstrap command. If PLAT-0005 lands first, Stephen applies them by hand once and INFRA-0004 takes them over. The checklist lives in `development/backlog/pr-notes/PLAT-0005.md` as a table of GitHub setting names and values.
