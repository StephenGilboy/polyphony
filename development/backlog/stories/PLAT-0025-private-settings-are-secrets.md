---
id: PLAT-0025
context: Platform
epic: PLAT
title: Private settings are environment secrets, and the deploy prints names only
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
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/deploy/lib/private-config.mjs
  - development/scripts/deploy/private-config.sh
  - development/scripts/deploy/lib/chat-config-check.mjs
  - development/scripts/deploy/chat-config-check.sh
  - development/scripts/deploy/lib/fugue-config-check.mjs
  - development/scripts/deploy/fugue-config-check.sh
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/repo-settings/settings.json
  - development/scripts/lib/workflow-policy.mjs
  - development/scripts/lib/merge_rules.py
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/tests/repo-settings/**
  - development/scripts/tests/workflow-policy/**
  - development/scripts/tests/self-hosting/**
  - development/scripts/tests/merge/**
  - development/runbooks/bootstrap.md
  - development/runbooks/deploy.md
  - development/self-hosting.md
  - requirements/decisions/D-*-private-settings-are-secrets.md
  - development/backlog/stories/PLAT-0025-private-settings-are-secrets.md
  - development/backlog/plans/PLAT-0025.md
  - development/backlog/pr-notes/PLAT-0025*.md
  - development/backlog/readiness.md
depends_on: [INFRA-0003, INFRA-0004, PLAT-0020, PLAT-0021, PLAT-0022, PLAT-0023, FUG-0011, OVT-0007]
decisions: [D-06, D-104, D-171, D-373, D-400]
blocked_by_oq: []
acceptance:
  - "Given a deploy through the wrangler guard, when it succeeds, then the output names the Worker, its environment and its bindings by name and kind, and nothing else about them"
  - "Given a deploy through the wrangler guard, when Wrangler fails, then its error and exit status still show"
  - "Given a private setting, when a deploy job reads it, then it comes from that environment's secret, and a run that needs one that is missing refuses at its start, naming it"
  - "Given an approved production run, when a private setting differs from the one production-plan checked, then it refuses before any apply, naming the setting (D-373)"
  - "Given the Owner's command run with no file, when private settings are still environment variables, then each is stored as a secret in every environment that needs it, and a second run changes nothing"
  - "Given the Owner's command run after main reads the secrets, when the old variables are still there, then it removes them, and only those whose secret is set"
  - "Given a new value in a file, when the Owner's command runs, then every value is judged as the deploy judges it before any is stored, and production's goes to production and production-plan together"
security:
  - "Given known private values, when the guard runs the pinned Wrangler with them in a Worker's vars and rate limits, then none of them, whole or in part, is in its output"
  - "Given a workflow that reads a setting not on the public list as a variable, when the workflow policy runs, then it refuses, naming the setting"
  - "Given a setting added to an environment's variables without being on the public list, when the gate runs, then it fails, naming the setting"
  - "Given the Owner's command, when it succeeds, refuses or fails part-way, then no value is in its output or in any process argument"
  - "Given an infra command, when it runs in a deploy job, then its environment holds no private setting"
tasks:
  - "PR 1: the guard runs Wrangler's deploys at error level and prints binding names itself"
  - "PR 2: the private and public lists, the workflow, the settings, the fingerprint and the Owner's command"
---

## Intent
D-06 keeps limits and caps private, beside signing keys and pepper. The pipeline should treat them the same way at every step: stored as secrets, checked before the approval, and never part of anything it prints, so adding a setting later can't quietly make it public.

## Notes
The bootstrap mirrors production's variables to `production-plan` (D-373), but a secret can't be read back, so the mirror can't carry these. OPS-0008's ceiling and caps are the next private setting.

## Out of scope
Rotating keys and tokens (OPS-0001, OPS-0007). Moving a Worker's plain vars to Worker secrets: the Cloudflare account is private.
