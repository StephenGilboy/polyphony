---
id: ACC-0004
context: Platform
epic: ACC
title: Live sweeps - production's public pages, once a day
type: platform
wave: null   # after launch, not a release gate for Overture (D-380); see "When" in the plan
branch: story/ACC-0004-live-sweeps
model_tier: top
paths:
  - edge/packages/a11y-testkit/**
  - .github/workflows/a11y-sweep.yml
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
  - development/scripts/repo-settings/**
  - development/scripts/bootstrap/**
  - development/scripts/tests/repo-settings/**
  - development/scripts/tests/bootstrap/**
  - AGENTS.md
depends_on: [ACC-0003, OVT-0001, OVT-0002, OVT-0011, FUG-0010]
decisions: [D-121, D-123, D-126, D-354, D-380, D-413, D-427]
blocked_by_oq: []
acceptance:
  - "Given the daily sweep, when it runs against production, then it checks /, /chat, /oauth/grants, every page /llms.txt lists and every Post /posts lists, without signing in and without sending anything; it says that it covers discoverable pages only, says when a list was old or cut short, and fails when one is incomplete or can't be read"
  - "Given /oauth/grants, when the daily sweep opens it without submitting, then findings inside Cloudflare's widget are reported apart and don't fail the run, and finding no widget does"
  - "Given a page that isn't 200, has no content security policy, violates it, fails to load an asset of ours or calls another host, then each is a finding"
  - "Given no production host is set, then the run fails and names the variable"
  - "Given a failure, then the run is red and names the page, rule and selector"
security:
  - "Given the production sweep, then it only reads public pages: no Turnstile token, no chat turn, no send, no sign-in; and the browser reaches only the production host and Cloudflare's challenge host"
  - "Given a published Page that neither list names, then its address never reaches the run's log, also when a swept page links to it; and no finding holds an id, a class, a link's address, any other attribute or any text from a page"
  - "Given any run, a failed or crashed one included, then it uploads no artifact and writes no job summary, and of a page it prints only the path, the rule and the selector"
  - "Given the sweep, then it holds no credential of any kind"
  - "Given the sweep workflow, then its only trigger is the schedule, it has read permission only, and every action is pinned by commit SHA"
  - "Given the workflow policy, then the sweep fits D-126 with no widening at all"
tasks:
  - "PR 1: the testkit's checks take an opener, and the findings only a live site shows"
  - "PR 2: the page list, a11y-sweep.yml, the production host as a repository variable, and who reads the runs in AGENTS.md (Stephen merges, after one bootstrap run from the PR's branch)"
---

## Intent
Find accessibility faults that only show on the pages people really get: deployed config, the Owner's own words published after the last deploy, real headers, and anything added between the Worker and the browser.

## Notes
**Not to be built yet.** It waits for OVT-0002's PR 6 and FUG-0010's PR 4 on production, something published there, and the end of the pause FU-724 tracks.

Settled after plan review round 2. The repository's run logs are public, so for the builder:
- **Which Pages are swept.** Pages are discoverable by default (D-413, Stephen, 2026-12-23), so the sweep covers every published Page except those the Owner turned off, as far as `/llms.txt` lists them. Where the plan says "marked discoverable", read "not turned off".
- **Link addresses.** For an element with no id, axe builds its selector from attributes, the end of a link's `href` included. So the selector is our own, from tag names and positions. The test marks link addresses and every other attribute, as well as ids, classes and words.
- **A list that is "as of" some time** can name a Page that was turned off or unpublished a moment ago, for at most D-402's bounds. Sweeping it is accepted: that address was public until then. So the security line speaks of Pages the lists don't name.
- **The testkit's other output** (`axe-report.json`, screenshots, a finding's `message`, a thrown error's text) can quote a page. The sweep prints none of it.

## Out of scope
Real screen readers against deployed pages (ACC-0003 runs locally built pages). Staging, and holding a release.
