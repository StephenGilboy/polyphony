---
id: CAD-0004
context: Gateway
epic: CAD
title: Per-Grant rate limiting and last-used recording
type: edge
wave: 10
branch: story/CAD-0004-rate-limit-last-used
model_tier: top
paths:
  - edge/workers/cadence/**
  - development/live/**
  - development/scripts/infra/lib/static-checks.mjs
depends_on: [CAD-0003]
decisions: [D-06, D-09, D-24, D-30, D-32, D-35, D-46, D-47, D-82]
blocked_by_oq: [OQ-05]
acceptance:
  - "Given a Grant within its limit, when it makes MCP requests, then they are served as before"
  - "Given a Grant past its limit, when it makes a request, then Cadence answers too many requests with Retry-After, and no Motif is contacted"
  - "limits are per Grant through the Workers Rate Limiting binding, with numbers kept in config per environment, never in the repo (OQ-05, D-06)"
  - "the limit's key is the Grant id Fermata returned for the token, never anything the client sends"
  - "Given a call is served, when Counterpoint's last_used_due says a write is due, then Cadence calls Fermata's recordLastUsed after the response, so a busy Grant writes at most once a minute per isolate (D-09)"
  - "Given recording last-used fails, then the call still succeeds and the failure is logged once"
  - "the reserved chat Grant is rate limited the same way and never gets a last-used write (D-82; used by OVT-0003)"
  - "the Rate Limiting resource is named polyphony-cadence-<environment> and added to the naming rule's reviewed list (FU-134)"
security:
  - "Given an attacker with a valid token, when they flood Cadence, then past the limit no Motif sees their calls and other Grants are served normally"
  - "Given a client that sends headers or arguments naming another Grant, then the limit and last-used still use only the validated Grant"
  - "Given a refused token, then no limit counter is spent and no last-used is written"
  - "Given the rate-limit binding errors, then Cadence answers 503 rather than skipping the limit (fail closed)"
  - "Given the live suite on staging, then it checks a limit with staging's own config and never reads a production number"
tasks:
  - rate-limit check after token validation and before routing; Retry-After
  - last-used through Counterpoint's last_used_due and Fermata's recordLastUsed in waitUntil
  - live checks
---

## Intent
A token can't be used to hammer the Motifs, and every Grant shows when it was last used (D-09), without turning each call into a write.

## Notes
- The Rate Limiting binding counts per location and is approximate; the plan records what that means for the limit, and Fermata's sign-in limits bound how many Grants one person can make (FER-0003).
- Whether tools/list counts toward the limit as well as tools/call is the plan's call; the default counts every authenticated request.

## Out of scope
Fermata's sign-in limits (FER-0003). Overture's chat limits (OVT-0005).
