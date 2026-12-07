---
id: ACC-0003
context: Platform
epic: ACC
title: Real screen readers on hosted runners - VoiceOver and NVDA, nightly and on page changes
type: platform
wave: null   # after ACC-0002
branch: story/ACC-0003-real-screen-readers
model_tier: top
paths:
  - edge/packages/a11y-testkit/**
  - edge/package.json
  - edge/pnpm-lock.yaml
  - .github/workflows/screen-readers.yml
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
depends_on: [ACC-0002, INFRA-0004]
decisions: [D-121, D-122, D-123, D-125, D-126, D-15, D-40]
blocked_by_oq: []
acceptance:
  - "Given the screen-readers workflow, when it runs, then VoiceOver on a hosted macOS runner and NVDA on a hosted Windows runner, driven by Guidepup, walk each registered page by heading, landmark and Tab, and run the chat and form scenarios from ACC-0002"
  - "Given each run, then the spoken transcript per page and scenario is saved as an artifact in a stable, diffable text form"
  - "Given a pull request that changes a page, a view, the chat, a form or the testkit, then the workflow runs and reports as a check that doesn't block merging"
  - "Given the nightly run on main fails, then one issue titled for the failing scenario is opened, or updated if it is already open, with a link to the run and the transcript; a later green run closes it"
  - "Given the same scenario on both screen readers and the virtual one, then each asserts the same normalised expectations (role and name of each stop, and the order and count of announcements), not exact wording, so a real difference shows as a failure on one"
  - "Given a pull request run, then it also uploads ACC-0001's screenshots and axe report from target/a11y/ as an artifact for the Reviewer"
  - "Given a run that fails for a reason outside our pages (the screen reader didn't start, the runner image changed), then it retries once and reports the cause separately from page failures"
security:
  - "Given a pull request from a fork, when the workflow runs, then it has a read-only token and no secrets, and it cannot open or edit issues"
  - "Given the nightly job, then only it holds issues write, it runs only on main from the schedule, and it never checks out or runs pull request code"
  - "Given the runners, then the workflow changes no system setting beyond what Guidepup's setup action needs for the screen reader, and every action is pinned by commit SHA"
  - "Given the workflow policy after this story, then it allows schedule, the named macOS and Windows images, upload-artifact and Guidepup's setup action, and issues write only on a scheduled job on main, exactly as D-126 says, and its tests refuse each of these anywhere else"
  - "Given a transcript, then it holds only what the pages say, which is public; no token or secret is ever in the page under test"
tasks:
  - "screen-readers.yml: macOS and Windows jobs, path filter for pull requests, nightly schedule"
  - "Guidepup drivers in the testkit reusing ACC-0002's scenarios"
  - "transcript artifact and the issue upkeep step"
---

## Intent
Spend free hosted minutes where they find problems nothing else does: hear the pages and the chat through the two screen readers most people use on desktop, every night and on every page change, and keep what was said so a reviewer can judge it.

## Notes
- Public repositories get hosted macOS and Windows runners at no cost; confirm current terms at plan time.
- Guidepup supports VoiceOver on macOS and NVDA on Windows and has a setup action for hosted runners; confirm current versions and supported runner images at plan time.

## Out of scope
JAWS, TalkBack and mobile VoiceOver (not automatable on hosted runners today; the agent and human passes in D-125 cover what they can).
