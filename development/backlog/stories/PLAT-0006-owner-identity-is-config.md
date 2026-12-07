---
id: PLAT-0006
context: Platform
epic: PLAT
title: Hosts and the Owner's identity are deploy config, and a check keeps them out of code
type: platform
wave: null   # after INFRA-0003
branch: story/PLAT-0006-owner-identity-is-config
model_tier: mid
paths:
  - infra/roots/staging/terraform.tfvars
  - infra/roots/production/terraform.tfvars
  - infra/roots/*/terraform.tfvars.example
  - infra/spikes/route-precedence/bootstrap.sh
  - infra/spikes/route-precedence/bootstrap.mjs
  - infra/README.md
  - development/scripts/owner-name-check.mjs
  - development/scripts/tests/owner-name-check/**
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/self-hosting.md
  - README.md
depends_on: [INFRA-0003]
decisions: [D-104, D-06, D-46, D-47, D-40]
blocked_by_oq: []
acceptance:
  - "Given a fresh clone, when OpenTofu plans an environment, then the host and zone come from deploy-time variables and the repo holds only the example values"
  - "Given a deploy with the host or another required identity value missing, when the plan runs, then it stops before changing anything and names the missing value"
  - "Given the upstream Owner's name in a CI variable, when the gate runs, then any file under crates/ or edge/ that contains it fails the owner-name step"
  - "Given the owner-name variable is unset, as on a fork's pull request, when the gate runs, then the step reports that it was skipped rather than passing silently"
  - "Given a new Owner, when they read the self-hosting guide, then it lists every config value, secret, content source and sample they fill in, with where each one lives"
security:
  - "Given someone reads the public repo, when they search committed infra and edge code, then they find no Owner host, zone, email or account id outside LICENSE, CODEOWNERS and README's description of the upstream site"
  - "Given the owner-name check runs, when it fails, then its output names the file and line but never prints the variable's value"
tasks:
  - move the committed hosts out of terraform.tfvars into TF_VAR_* inputs that INFRA-0003's environment config supplies; commit terraform.tfvars.example with example.com
  - make the route spike's default zone a required parameter
  - owner-name check as a gate step, fed by a CI variable; change the synthetic fixtures that name the Owner first
  - development/self-hosting.md and a "Run your own" section in README
---

## Intent
Anyone can deploy their own copy of Polyphony without inheriting the upstream Owner's host or name, as D-104 promises, and a check in the gate keeps it that way. Today the staging and production tfvars commit the upstream host, and nothing would notice the Owner's name creeping into code.

## Notes
- Picks up FU-205 and FU-207, and the infra and spike parts of FU-204. INFRA-0003 owns the environment config itself and the testkit's hosts (FU-204); this story consumes that config.
- The owner-name check's own fixtures and the Counterpoint test fixture that names the Owner (FU-207) are renamed by the next story that touches `crates/counterpoint` if this story can't reach them without overlapping it; the check starts with an explicit, dated allowlist of those files that the gate test pins, and the allowlist must be empty before CAD-0005.
- README keeps describing the upstream site; that is allowed by D-104.

## Out of scope
Overture's site config (FU-201), Motif `about`/`source` config (FU-202), Fugue's licence config (FU-203), Owner-facing text in Cadence and Fermata (FU-208).
