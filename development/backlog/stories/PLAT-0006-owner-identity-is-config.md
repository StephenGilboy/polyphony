---
id: PLAT-0006
context: Platform
epic: PLAT
title: Hosts and the Owner's identity are deploy config, and a check keeps them out of code
status: done
type: platform
wave: null   # after INFRA-0003, INFRA-0004 and INFRA-0005
branch: story/PLAT-0006-owner-identity-is-config
model_tier: mid
paths:
  - infra/roots/staging/terraform.tfvars
  - infra/roots/production/terraform.tfvars
  - infra/roots/staging/main.tf
  - infra/roots/production/main.tf
  - infra/spikes/route-precedence/bootstrap.sh
  - infra/README.md
  - development/scripts/owner-name-check.mjs
  - development/scripts/owner-name-allowlist.txt
  - development/scripts/tests/owner-name-check/**
  - development/scripts/tests/self-hosting/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/infra/infra-plan.sh
  - development/scripts/infra/lib/common.sh
  - development/scripts/infra/lib/deploy-config.mjs
  - development/scripts/deploy/lib/plan-readonly.sh
  - development/scripts/tests/infra/**
  - .github/workflows/check.yml
  - development/backlog/followups.md
  - development/self-hosting.md
  - README.md
depends_on: [INFRA-0003, INFRA-0004, INFRA-0005]
decisions: [D-104, D-06, D-46, D-47, D-40]
blocked_by_oq: []
acceptance:
  - "Given a fresh clone, when OpenTofu plans an environment, then the host comes from the deploy config (POLYPHONY_<ENV>_HOST, checked by INFRA-0003's readDeployConfig) and no committed tfvars or root names a host"
  - "Given a deploy with the host or another required identity value missing, when infra-plan.sh runs, then it stops before tofu runs and names the missing variable, not its value"
  - "Given the upstream Owner's name in a CI variable, when the gate runs, then any file under crates/ or edge/ that contains it fails the owner-name step, and a file on the dated allowlist does not, until its date's follow-up closes"
  - "Given the owner-name variable is unset, as on a fork's pull request, when the gate runs, then the step reports that it was skipped rather than passing silently, and on a push to main or a pull request from this repository not opened by Dependabot, the unset variable fails the gate"
  - "Given a new Owner, when they read the self-hosting guide, then it lists every config value, secret, content source and sample they fill in, with where each one lives"
  - "Given the self-hosting guide, when a deploy variable or a root variable is added, then the gate fails until the guide lists it"
security:
  - "Given someone reads the public repo, when they search committed infra and edge code and config (not Markdown records of past runs such as the spikes' FINDING.md, per D-104's upstream values), then they find no Owner host, zone, email or account id outside LICENSE, CODEOWNERS and README's description of the upstream site"
  - "Given the owner-name check runs, when it fails, then its output names the file and line but never prints the variable's value"
  - "Given a deploy variable and a TF_VAR_host that disagree, when the plan runs, then it refuses rather than picking one"
tasks:
  - move the committed hosts out of terraform.tfvars into TF_VAR_host and TF_VAR_production_host, derived by infra-plan.sh (and the production-plan job's plan-readonly.sh) from INFRA-0003's deploy config; no tfvars example (the sample is the testkit's)
  - make the route spike's default zone a required parameter (bootstrap.sh; lib/bootstrap.mjs already takes it)
  - owner-name check as a gate step, fed by the repository variable POLYPHONY_UPSTREAM_OWNER_NAMES through check.yml, required on pushes to main and same-repo non-Dependabot pull requests; the Counterpoint fixture goes on the dated allowlist (FU-290)
  - development/self-hosting.md and a "Run your own" section in README, with a gate test that keeps the guide complete
---

## Intent
Anyone can deploy their own copy of Polyphony without inheriting the upstream Owner's host or name, as D-104 promises, and a check in the gate keeps it that way. Today the staging and production tfvars commit the upstream host, and nothing would notice the Owner's name creeping into code.

## Notes
- Picks up FU-205 and FU-207, and the infra and spike parts of FU-204. INFRA-0003 owns the environment config itself and the testkit's hosts (FU-204); this story consumes that config.
- The owner-name check's own fixtures and the Counterpoint test fixture that names the Owner (FU-207) are renamed by the next story that touches `crates/counterpoint` if this story can't reach them without overlapping it; the check starts with an explicit, dated allowlist of those files that the gate test pins, and the allowlist must be empty before CAD-0005.
- README keeps describing the upstream site; that is allowed by D-104.

## Out of scope
Overture's site config (FU-201), Motif `about`/`source` config (FU-202), Fugue's licence config (FU-203), Owner-facing text in Cadence and Fermata (FU-208).
