---
id: OPS-0004
context: Platform
epic: OPS
title: Observability and alerts - logs without personal data, error and spend alerts to the Owner
status: done
type: infra
wave: null   # after INFRA-0004
branch: story/OPS-0004-observability-and-alerts
model_tier: top
paths:
  - infra/modules/observability/**
  - infra/roots/staging/observability.tf
  - infra/roots/production/observability.tf
  - infra/roots/shared/observability.tf
  - development/scripts/tests/infra/observability*
  - development/scripts/infra/lib/static-checks.mjs
  - development/scripts/tests/infra/unit/static-checks.test.mjs
  - development/scripts/tests/deploy/unit/config.test.mjs
  - infra/roots/staging/main.tf
  - infra/roots/staging/tests/fermata.tftest.hcl
  - infra/roots/staging/tests/tonic.tftest.hcl
  - development/runbooks/README.md
  - development/runbooks/bootstrap.md
  - development/runbooks/staging-access.md
  - development/runbooks/alerts.md
  - edge/packages/logging/**
  - development/runbooks/incidents/flood-on-antiphon-or-fugue.md
  - development/runbooks/incidents/model-cost-spike.md
  - infra/modules/access/**
  - infra/roots/*/tests/observability.tftest.hcl
  - development/scripts/bootstrap/lib/bootstrap.mjs
  - development/scripts/tests/bootstrap/**
  - development/scripts/deploy/setup.sh
  - development/scripts/deploy/production-plan.sh
  - development/scripts/deploy/production.sh
  - development/scripts/deploy/lib/cf-api.mjs
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/tests/deploy/**
  - development/scripts/runbook-check.py
  - development/scripts/tests/runbook-check/**
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/repo-settings/settings.json
  - .github/workflows/deploy.yml
  - .github/workflows/drift.yml
  - development/self-hosting.md
  - development/scripts/tests/self-hosting/**
  - development/scripts/edge/console-check*
  - development/scripts/tests/edge/console-check*
  - edge/workers/motif-echo/src/shell/motif.ts
  - edge/workers/motif-tonic/src/shell/motif.ts
  - edge/workers/motif-fugue/src/shell/motif.ts
  - edge/workers/mail-capture/src/**
  - edge/workers/motif-echo/package.json
  - edge/workers/motif-tonic/package.json
  - edge/workers/motif-fugue/package.json
  - edge/workers/mail-capture/package.json
  - edge/workers/motif-*/test/**
  - edge/workers/mail-capture/test/**
  - edge/workers/fermata/package.json
  - edge/workers/fermata/src/shell/**
  - edge/workers/fermata/test/**
  - edge/workers/cadence/package.json
  - edge/workers/cadence/src/shell/**
  - edge/workers/cadence/src/domain/limits.ts
  - edge/workers/cadence/src/domain/result.ts
  - edge/workers/cadence/src/domain/registry/log.ts
  - edge/workers/cadence/test/**
  - edge/workers/overture/src/index.ts
  - edge/workers/overture/src/shell/handler.ts
  - edge/workers/overture/package.json
  - development/scripts/check.sh
  - development/templates/motif/README.md
  - development/templates/motif/worker/package.json
  - development/templates/motif/worker/src/shell/motif.ts
  - development/templates/motif/worker/src/domain/call.ts
  - edge/packages/counterpoint/src/index.ts
  - edge/packages/counterpoint/test/security.test.ts
  - edge/workers/motif-*/src/domain/call.ts
  - edge/workers/overture/test/helpers.ts
  - edge/workers/overture/test/security.test.ts
  - edge/pnpm-lock.yaml
  - development/backlog/pr-notes/OPS-0004.md
  - development/backlog/followups.md
  - requirements/decisions.md
  - GLOSSARY.md
  - edge/workers/*/wrangler.jsonc
  - development/templates/motif/worker/wrangler.jsonc
  - development/scripts/environments/README.md
  - development/scripts/environments/lib/rules.mjs
  - development/scripts/tests/environments/**
depends_on: [INFRA-0004, INFRA-0005, OPS-0006]
decisions: [D-47, D-06, D-39, D-29, D-46, D-20, D-305, D-306]
blocked_by_oq: []
acceptance:
  - "Given any Worker, when it is deployed, then its logs are on, invocation logs off, sampling from config, and its wrangler config is checked for that; persisted logs hold no visitor data, so Workers Logs' fixed retention breaks no D-39 promise"
  - "Given a Worker logs an event, when it goes through the shared logger, then it carries the request id, Worker, environment and outcome, and fields not on the logger's allowlist are dropped"
  - "Given a new or returning failure in a production Worker, when Workers Issues groups it, then the Owner is notified at the configured destination; a rate threshold follows when Monitors can be code (FU-590)"
  - "Given account usage passes the configured spend threshold, when Cloudflare's billing notification fires, then the Owner is notified, for every environment's spend together"
  - "Given the notification policies, when OpenTofu plans with no changes, then the drift check is clean, so every alert is code"
  - "Given an alert, when the Owner opens the alerts runbook, then it says what the alert means and the first three things to check"
security:
  - "Given a request that carries an email, token, Message text or Response text, when any Worker logs about it, then none of those values appear in the log"
  - "Given an attacker floods a public path, when the volume alert fires, then it reaches the Owner without sending any request content"
  - "Given a request carrying an email or a token, when its Worker's invocation is persisted, then no request URL, header or body is stored (invocation logs off)"
tasks:
  - shared structured logger with a field allowlist and tests (edge/packages/logging)
  - Workers Logs on, with sampling set per environment from config; invocation logs off
  - "Cloudflare notification policies in OpenTofu (billing and usage, Workers error rate where available, Access and certificate events)"
  - alert destination from config (D-104), never committed
  - runbook for each alert
---

## Intent
When something breaks or starts costing money, the Owner hears about it before a visitor does, and the logs that help diagnose it never hold anyone's personal data. Today only alerts to the Owner about his own Grants are designed; nothing watches errors, volume or the bill.

## Notes
- Thresholds and the destination are config, never in the repo (D-06).
- Spend: the app-level daily caps (D-29 and the Antiphon and Fugue model caps) stay; this story adds the account-level backstop. One shared ceiling across every model caller is OPS-0008.
- The review found nothing covers unauthenticated request volume (Workers, Durable Object and D1 billing) against public paths; the volume alert covers detection, and the threat model's new boundary rows say what else guards it.
- Logs are personal data if they hold any; the allowlist is the guard. Retention must not outlive D-39 and D-99's promises.
- Plan (approved 2026-12-10, `development/backlog/plans/OPS-0004.md`): four PRs in the order alerts, logger (Motifs and mail capture), Workers Logs config, Cadence and Fermata. PRs 3 and 4 widen `paths:` to the Workers' `wrangler.jsonc`, `rules.mjs` and Cadence's and Fermata's log modules once CAD-0003 PR 2, FER-0004 and the FER-0003 chain have merged, so no two in-flight stories list the same files. D-305 and D-306 land as PROPOSED entries in PR 1.
- `development/runbooks/incidents/flood-on-antiphon-or-fugue.md` and `development/runbooks/incidents/model-cost-spike.md` are in paths because OPS-0006's runbook check refuses its `(planned: OPS-0004)` marker once this story's PR notes exist; replace the marker with the real command or runbook.

## Out of scope
Uptime checks from outside (OPS-0003's live checks run nightly), backups (OPS-0005), incident runbooks beyond the alerts (OPS-0006).
