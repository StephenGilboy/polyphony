---
id: CAD-0004
context: Gateway
epic: CAD
title: Per-Grant rate limits and last-used recording
status: done
type: security
wave: null   # after CAD-0003, FER-0002 and FER-0004
branch: story/CAD-0004-grant-limits
model_tier: top
paths:
  - edge/workers/cadence/src/domain/grant_limit.ts
  - edge/workers/cadence/src/domain/last_used.ts
  - edge/workers/cadence/src/shell/grant_limit.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/shell/authority.ts
  - edge/workers/cadence/src/shell/auth/fermata.ts
  - edge/workers/cadence/src/shell/log.ts
  - edge/workers/cadence/src/index.ts
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/fermata/src/shell/storage/last-used.ts
  - edge/workers/fermata/test/storage/**
  - edge/packages/counterpoint/src/index.ts
  - crates/counterpoint-wasm/**
  - edge/packages/testkit/src/authority*
  - edge/packages/testkit/src/environments.ts
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/repo-settings/settings.json
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - .github/workflows/deploy.yml
  - development/self-hosting.md
  - development/runbooks/deploy.md
depends_on: [CAD-0003, FER-0002, FER-0004]
decisions: [D-09, D-26, D-82, D-02, D-06, D-24, D-30, D-32, D-33, D-35, D-42, D-46, D-60, D-327]
blocked_by_oq: []
acceptance:
  - "Given a Grant within its limit, when it calls Cadence, then the call goes through as before"
  - "Given a Grant over its limit, when it calls Cadence, then it gets 429 with a Retry-After and no Motif is contacted"
  - "the limit is keyed by the Grant from Fermata's answer, uses the Workers Rate Limiting binding, and its numbers come from environment config"
  - "the limit check runs after the token is accepted and before any Motif is contacted, and the plan fixes where it sits among D-60's checks"
  - "Cadence exposes the limit as a function of a Grant id, so OVT-0003 can apply it to the chat Grant with no second implementation"
  - "Given a call with an accepted token, then Cadence records the Grant's last-used time with Fermata, at most once per D-09's interval per Grant"
  - "recording last-used never delays or fails the call it came from"
  - "no last-used is recorded for the chat Grant"
  - "staging's and production's limits are their own namespaces and config"
security:
  - "Given a client that sends headers naming a Grant, a Subject or a client IP, when Cadence picks the limit key, then only the Grant from Fermata's answer counts"
  - "Given one Visitor who spreads calls across many Grants, when they flood Cadence, then each Grant is limited on its own and the plan records the worst case for one Subject given FER-0003's sign-in limits"
  - "Given the rate-limiting binding errors, when a call arrives, then Cadence refuses it with a generic error and logs it, rather than letting it through unlimited"
  - "Given a revoked, expired or forged token, when it is presented, then no last-used is recorded and no limit counter for a real Grant moves"
  - "Given a burst of calls on one Grant across isolates, when last-used is recorded, then Fermata's write stays within D-09's interval and a delayed write never moves last-used backwards"
  - "Given recording last-used fails, when the call finishes, then the client gets its normal answer, the failure is logged, and the Grant's expiry is unchanged"
  - "Given a Grant over its limit, when it calls Cadence, then the Motif registry is never read"
  - "Given a 429, when the client reads it, then it says nothing about other Grants, the configured numbers, or any Motif"
  - "Given the repo, the deploy log and the response bodies, then no limit number appears in any of them (D-06)"
tasks:
  - "PR 1: GRANT_LIMIT binding and the staging-only deploy variable POLYPHONY_CADENCE_GRANT_LIMIT (CONDITIONAL_VARS, RATELIMIT_FILLS), numbers in config"
  - "PR 2: pure limit decision in Cadence's domain (domain/grant_limit.ts); the binding call in the shell; 429 with a fixed Retry-After; fail closed"
  - "PR 3: last-used through the TokenAuthority's recordUse, throttled per isolate, and Fermata's write guarded to D-09's minute"
  - Workers-pool tests with Fermata bound, including the 429 and the throttle
---

## Intent
One Grant can't flood Cadence or the Motifs behind it, and every person can see when each of their connections was last used, without that bookkeeping ever slowing or breaking a call (D-09, OQ-05).

## Interface
```ts
// A starting point; the plan shapes it.
export type LimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };
export function checkGrantLimit(env: Env, grant: string): Promise<LimitDecision | { unavailable: true }>;
// TokenAuthority gains:
recordUse(grant: string): Promise<void>; // rejects only on a throw or timeout
```

## Notes
- Proceeds on OQ-05's default: Cadence limits calls per Grant with the Workers Rate Limiting binding, numbers in config outside the repo. FER-0003 is the other half of OQ-05.
- Last-used lives in Fermata's D1 (D-26, FER-0002); Cadence only reports it. Whether the report rides on the validation call or is its own call is the plan's choice with FER-0004's.
- The Rate Limiting binding counts per location and is approximate; the plan says what that means for the worst case.
- Whether unauthenticated requests also need a limit (each one costs a Fermata call) is for the plan; if so, a keyed hash of the client IP as D-83 does, never the IP itself.
- OPS-0003 replays the 429 on staging.
- Research (D-42): Cloudflare's Rate Limiting binding docs and changelog; the OWASP API Security Top 10 on resource consumption.

## Out of scope
Overture's own chat limits and spend cap (OVT-0005). Fermata's sign-in limits (FER-0003). Showing last-used to people (FER-0005).
