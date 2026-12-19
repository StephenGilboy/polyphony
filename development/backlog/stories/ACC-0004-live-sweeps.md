---
id: ACC-0004
context: Platform
epic: ACC
title: Live sweeps - the testkit against staging before promotion, and production daily
type: platform
wave: null   # after ACC-0003, OPS-0003 and OVT-0001 (D-129: new a11y work waits for Overture); after launch, not a release gate for Overture (D-380)
branch: story/ACC-0004-live-sweeps
model_tier: top
paths:
  - development/live/**
  - development/scripts/tests/live/**
  - edge/packages/a11y-testkit/**
  - .github/workflows/a11y-sweep.yml
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
depends_on: [ACC-0003, OPS-0003, OVT-0001]
decisions: [D-121, D-123, D-126, D-46, D-47, D-117]
blocked_by_oq: []
acceptance:
  - "Given a deploy to staging, when the live checks run, then the testkit runs against every registered page deployed on staging through Access, with the deployed headers and CSP, and a failure blocks promotion to production and names the page and rule"
  - "Given whichever of staging's chat, send card and Fermata's /authorize page are deployed, when the live check runs, then Turnstile's widget (test keys) is inside the axe run, so a Turnstile change that breaks our page shows up before production"
  - "Given the daily sweep, when it runs against production, then it checks every public page that is live and, once Fugue is live, every published Post and Note page listed in the feed, without signing in and without sending anything; with no page live yet it passes on an empty list"
  - "Given no Overture page deployed yet, then the hook is proven against a fixture page deployed to staging for the test and removed after"
  - "Given a daily sweep failure, then one issue is opened or updated with the page, rule and a link to the run, and a later green sweep closes it"
security:
  - "Given the production sweep, then it only reads public pages: no Turnstile token, no chat turn, no send, no sign-in"
  - "Given the staging run, then it uses the CI service token through Access like OPS-0003, and no token appears in the report"
  - "Given the sweep workflow, then only the scheduled job on main holds issues write, and every action is pinned by commit SHA"
  - "Given the workflow policy, then the sweep's schedule and issues write fit D-126 as ACC-0003 left it, with no further widening"
tasks:
  - "plug the testkit into OPS-0003's live-check hook"
  - "a11y-sweep.yml daily schedule against production, feed-driven page list"
  - "issue upkeep shared with ACC-0003"
---

## Intent
Prove the pages as people actually get them, with real headers, real CSP and content published after the last deploy, and catch any regression the day it appears.

## Notes
ACC-0003 widens the workflow policy first; this story's plan starts from its policy tests.

## Out of scope
Real screen readers against deployed pages (ACC-0003 runs locally built pages).
