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
  - edge/workers/spend/**
  - edge/workers/overture/src/**
  - edge/workers/overture/test/**
  - edge/workers/overture/wrangler.jsonc
  - edge/pnpm-lock.yaml
  - edge/packages/backup/test/declarations.test.ts
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/**
  - .github/workflows/deploy.yml
  - development/live/overture/chat.mjs
  - development/self-hosting.md
  - development/architecture.md
  - development/threat-model.md
  - development/runbooks/alerts.md
  - development/runbooks/incidents/model-cost-spike.md
  - GLOSSARY.md
depends_on: [CAD-0002, OPS-0004, OPS-0006]
decisions: [D-29, D-06, D-13, D-20, D-38, D-47, D-305, D-331, D-387, D-421]
blocked_by_oq: []
acceptance:
  - "Given the chat, Antiphon's triage and Fugue's moderation all call models, when their combined spend for the day reaches the environment's ceiling, then every caller gets the same refusal and falls back to its documented no-model behaviour (proved here with the chat and the fake callers; ANT-0004 and FUG-0006 prove their own fallback)"
  - "Given each caller's own daily cap is lower than the ceiling, when that caller reaches it, then only that caller stops"
  - "Given the ceiling is reached, when the Owner is alerted, then the alert says which caller spent what: one alert for the first cap reached and one for the ceiling, at most two a day"
  - "Given a new day, when the counter resets, then callers resume without a deploy"
  - "Given models with different prices, when they spend, then one ceiling in micro-dollars counts them, each call rounded up"
  - "Given the budget is used up, when a visitor asks the chat, then it answers the exact budget refusal in the plan"
  - "Given a Worker that binds ai and not spend, when the environments check runs, then it is refused, with no exemption left"
  - "Given a changed figure, when the same commit's deploy runs again, then the running Worker uses it"
  - "Given a cap for a caller this commit doesn't know, when the deploy checks the limits, then it names it and goes on; a key that isn't shaped like a caller name is reported without being printed"
security:
  - "Given an attacker drives one caller to its cap, when other callers run, then they still have budget, because each cap is below the ceiling"
  - "Given the counter's store errors, when a caller asks for budget, then it is refused (fail closed)"
  - "Given many calls at once, when they reserve, then no reservation is granted past the ceiling"
  - "Given a call with no caller's entrypoint, or one that settles another caller's reservation, when it reaches the counter, then it is refused and nothing changes"
  - "Given a usage report whose total is larger than its parts, or has no parts, when it is settled, then the unexplained tokens are priced at the dearer rate; a report that fits the reserved tokens never counts for more than the reservation"
  - "Given a deploy, when it finishes or fails, then no figure of the limits is in its output"
  - "Given limits that are missing or malformed, when production is planned, then the run is refused before the approval"
  - "Given a call that throws, times out or reports no usage, when it ends, then its whole reservation stays counted"
  - "Given missing or malformed config, an unpriced model or a cap at or above the ceiling, when a caller asks, then nothing is spent"
  - "Given a flood of refusals, when the day ends, then at most two alerts were raised, and they hold no visitor data"
tasks:
  - PR 1, the package @polyphony/spend - prices, cost, bounds, client, paid, the fake, Glossary; nothing deploys
  - PR 2, the Worker spend - counter, one entrypoint per caller, the environments rules, deploy order, the privacy list; held, so nothing deploys
  - PR 3, limits and release - the private setting, required before production's approval; off held; after PLAT-0025 PR 2; needs Stephen's merge
  - PR 4, the Owner's mail - at most two a day
  - PR 5, the chat reserves through it - the budget refusal, the last exemption removed, live check, threat model, cost runbook
---

## Intent
No mix of public traffic can run up the model bill past one number the Owner sets. Today each model caller has its own cap (D-29 for the chat; Antiphon's and Fugue's for their models), but nothing ties them to one ceiling, and Cloudflare has no hard budget for Workers AI.

## Notes
- The plan (`plans/OPS-0008.md`) proposes D-421, which sets this rule. The figures are private settings (D-06), never in the repo.
- PR 3 waits for PLAT-0025 PR 2. That story isn't on `main` yet, so it isn't in `depends_on`; add it there when it is.
- ANT-0004 and FUG-0006 take the client. They may start after PR 1 and merge only after PR 3. The chat (OVT-0005) is wired here, in PR 5.
- The plan's "Notes for the build" lists what each PR must also do.
- `development/runbooks/incidents/model-cost-spike.md` is in paths because OPS-0006's runbook check refuses its `(planned: OPS-0008)` marker once this story's PR notes exist; replace the marker with the real command or runbook.

## Out of scope
Account billing notifications (OPS-0004).
