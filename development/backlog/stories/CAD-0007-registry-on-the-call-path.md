---
id: CAD-0007
context: Gateway
epic: CAD
title: Registry on the call path - fail fast and skip a failing manifest
type: edge
wave: null   # after CAD-0006
branch: story/CAD-0007-registry-call-path
model_tier: top
paths:
  - edge/workers/cadence/src/domain/**
  - edge/workers/cadence/src/shell/**
  - edge/workers/cadence/test/**
depends_on: [CAD-0006]
decisions: [D-60, D-02, D-24, D-30, D-32, D-35, D-37]
blocked_by_oq: []
acceptance:
  - "Given one Motif is Offline, when a client lists Tools, then that Motif's Tools are absent and every other permitted Tool is listed"
  - "Given one Motif is Offline or Disabled, when a client calls its Tool with the right Scope, then it gets a generic temporarily-unavailable error and the Motif is not contacted"
  - "Given a Degraded Motif, when a client calls its Tool, then the call is made as usual"
  - "Given one Motif's manifest fetch fails or is refused, when an isolate loads manifests, then that Motif is left out and logged once, every other Motif lists, and the isolate retries it after a backoff"
  - "Given the registry records a new manifest digest, when an isolate next reads the snapshot, then it reloads that Motif's manifest"
  - "Given transport failures or timeouts to one Motif reach the isolate breaker's threshold, when the next call to it arrives, then it fails fast until the cool-down ends or a newer snapshot arrives, and other Motifs' calls are unaffected"
  - "Given the Owner disables a Motif, when the isolate's cached snapshot expires, then calls to that Motif fail fast"
  - "checks on a call run in D-60's order through one Counterpoint function: Lockdown, unknown Tool, Scope, then availability"
security:
  - "Given a token without a Motif's Scope, when it calls that Motif's Tool, then the answer is the same 403 whether the Motif is Online, Offline or Disabled"
  - "Given the registry can't be read and the isolate holds no snapshot, or one older than the maximum age, when a Tool call arrives, then Cadence refuses it with 503 instead of ignoring a possible Disabled flag"
  - "Given a Visitor sending calls built to fail (bad arguments, refused input, Tool errors), when they are answered, then the Motif's state does not move for anyone"
  - "Given a Visitor whose calls time out by design, when the isolate breaker opens, then the effect stays within that isolate and ends at the capped cool-down or the next snapshot"
  - "Given an open isolate breaker, when the registry says Disabled or the snapshot changes, then the breaker never re-enables a Motif and only narrows"
  - "Given a client that sends many calls to an Offline Motif, when they arrive, then none reaches the Motif and none writes to the registry"
  - "Given a Motif that answers slowly on purpose, when calls time out, then the isolate breaker opens for that Motif and other Motifs' calls are unaffected"
  - "Given a temporarily-unavailable answer, when the client reads it, then it names no internal reason, threshold or probe detail"
tasks:
  - "snapshot cache per isolate with the configured lifetime"
  - "manifest loader: per-binding fetch with timeout, skip and backoff, digest-driven reload"
  - "call path: Counterpoint's ordered check, then fail fast or forward"
  - "isolate breaker through Counterpoint's breaker_step"
---

## Intent
A Motif that is down or switched off costs a client one quick, clear error instead of a timeout, never takes the other Motifs down with it, and never reveals anything a caller couldn't already see (D-60).

## Notes
Read the snapshot and the Lockdown flag (FER-0009) together if the plan can, so a request makes one Durable Object read. `paths:` is wide because this story touches Cadence's request handling throughout; the plan should narrow it. It must not run at the same time as another Cadence story.

## Out of scope
Cadence's own Tools and the Owner's switches (CAD-0008).
