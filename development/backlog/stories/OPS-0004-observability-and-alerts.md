---
id: OPS-0004
context: Platform
epic: OPS
title: Observability and alerts - logs without personal data, error and spend alerts to the Owner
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
  - development/runbooks/alerts.md
  - edge/packages/logging/**
  - development/runbooks/incidents/flood-on-antiphon-or-fugue.md
  - development/runbooks/incidents/model-cost-spike.md
depends_on: [INFRA-0004, INFRA-0005, OPS-0006]
decisions: [D-47, D-06, D-39, D-29, D-46, D-20]
blocked_by_oq: []
acceptance:
  - "Given any Worker, when it is deployed, then its logs are on with a retention no longer than the shortest visitor-data retention, and its wrangler config is checked for that"
  - "Given a Worker logs an event, when it goes through the shared logger, then it carries the request id, Worker, environment and outcome, and fields not on the logger's allowlist are dropped"
  - "Given production's error rate for a Worker rises above its configured threshold, when the alert evaluates, then the Owner is notified at the configured destination"
  - "Given account usage passes the configured spend threshold, when Cloudflare's billing notification fires, then the Owner is notified, for every environment's spend together"
  - "Given the notification policies, when OpenTofu plans with no changes, then the drift check is clean, so every alert is code"
  - "Given an alert, when the Owner opens the alerts runbook, then it says what the alert means and the first three things to check"
security:
  - "Given a request that carries an email, token, Message text or Response text, when any Worker logs about it, then none of those values appear in the log"
  - "Given an attacker floods a public path, when the volume alert fires, then it reaches the Owner without sending any request content"
tasks:
  - shared structured logger with a field allowlist and tests (edge/packages/logging)
  - Workers Logs on, with sampling and retention set per environment from config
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
- `development/runbooks/incidents/flood-on-antiphon-or-fugue.md` and `development/runbooks/incidents/model-cost-spike.md` are in paths because OPS-0006's runbook check refuses its `(planned: OPS-0004)` marker once this story's PR notes exist; replace the marker with the real command or runbook.

## Out of scope
Uptime checks from outside (OPS-0003's live checks run nightly), backups (OPS-0005), incident runbooks beyond the alerts (OPS-0006).
