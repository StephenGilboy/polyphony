---
id: ACC-0004
context: Platform
epic: ACC
title: Live sweeps - the testkit against staging before promotion, and production daily
type: platform
wave: null   # after OPS-0003 and OVT-0007
branch: story/ACC-0004-live-sweeps
model_tier: top
paths:
  - development/live/**
  - development/scripts/tests/live/**
  - edge/packages/a11y-testkit/**
  - .github/workflows/a11y-sweep.yml
depends_on: [ACC-0002, OPS-0003, OVT-0007]
decisions: [D-121, D-123, D-46, D-47, D-117]
blocked_by_oq: []
acceptance:
  - "Given a deploy to staging, when the live checks run, then the testkit runs against every registered page on staging through Access, with the deployed headers and CSP, and a failure blocks promotion to production and names the page and rule"
  - "Given staging's chat and send card, when the live check runs, then Turnstile's widget (test keys) is inside the axe run, so a Turnstile change that breaks our page shows up before production"
  - "Given the daily sweep, when it runs against production, then it checks every public page and every published Post and Note page listed in the feed, without signing in and without sending anything"
  - "Given a daily sweep failure, then one issue is opened or updated with the page, rule and a link to the run, and a later green sweep closes it"
security:
  - "Given the production sweep, then it only reads public pages: no Turnstile token, no chat turn, no send, no sign-in"
  - "Given the staging run, then it uses the CI service token through Access like OPS-0003, and no token appears in the report"
  - "Given the sweep workflow, then only the scheduled job on main holds issues write, and every action is pinned by commit SHA"
tasks:
  - "plug the testkit into OPS-0003's live-check hook"
  - "a11y-sweep.yml daily schedule against production, feed-driven page list"
  - "issue upkeep shared with ACC-0003"
---

## Intent
Prove the pages as people actually get them, with real headers, real CSP and content published after the last deploy, and catch any regression the day it appears.

## Out of scope
Real screen readers against deployed pages (ACC-0003 runs locally built pages).
