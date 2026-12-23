---
id: INFRA-0002
context: Platform
epic: INFRA
title: Cloudflare infrastructure as code with OpenTofu, state in R2, drift check
status: done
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
  - development/scripts/lib/tools.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/backlog/followups.md
depends_on: [PLAT-0002, INFRA-0001]
decisions: [D-46, D-47, D-06, D-15, D-33, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given the repo, when tofu plan runs for staging or production against an account that matches it, then it reports no changes"
  - "Given a resource changed by hand in the dashboard, when the drift check runs (scheduled by INFRA-0004), then it fails and names the resource"
  - "Given the same apply run twice, when the second run finishes, then it changed nothing and says so"
  - "Given the modules, then staging and production share them; they differ in variables (hostname, names, allowlists) and in what only staging has (its Access application and service tokens)"
  - "Given three roots (staging, production, shared), then each has its own state bucket and R2 token, and shared holds only what both environments use"
  - "Given zone settings the route table relies on (INFRA-0001) but the repo does not own, then they are read, never changed: no transform, redirect, origin or Bulk Redirect rule or Page Rule may touch a Polyphony route prefix on its host (fail, naming the rule); Always Use HTTPS and URL normalization are reported (D-44); an unreadable setting fails; only Polyphony's own records are managed"
  - "Every resource name follows polyphony-<component>-<environment>, and the gate fails on one that doesn't; resources in the shared root end in -shared, except the state buckets, which end in the root they serve (polyphony-tfstate-<root>, D-47)"
  - "Given a plan that deletes or replaces anything, when the apply command runs, then it refuses unless that resource is named with --allow-destroy"
  - "OpenTofu and the Cloudflare provider are pinned exactly and checksum-verified like the gate's other tools; the gate runs tofu fmt -check and tofu validate offline"
security:
  - "Given the state bucket for staging, when a staging credential tries to read production's state, then it is refused"
  - "Given any state object, then it is encrypted client-side by OpenTofu with a key held as an environment secret, so state at rest is unreadable without it"
  - "Given a plan or apply log, when it prints, then no secret value appears (sensitive values are marked and redacted)"
  - "Given a pull request, when its workflows run, then no Cloudflare credential is available and nothing is applied"
  - "Given the committed configuration, then it contains no account-private value (account id, emails, allowlists, limits): those come from environment secrets (D-06)"
  - "Given the drift command, then it runs with read-only credentials and writes nothing: state reads use a read-only R2 token per root with no lock, and the API token has only Read permissions"
  - "Given a state credential for one root, then it is refused on every other root's bucket: each R2 token names exactly one bucket, and the state bootstrap fails if a cross-read succeeds"
  - "Given tofu at run time, then it installs the Cloudflare provider only from the checksum-pinned local mirror and never contacts a registry"
tasks:
  - OpenTofu roots staging, production and shared over shared modules (dns, zone-facts, turnstile, email, storage); the gate allows the `access` module (INFRA-0005) only in the staging root; `turnstile` and `email` are built and tested but called by no root yet (their consumers instantiate them, OVT-0007 and Fermata for Turnstile, email-domain onboarding, FER-0003 and ANT-0005 for email; ARP-0005, TON-0003 and ANT-0008 for storage)
  - R2 state buckets with locking and client-side encryption, one R2 token per root; their bootstrap is part of the local bootstrap command; INFRA-0002 provides the idempotent state-bootstrap library and its tests, INFRA-0004's bootstrap command calls it
  - gate steps for fmt/validate and the naming rule; a check.sh step that also runs INFRA-0003's environment check (development/scripts/environments/) when present
  - drift command (`infra-plan.sh --drift`) with read-only state and API credentials; INFRA-0004 schedules it
  - the gate runs INFRA-0001's spike suites and shellchecks `infra/**/*.sh` (FU-001)
---

## Intent
What our Cloudflare account looks like is written down in the repo and applied by machine, so staging and production are provably the same shape and any hand change shows up as drift.

## Notes
- Research (D-42): OpenTofu's S3 backend with R2, native locking and state encryption, the Cloudflare provider's current major version and its resource coverage for Access, Turnstile and Email, and the import path for anything that already exists in the account (the zone, any existing DNS).
- Import before manage: existing records in the zone are imported or explicitly left unmanaged; nothing existing is destroyed by a first apply.

## Out of scope
Workers, routes and bindings (wrangler, INFRA-0003); the deploy workflow (INFRA-0004).
