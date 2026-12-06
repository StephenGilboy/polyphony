---
id: ARP-0005
context: Ranking
epic: ARP
title: Arpeggio behind Cadence on staging, deployed by the pipeline, with live checks
type: infra
wave: null   # after ARP-0004, CAD-0003, OPS-0003 and FER-0007
branch: story/ARP-0005-arpeggio-staging
model_tier: top
paths:
  - edge/workers/motif-arpeggio/wrangler.jsonc
  - edge/workers/cadence/wrangler.jsonc
  - infra/**
  - development/scripts/live-checks/arpeggio/**
depends_on: [ARP-0004, CAD-0003, OPS-0003, FER-0007]
decisions: [D-02, D-10, D-18, D-20, D-34, D-46, D-47, D-70, D-71, D-72, D-75]
blocked_by_oq: []
acceptance:
  - "Given a merge to main, when the deploy workflow runs, then Arpeggio and its D1 are applied and deployed to staging, and Cadence on staging gains its service binding"
  - "Given staging, when the live checks run through Access with the CI service token, then a public token sees only the public Arpeggio Tools, lists only the synthetic public Board, and arpeggio.example ranks without error with arpeggio.rank, each answer carrying the open-source line"
  - "Given staging and a test Owner Grant, when the live checks run, then a synthetic Board round-trips: create, add, propose, set, rank, publish, unpublish, archive"
  - "Arpeggio's D1 database per environment is declared in OpenTofu (D-47); production's is created empty and nothing seeds it"
  - "Production deploys only through the approved production job, after CAD-0005"
security:
  - "Given a public token on staging, when it calls a write Tool or names the synthetic private Board, then it is refused or gets NotFound, checked live"
  - "Given a Visitor who asks for arpeggio:read_private or arpeggio:write at consent on staging, when the Grant is made, then it holds neither, and an Owner Grant holding them is released only after the TOTP code (D-10, D-34), checked live"
  - "Given Arpeggio's Worker, when probed from the internet on staging or production, then it has no route and answers nothing"
  - "Given staging's D1, when the live checks finish, then it holds only synthetic Boards"
  - "Given the production job, when it runs, then it refuses unless its commit is the newest that passed staging (D-47)"
tasks:
  - wrangler and OpenTofu for motif-arpeggio and its D1 per environment, through INFRA-0002's modules
  - Cadence's binding to Arpeggio
  - live checks for the public and Owner paths
---

## Intent
Put Arpeggio where people can use it through the same automated, approved path as every other Motif, and prove live that the public and private halves stay apart.

## Out of scope
Production's first deploy of `/mcp` (CAD-0005).
