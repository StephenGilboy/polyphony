---
id: OVT-0009
context: Site
epic: OVT
title: Privacy notice and terms of use, generated from the same config the code enforces
status: done
type: edge
wave: null   # after OVT-0001
branch: story/OVT-0009-privacy-and-terms
model_tier: mid
paths:
  - edge/workers/overture/src/domain/legal/**
  - edge/workers/overture/src/domain/routes.ts
  - edge/workers/overture/src/domain/config.ts
  - edge/workers/overture/src/domain/pages.ts
  - edge/workers/overture/src/domain/home.ts
  - edge/workers/overture/src/domain/render-html.ts
  - edge/workers/overture/src/domain/render-markdown.ts
  - edge/workers/overture/src/shell/handler.ts
  - edge/workers/overture/src/shell/retention.ts
  - edge/workers/overture/public/connect/assets/overture.css
  - edge/packages/site-shell/asset-manifest.json
  - edge/workers/overture/test/**
  - edge/workers/overture/wrangler.jsonc
  - crates/counterpoint/src/retention.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/data/retention.json
  - crates/counterpoint/tests/retention_*.rs
  - edge/packages/testkit/src/environments.ts
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - requirements/decisions.md
depends_on: [OVT-0001, ACC-0001]
decisions: [D-143, D-39, D-99, D-104, D-119, D-130, D-80, D-44, D-120, D-280, D-329]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /privacy, then for each live Motif it says what is collected, why, how long it is kept, who processes it and how to delete it"
  - "Given a retention period changes in config, when the page is built, then /privacy shows the new period, because both read the same config"
  - "Given a Motif is not live in an environment, when /privacy is built there, then that Motif is not listed"
  - "Given a visitor opens /terms, then it states acceptable use, no warranty, the content licence and the date it last changed"
  - "Given /privacy or /terms with Accept text/markdown, then the Markdown twin says the same things"
  - "Given Fermata's sign-in page on staging, when a visitor reads its privacy note, then it links to /privacy (production's link is CAD-0005's, FU-644)"
security:
  - "Given the pages, when they are rendered, then no rate-limit number appears (D-06)"
  - "Given the pages are public, when they are read, then they hold no email address, and the Owner's name and jurisdiction come only from config"
tasks:
  - per-Motif data facts (what, why, retention key, processors) declared once and read by the page
  - the two pages and their twins, in Overture's frame
  - routes added through INFRA-0003's environment config
  - D-39's retention table in Counterpoint, exported as committed JSON (D-329)
  - the live-components placeholder - the run's deploy set without never-production Workers
  - facts tests - every Worker has facts or is never-production; a chat route fails without facts
  - Stephen answers Q1 to Q6 (the plan's neutral text) before the first production deploy that needs the pages
---

## Intent
Anyone using the site can read, in plain words, what is collected about them, how long it is kept, who handles it and how to delete it, and the pages can't drift from what the code does (D-143). Nothing that collects personal data from the public goes to production before these pages are live.

## Notes
- The Owner reads the generated text once before the first production deploy that needs it (D-143); it is not legal advice.
- ANT-0008, FUG-0011, OVT-0007 and CAD-0005 depend on this story.

## Out of scope
Cookie banners: Polyphony sets no tracking cookies.
