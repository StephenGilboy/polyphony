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
depends_on: [ACC-0001, OVT-0001]
decisions: [D-120, D-121, D-125, D-80, D-86, D-88]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /accessibility, then it says the standard we aim for (D-120), what is tested and how in plain words (D-121), known gaps (Turnstile among them, D-123), links to the public CI runs that test it, and how to report a problem through an agent or the chat"
  - "Given a request with Accept text/markdown or for /accessibility.md, then the Markdown twin says the same, built from the same page model"
  - "the page's facts (standard, choices above the floor, layers of testing) come from one domain constant that a test checks against D-120's list, so the page can't drift from the decision"
  - "the home page and /connect link to /accessibility from the footer, in the same place on every page (3.2.6)"
  - "the page passes the a11y testkit like every other page"
security:
  - "Given the page, then it holds no email address, and the report path goes through Antiphon like any other Message"
  - "Given a request to /accessibility with a crafted Host header, then no URL on the page comes from a request header"
tasks:
  - "page model, render to HTML and Markdown, registry entry, footer link"
  - "route row (FU-191)"
---

## Intent
Tell visitors honestly what we aim for and how we check it, and give anyone who hits a barrier an easy way to say so, through the same agent-first paths as everything else.

## Out of scope
The Accessibility Category in Antiphon's Vocabulary (FU-195, Owner config).
