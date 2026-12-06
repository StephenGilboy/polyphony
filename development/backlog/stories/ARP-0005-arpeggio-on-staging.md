---
id: ARP-0005
context: Ranking
epic: ARP
title: Arpeggio behind Cadence on staging, deployed by the pipeline, with live checks
type: infra
wave: null   # after ARP-0004, CAD-0003 and OPS-0003
branch: story/ARP-0005-arpeggio-staging
model_tier: top
paths:
  - edge/workers/motif-arpeggio/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - development/scripts/live-checks/arpeggio/**
depends_on: [ARP-0004, CAD-0003, OPS-0003]
decisions: [D-02, D-18, D-20, D-46, D-47, D-70, D-71, D-72]
blocked_by_oq: []
acceptance:
  - "Given a merge to main, when the deploy workflow runs, then Arpeggio and its D1 are applied and deployed to staging, and Cadence on staging gains its service binding"
  - "Given staging, when the live checks run through Access with the CI service token, then a public token sees only the public Arpeggio Tools and arpeggio.example ranks without error"
  - "Given staging and a test Owner Grant, when the live checks run, then a synthetic Shortlist round-trips: create, add, propose, set, rank, archive"
  - "Production deploys only through the approved production job, after CAD-0005, with an empty production D1"
security:
  - "Given a public token on staging, when it calls a Shortlist Tool, then it is refused, checked live"
  - "Given Arpeggio's Worker, when probed from the internet on staging or production, then it has no route and answers nothing"
  - "Given staging's D1, when the live checks finish, then it holds only synthetic Shortlists"
  - "Given the production job, when it runs, then it refuses unless its commit is the newest that passed staging (D-47)"
tasks:
  - wrangler and OpenTofu for motif-arpeggio per environment
  - Cadence's binding to Arpeggio
  - live checks for the public and Owner paths
---

## Intent
Put Arpeggio where people can use it through the same automated, approved path as every other Motif, and prove live that the public and private halves stay apart.

## Out of scope
Production's first deploy of `/mcp` (CAD-0005).
