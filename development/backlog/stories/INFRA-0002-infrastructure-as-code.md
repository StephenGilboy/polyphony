---
id: INFRA-0002
context: Platform
epic: INFRA
title: Cloudflare infrastructure as code with OpenTofu, state in R2, drift check
type: infra
wave: 3
branch: story/INFRA-0002-iac
model_tier: top
paths:
  - infra/**
  - development/scripts/infra/**
  - development/scripts/tests/infra/**
  - development/scripts/lib/tools.table
  - development/scripts/check.sh
depends_on: [PLAT-0002]
decisions: [D-46, D-47, D-06, D-15, D-33, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given the repo, when tofu plan runs for staging or production against an account that matches it, then it reports no changes"
  - "Given a resource changed by hand in the dashboard, when the scheduled drift check runs, then it fails and names the resource"
  - "Given the same apply run twice, when the second run finishes, then it changed nothing and says so"
  - "Given the modules, then staging and production differ only in environment variables (hostname, names, allowlists), not in structure"
  - "Every resource name follows polyphony-<component>-<environment>, and the gate fails on one that doesn't"
  - "OpenTofu and the Cloudflare provider are pinned exactly and checksum-verified like the gate's other tools; the gate runs tofu fmt -check and tofu validate offline"
security:
  - "Given the state bucket for staging, when a staging credential tries to read production's state, then it is refused"
  - "Given a plan or apply log, when it prints, then no secret value appears (sensitive values are marked and redacted)"
  - "Given a pull request, when its workflows run, then no Cloudflare credential is available and nothing is applied"
  - "Given the committed configuration, then it contains no account-private value (account id, emails, allowlists, limits): those come from environment secrets (D-06)"
tasks:
  - OpenTofu root per environment over shared modules (dns, zone settings, access, turnstile, email, storage)
  - R2 state buckets with locking; bootstrap of the buckets themselves documented as a single command
  - gate steps for fmt/validate and the naming rule
  - scheduled drift-check job (reads only)
---

## Intent
What our Cloudflare account looks like is written down in the repo and applied by machine, so staging and production are provably the same shape and any hand change shows up as drift.

## Notes
- Research (D-42): OpenTofu's S3 backend with R2 and native locking, the Cloudflare provider's current major version and its resource coverage for Access, Turnstile and Email, and the import path for anything that already exists in the account (the zone, any existing DNS).
- Import before manage: existing records in the zone are imported or explicitly left unmanaged; nothing existing is destroyed by a first apply.

## Out of scope
Workers, routes and bindings (wrangler, INFRA-0003); the deploy workflow (INFRA-0004).
