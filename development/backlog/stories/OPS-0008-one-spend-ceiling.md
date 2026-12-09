---
id: OPS-0008
context: Platform
epic: OPS
title: One spend ceiling for every model call, shared across the chat and every Motif
type: security
wave: null   # after CAD-0002
branch: story/OPS-0008-one-spend-ceiling
model_tier: top
paths:
  - edge/packages/spend/**
  - edge/workers/cadence/src/shell/spend/**
  - edge/workers/cadence/test/spend/**
  - development/runbooks/incidents/model-cost-spike.md
depends_on: [CAD-0002, OPS-0004, OPS-0006]
decisions: [D-29, D-06, D-38, D-47]
blocked_by_oq: []
acceptance:
  - "Given the chat, Antiphon's triage and Fugue's moderation all call models, when their combined spend for the day reaches the account ceiling, then every caller gets the same refusal and falls back to its documented no-model behaviour"
  - "Given each caller's own daily cap is lower than the ceiling, when that caller reaches it, then only that caller stops"
  - "Given the ceiling is reached, when the Owner is alerted, then the alert says which caller spent what"
  - "Given a new day, when the counter resets, then callers resume without a deploy"
security:
  - "Given an attacker drives one caller to its cap, when other callers run, then they still have budget, because each cap is below the ceiling"
  - "Given the counter's store errors, when a caller asks for budget, then it is refused (fail closed)"
tasks:
  - shared counter (Durable Object) with per-caller and account totals, figures from config
  - client package each model caller uses
  - wire the chat first; Antiphon and Fugue adopt it in their triage and moderation stories
---

## Intent
No mix of public traffic can run up the model bill past one number the Owner sets. Today each model caller has its own cap (D-29 for the chat; Antiphon's and Fugue's for their models), but nothing ties them to one ceiling, and Cloudflare has no hard budget for Workers AI.

## Notes
- The plan proposes a decision that sets this rule; figures stay in config.
- ANT-0004, FUG-0006 and OVT-0005 adopt the client when they're built; their surveys should find this story's package.
- `development/runbooks/incidents/model-cost-spike.md` is in paths because OPS-0006's runbook check refuses its `(planned: OPS-0008)` marker once this story's PR notes exist; replace the marker with the real command or runbook.

## Out of scope
Account billing notifications (OPS-0004).
