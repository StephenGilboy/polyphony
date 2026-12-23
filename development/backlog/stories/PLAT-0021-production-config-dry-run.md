---
id: PLAT-0021
context: Platform
epic: PLAT
title: Production's config is resolved and checked, changing nothing, before any production release
status: done
type: platform
wave: 10
branch: story/PLAT-0021-production-config-dry-run
model_tier: top
paths:
  - .github/workflows/deploy.yml
  - development/scripts/deploy/production.sh
  - development/scripts/deploy/production-plan.sh
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/deploy/lib/dry-run.mjs
  - development/scripts/deploy/lib/generated.mjs
  - development/scripts/deploy/lib/workers.mjs
  - development/scripts/environments/lib/rules.mjs
  - development/scripts/environments/README.md
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/deploy/**
  - development/scripts/tests/environments/**
  - development/scripts/tests/repo-settings/**
  - development/scripts/tests/self-hosting/**
  - development/self-hosting.md
  - development/runbooks/deploy.md
  - development/runbooks/production-launch.md
  - development/backlog/followups/FU-0743-*.md
  - development/backlog/stories/PLAT-0021-production-config-dry-run.md
  - development/backlog/plans/PLAT-0021.md
  - development/backlog/pr-notes/PLAT-0021*.md
  - development/backlog/readiness.md
  - requirements/decisions/D-*-production-dry-run*.md
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/tests/bootstrap/**
  - development/runbooks/bootstrap.md
  - development/scripts/deploy/lib/config-fingerprint.mjs
  - development/scripts/deploy/lib/plan-digest.mjs
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/tests/workflow-policy/**
  - development/scripts/deploy/setup.sh
  - development/backlog/followups/FU-0750-*.md
  - development/backlog/followups/FU-0751-*.md
depends_on: [INFRA-0003, INFRA-0004, CAD-0005, PLAT-0011, PLAT-0018, PLAT-0019]
decisions: [D-47, D-104, D-171, D-280, D-328, D-363, D-373]
blocked_by_oq: []
acceptance:
  - "Given a Worker whose local level sets a var, when the environments check runs, then every deployed level (staging and production) sets the same var, or the check names the Worker, the var and the level (vars aren't inherited)"
  - "Given a complete deploy config, when each Worker production deploys is filled, then no placeholder is left; and given gaps, every gap in every Worker is named in one run"
  - "Given a key pair whose verifier production deploys while its holder is held or staging-only, when the dry run resolves production, then it refuses, naming the pair, the holder and the verifier (FU-743, whether or not the holder already has its private key)"
  - "Given an approved production run, when its config, filled vars or generated-secret plan has a gap, then it refuses before any infra apply or Worker deploy, naming every gap at once"
  - "Given a production run, when the dry run passes, then the run's summary lists, per Worker, that its config resolved and which generated secrets it will write, by name only"
  - "Given a production-plan run, when production's config has a gap, then the plan job fails naming every gap, so the approval is never asked (D-373)"
  - "Given an approved production run, when any mirrored variable differs from the one production-plan fingerprinted, then it refuses before any apply, naming each differing variable and saying to run the bootstrap (D-373)"
security:
  - "Given a dry run, then it prints names and Worker components only, never a variable's or secret's value, and a value it must read is masked first"
  - "Given a dry run before approval, then it holds no credential that can write to production"
tasks:
  - environments rule var-names (local vars present at every deployed level), with the README row
  - "manifestProblems shared by planGenerated and the dry run: FU-743 and undeployed Workers' rows"
  - deployConfigFor collects every gap in a Worker
  - "dry-run.mjs, pure: resolve production's components, filled configs and the generated-secret plan; every gap in one list"
  - the production job runs the dry run with production's real values after the digest check and before the first apply
  - "the same dry run in production-plan, before the approval (Stephen chose it Dec 17): bootstrap mirror of production's variables, named stand-ins for its secrets, keyed config fingerprint checked by production, workflow-policy rule for read-only credentials (D-373)"
---

## Intent
On launch night three of five faults were production config that no run had ever resolved: Overture's site vars were set only at its local level, so production's Workers had none; Echo's key pair was expected for a Worker production doesn't deploy; and each fault surfaced after infra had applied. Before any production release, resolve production's exact deploy list, vars and generated secrets without changing anything, and refuse with the whole list of gaps.

## Notes
Retrospective Dec 17, recommendation 9 (Story C). Story B (PLAT-0020) compares staging and production; this story resolves production on its own.
**Metric:** production runs that fail after an apply because of config (launch night: 2 of 4 runs).

## Out of scope
Comparing staging with production (PLAT-0020). Publishing verifying keys (FU-744).
