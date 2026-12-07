---
id: OVT-0009
context: Site
epic: OVT
title: Privacy notice and terms of use, generated from the same config the code enforces
type: edge
wave: null   # after OVT-0001
branch: story/OVT-0009-privacy-and-terms
model_tier: mid
paths:
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/src/pages/privacy*
  - edge/workers/overture/src/pages/terms*
  - edge/workers/overture/test/legal/**
depends_on: [OVT-0001, ACC-0001]
decisions: [D-143, D-39, D-99, D-104, D-119, D-130, D-80, D-44, D-120]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /privacy, then for each live Motif it says what is collected, why, how long it is kept, who processes it and how to delete it"
  - "Given a retention period changes in config, when the page is built, then /privacy shows the new period, because both read the same config"
  - "Given a Motif is not live in an environment, when /privacy is built there, then that Motif is not listed"
  - "Given a visitor opens /terms, then it states acceptable use, no warranty, the content licence and the date it last changed"
  - "Given /privacy or /terms with Accept text/markdown, then the Markdown twin says the same things"
  - "Given Fermata's sign-in page, when a visitor reads its privacy note, then it links to /privacy"
security:
  - "Given the pages are public, when they are read, then they hold no email address, and the Owner's name and jurisdiction come only from config"
tasks:
  - per-Motif data facts (what, why, retention key, processors) declared once and read by the page
  - the two pages and their twins, in Overture's frame
  - routes added through INFRA-0003's environment config
---

## Intent
Anyone using the site can read, in plain words, what is collected about them, how long it is kept, who handles it and how to delete it, and the pages can't drift from what the code does (D-143). Nothing that collects personal data from the public goes to production before these pages are live.

## Notes
- The Owner reads the generated text once before the first production deploy that needs it (D-143); it is not legal advice.
- ANT-0008, FUG-0011, OVT-0007 and CAD-0005 depend on this story.

## Out of scope
Cookie banners: Polyphony sets no tracking cookies.
