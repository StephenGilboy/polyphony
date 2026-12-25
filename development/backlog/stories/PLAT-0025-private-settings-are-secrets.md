---
id: PLAT-0025
context: Platform
epic: PLAT
title: Private settings are environment secrets, and the deploy prints names only
status: done
type: security
wave: 10
branch: story/PLAT-0025-private-settings-are-secrets
model_tier: top
paths:
  - .github/workflows/deploy.yml
  - development/scripts/environments/wrangler.mjs
  - development/scripts/environments/README.md
  - development/scripts/environments/lib/guard.mjs
  - development/scripts/environments/lib/guard.d.mts
  - development/scripts/environments/lib/rules.mjs
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/deploy/lib/private-config.mjs
  - development/scripts/deploy/private-config.sh
  - development/scripts/deploy/lib/common.sh
  - development/scripts/deploy/lib/config-fingerprint.mjs
  - development/scripts/deploy/production-plan.sh
  - development/scripts/deploy/production.sh
  - development/scripts/deploy/lib/repertoire-config-set.mjs
  - development/scripts/deploy/lib/chat-config-check.mjs
  - development/scripts/deploy/chat-config-check.sh
  - development/scripts/deploy/lib/fugue-config-check.mjs
  - development/scripts/deploy/fugue-config-check.sh
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/repo-settings/settings.json
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/lib/merge_rules.py
  - development/scripts/lib/merge_lane.py
  - development/review/risk-paths.toml
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/affected/cases.py
  - development/scripts/tests/bootstrap/**
  - development/scripts/tests/repo-settings/**
  - development/scripts/tests/workflow-policy/**
  - development/scripts/tests/self-hosting/**
  - development/scripts/tests/merge/**
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/runbooks/production-launch.md
  - development/self-hosting.md
  - requirements/decisions/D-0373-production-dry-run-before-approval.md
  - requirements/decisions/D-0428-private-settings-are-environment-secrets.md
  - development/backlog/stories/PLAT-0025-private-settings-are-secrets.md
  - development/backlog/plans/PLAT-0025.md
  - development/backlog/pr-notes/PLAT-0025*.md
  - development/backlog/readiness.md
depends_on: [INFRA-0003, INFRA-0004, PLAT-0020, PLAT-0021, PLAT-0022, PLAT-0023, FUG-0011, OVT-0007]
decisions: [D-06, D-104, D-171, D-373, D-400, D-428]
blocked_by_oq: []
acceptance:
  - "Given a deploy through the wrangler guard, when it succeeds, then the output names the Worker, its environment and its bindings by name and kind, and nothing else about them"
  - "Given a deploy through the wrangler guard, when an upload fails, then the output names the Worker, the exit status and either the build error or a cause from the guard's own list, none of the upload's own text, and nothing that says no change was made"
  - "Given an upload that fails for a cause on the guard's list, which starts from Cloudflare's published upload error codes, then the guard's own sentence for it shows with its number; when Cloudflare gave no answer, it says to run the job again; when the cause isn't listed, it says so and names the runbook"
  - "Given a private setting, when a deploy job reads it, then it comes from that environment's secret, and a run that needs one that is missing refuses at its start, naming it"
  - "Given an approved production run, when a private setting differs from the one production-plan checked, or is absent from either job, then it refuses before any apply, naming the setting (D-373)"
  - "Given no setting stored as a secret yet, when the Owner's command runs in its first mode, then it makes the Owner's private file from the current variables, outside every checkout, and stores nothing; once any is stored, it refuses"
  - "Given no file at the path, when the Owner's command runs in any other mode, then it refuses and makes nothing"
  - "Given a run of the Owner's command that stopped half-way, when it runs again with the same file, then every setting is stored and staging, production and production-plan agree with the file"
  - "Given a value in the file the deploy would refuse, when the Owner's command runs, then it stores nothing and names every gap"
  - "Given a variable changed by hand since the file took it, when the Owner's command runs, then it stops before writing anything, naming the variable and two ways on, each of which completes without touching the variable"
  - "Given a successful production release that read the secrets, and a main that still does, when the Owner's command is asked to remove the old variables, then it removes them; otherwise it keeps them and says why"
security:
  - "Given known private values, when the guard uploads a Worker that uses them, whether the call succeeds or fails, then nothing Wrangler wrote is in its output, and that output is the same whatever the values are"
  - "Given any other command through the guard, when Wrangler runs, then neither its config nor its environment holds a private setting"
  - "Given a command that stores a Worker's secrets, whether it succeeds or fails, then nothing Wrangler wrote is in the guard's output"
  - "Given a workflow that refers to variables in any form but the name of a listed public one, when the workflow policy runs, then it refuses, naming the setting"
  - "Given a setting added to an environment's variables without being on the public list, when the gate runs, then it fails, naming the setting"
  - "Given the Owner's command, when it succeeds, refuses or fails part-way, then no value is in its output or in any process argument"
  - "Given an infra command, when it runs in a deploy job, then its environment holds no private setting"
tasks:
  - "PR 1: only an upload gets the private settings, and the guard prints names and its own words, never the text of an upload or of a command that stores secrets"
  - "PR 2: the private and public lists, the workflow, the settings, the fingerprint and the Owner's command"
---

## Intent
D-06 keeps limits and caps private, beside signing keys and pepper. The pipeline should treat them the same way at every step: stored as secrets, checked before the approval, and never part of anything it prints, so adding a setting later can't quietly make it public.

## Notes
The bootstrap mirrors production's variables to `production-plan` (D-373), but a secret can't be read back, so the mirror can't carry these. OPS-0008's ceiling and caps are the next private setting.

## Out of scope
Rotating keys and tokens (OPS-0001, OPS-0007). Moving a Worker's plain vars to Worker secrets: the Cloudflare account is private.
