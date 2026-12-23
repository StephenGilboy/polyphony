---
id: ACC-0005
context: Site
epic: ACC
title: /accessibility - what we aim for, how it is tested, and how to report a problem
type: edge
wave: null   # after OVT-0001
branch: story/ACC-0005-accessibility-page
model_tier: mid
paths:
  - edge/workers/overture/**
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - development/scripts/tests/environments/**
  - development/scripts/infra/lib/zone-assert.mjs
  - development/scripts/tests/infra/**
  - development/scripts/tests/live/**
  - development/live/**
depends_on: [ACC-0001, OVT-0001, OVT-0002, OVT-0011]
decisions: [D-120, D-121, D-123, D-125, D-80, D-86, D-88, D-260, D-378, D-380, D-427]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /accessibility, then it says which pages it speaks for, the standard we aim for (D-120), what is tested, when and on what, in plain words; the known gaps, chosen by the plan's rule; links to the public nightly runs, saying that the list shows when they last ran; and how to report a problem as a new issue on the public repository, saying that it needs a GitHub account and is public"
  - "Given a request with Accept text/markdown or for /accessibility.md, then the Markdown twin says the same, built from the same page model"
  - "the page's facts (standard, choices above the floor, layers of testing) come from one domain constant that a test checks against D-120's list, so the page can't drift from the decision; and tests hold the nightly claim to the workflow, its step and its pause, each gap to a follow-up that is still open, and the plain text claim to the routes"
  - "every Overture page links to /accessibility from the footer, in the same place (3.2.6)"
  - "Given no repository is set, then the page has no report link and no link to the runs, and says so"
  - "the page passes the a11y testkit like every other page"
security:
  - "Given the page, then it holds no email address, and it tells the reader that a report is public before they follow the link; once Antiphon's contact inbox is live the report goes through Antiphon like any other Message (FU-195)"
  - "Given a request to /accessibility with a crafted Host header, then no URL on the page comes from a request header"
tasks:
  - "one PR: the facts constant, page model, HTML and Markdown, registry entry, footer link, and the tests that keep it true (Stephen merges)"
  - "route rows in staging and production, with the ones zone-assert.mjs lacks (FU-191)"
---

## Intent
Tell visitors honestly what we aim for and how we check it, and give anyone who hits a barrier an easy way to say so, as directly as the site allows today.

## Notes
- The layout, A or B on the design board, is Stephen's to pick. The plan assumes B, known gaps first; A changes only the order.
- Built after OVT-0002's PR 1 (the repository placeholder) and OVT-0011's PR 5.
- From plan review round 3: `HTML_ROUTES` is kept by hand, so take the pages for the plain text test from the router's own kinds if that is easy.

## Out of scope
The Accessibility Category in Antiphon's Vocabulary (FU-195, Owner config).
