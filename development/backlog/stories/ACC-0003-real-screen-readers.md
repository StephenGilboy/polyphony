---
id: ACC-0003
context: Platform
epic: ACC
title: Real screen readers on hosted runners - VoiceOver and NVDA, nightly and on page changes
status: done
type: platform
wave: null   # after ACC-0002
branch: story/ACC-0003-real-screen-readers
model_tier: top
paths:
  - edge/packages/a11y-testkit/**
  - edge/package.json
  - edge/pnpm-lock.yaml
  - edge/pnpm-workspace.yaml
  - .github/workflows/screen-readers.yml
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
  - .github/workflows/screen-readers-nightly.yml
  - .github/workflows/check.yml
  - .github/zizmor.yml
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/gate/gate.test.sh
  - requirements/decisions.md
  - development/backlog/followups.md
depends_on: [ACC-0002, INFRA-0004]
decisions: [D-121, D-122, D-123, D-125, D-126, D-127, D-128, D-15, D-40]
blocked_by_oq: []
acceptance:
  - "Given the screen-readers workflow, when it runs, then VoiceOver with Playwright's pinned WebKit on macos-26 and NVDA with the image's Chrome on windows-2025, driven by Guidepup, walk each registered page (today the testkit's fixture site; each Worker joins with a screen-readers script) by heading, landmark and Tab, and run the chat and form scenarios from ACC-0002"
  - "Given each run, then the spoken transcript per page and scenario is saved as an artifact in a stable, diffable text form"
  - "Given a pull request that changes a page, a view, the chat, a form or the testkit, then the workflow runs and reports as a check that doesn't block merging"
  - "Given the nightly run on main fails, then one issue titled for the failing scenario is opened, or updated if it is already open, with a link to the run and the transcript; a later green run closes it; an issue is ours only if github-actions[bot] opened it with the scenario's marker; a failure outside our pages has its own issue and opens or closes no page issue"
  - "Given the same scenario on both screen readers and the virtual one, then each asserts the same normalised expectations (role and name of each stop, and the order and count of announcements), not exact wording, so a real difference shows as a failure on one; VoiceOver, which exposes only its last spoken phrase, counts a phrase said twice in a row as once, so that repeat is held by NVDA and the virtual reader. The expectations are read from the page's accessibility tree; the virtual reader runs the same walks in the gate; timing (once a second) stays in the gate"
  - "Given a pull request run, then it also uploads ACC-0001's screenshots and axe report from target/a11y/ as an artifact for the Reviewer"
  - "Given a run that fails for a reason outside our pages (the screen reader didn't start, the runner image changed), then it retries once and reports the cause separately from page failures"
security:
  - "Given a pull request from a fork, when the workflow runs, then it has a read-only token and no secrets, and it cannot open or edit issues"
  - "Given the nightly job, then only the report job in screen-readers-nightly.yml, a workflow whose only trigger is schedule, holds issues write, with the main-only if:; it downloads no artifact and runs no pull request code"
  - "Given the runners, then the workflow changes no system setting beyond what @guidepup/setup 0.30.0's setup --ci and install need, run from the lockfile; the policy pins every run: line to the testkit's script; every action is pinned by commit SHA"
  - "Given the workflow policy after this story, then it allows schedule only in a schedule-only workflow, macos-26 and windows-2025 only in the two screen-reader workflows, actions/upload-artifact at its reviewed SHA except in a job with an environment, and issues write only on a main-guarded job in a schedule-only workflow, as D-126 and D-128 say; its tests refuse each of these anywhere else, and refuse guidepup/setup-action"
  - "Given a transcript, then it holds only what the pages say, which is public; no token or secret is ever in the page under test; a transcript holding a credential shape is not written and fails the run"
  - "Given a pull request run, when it uploads, then the artifact holds only transcripts, run.json and results.json (or the gate's screenshots and axe reports), never a workspace, node_modules or .git"
  - "Given an open issue with a screen-reader title written by a person, when the nightly report runs, then it is neither commented on nor closed"
tasks:
  - "Policy and settings: schedule-only workflows, the two runner labels, upload-artifact, issues write on the main-guarded report job (Approach 1)"
  - "A reader driver in the testkit: voiceover, nvda and virtual, with retries and outside causes (Approach 2)"
  - "Expectations from the accessibility tree, normalise and compareStops (Approach 3)"
  - "Walks, form and chat scenarios with the two stream listeners (Approach 4)"
  - "Transcripts, results and outputs (Approach 5, 6)"
  - "screen-readers.sh, screen-readers.yml and screen-readers-nightly.yml (Approach 7 to 9)"
  - "Issue upkeep: planIssues and issues.mjs (Approach 10)"
  - "check.yml uploads the gate's screenshots and axe reports on pull requests (Approach 11)"
  - "The testkit's own screen-readers script: the clean fixture site and five defect fixtures (Approach 12)"
---

## Intent
Spend free hosted minutes where they find problems nothing else does: hear the pages and the chat through the two screen readers most people use on desktop, every night and on every page change, and keep what was said so a reviewer can judge it.

## Notes
- Standard GitHub-hosted runners are free in public repositories (GitHub billing docs, read 2026-12-08).
- Guidepup 0.41.0 drives VoiceOver on macOS 26 and NVDA 2026.3.2; its setup action is retired, so `@guidepup/setup` 0.30.0 runs from the lockfile (D-128). Runner images: `macos-26` (20261130.0538.1, macOS 26.7.2) and `windows-2025` (Windows2025-VS2026 20261129.326.1, Chrome 158). See the plan's Research table.

## Out of scope
JAWS, TalkBack and mobile VoiceOver (not automatable on hosted runners today; the agent and human passes in D-125 cover what they can).
