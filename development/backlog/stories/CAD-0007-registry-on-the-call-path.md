---
id: CAD-0007
context: Gateway
epic: CAD
title: Registry on the call path - fail fast and skip a failing manifest
status: done
type: edge
wave: null   # after CAD-0006
branch: story/CAD-0007-registry-call-path
model_tier: top
paths:
  - edge/workers/cadence/src/domain/**
  - edge/workers/cadence/src/shell/**
  - edge/workers/cadence/test/**
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/health.rs
  - crates/counterpoint/src/health/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/src/**
  - edge/packages/counterpoint/test/**
  - development/threat-model.md
  - development/architecture.md
  - GLOSSARY.md
  - development/backlog/followups/**
depends_on: [CAD-0006]
decisions: [D-60, D-02, D-24, D-30, D-32, D-35, D-37, D-160, D-360, D-390, D-391, D-392]
blocked_by_oq: []
acceptance:
  - "Given one Motif is Offline, when a client lists Tools, then that Motif's Tools are absent and every other permitted Tool is listed"
  - "Given one Motif is Offline or Disabled, when a client calls its Tool with the right Scope, then it gets a generic temporarily-unavailable error and the Motif is not contacted"
  - "Given a Degraded Motif, when a client calls its Tool, then the call is made as usual"
  - "Given one Motif's manifest fetch fails or is refused at the probe, when a client lists Tools, then that Motif's Tools are absent, every other Motif lists, and no isolate calls any Motif's manifest()"
  - "Given the registry records a new manifest digest, when an isolate next reads the snapshot, then it routes and lists by the new manifest, and keeps no Tool the old one had and the new one doesn't"
  - "Given the probe accepts a manifest, when the registry records it, then the snapshot carries that manifest's text with its digest, written together"
  - "Given a newly bound Motif, or one whose manifest was never accepted, when a client lists Tools or calls one of its Tools, then none is listed, every token gets the unknown-Tool answer, and no probe is started by the request"
  - "Given a readable registry that holds no Motif, when a client lists Tools on /mcp or through the chat, then the answer is an empty list, and a Tool call gets the unknown-Tool answer"
  - "Given transport failures or timeouts to one Motif reach the isolate breaker's threshold, when the next call to it arrives, then it fails fast until the cool-down ends or a newer snapshot arrives, and other Motifs' calls are unaffected"
  - "Given the Owner disables a Motif, when the isolate's cached snapshot expires, then calls to that Motif fail fast"
  - "checks on a call run in D-60's order through one Counterpoint function: Lockdown, then (when no snapshot is held) registry unavailable, then unknown Tool, Scope, then availability"
security:
  - "Given a token without a Motif's Scope, when it calls that Motif's Tool, then the answer is the same 403 whether the Motif is Online, Offline or Disabled"
  - "Given the registry can't be read and the isolate holds no snapshot, or one older than the maximum age, when a Tool call arrives, then Cadence refuses it with 503 instead of ignoring a possible Disabled flag"
  - "Given a Visitor sending calls built to fail (bad arguments, refused input, Tool errors), when they are answered, then the Motif's state does not move for anyone"
  - "Given a Visitor whose calls time out by design, when the isolate breaker opens, then the effect stays within that isolate and ends at the capped cool-down or the next snapshot"
  - "Given an open isolate breaker, when the registry says Disabled or the snapshot changes, then the breaker never re-enables a Motif and only narrows"
  - "Given a client that sends many calls to an Offline Motif, when they arrive, then none reaches the Motif and none writes to the registry"
  - "Given a Motif that answers slowly on purpose, when calls time out, then the isolate breaker opens for that Motif and other Motifs' calls are unaffected"
  - "Given a temporarily-unavailable answer, when the client reads it, then it names no internal reason, threshold or probe detail"
  - "Given an isolate holding no snapshot, when any Tool name is called with any token, then the answer is the same 503"
  - "Given a Motif that throws on certain arguments, when a Visitor sends them, then at most that isolate's breaker for that Motif opens, until its cool-down"
  - "Given stored manifest text whose digest differs from the registry's, when an isolate builds its routing table, then that Motif's Tools are left out"
tasks:
  - "snapshot cache per isolate with the configured lifetime"
  - "routing table from the snapshot's manifests (Counterpoint's BoundMotifs::from_snapshot), rebuilt when digests change; the registry stores accepted manifest text"
  - "retire MANIFEST_TIMEOUT_MS and MANIFEST_RETRY_MS with a source test (FU-812)"
  - "call path: Counterpoint's ordered check, then fail fast or forward"
  - "isolate breaker through Counterpoint's breaker_step"
---

## Intent
A Motif that is down or switched off costs a client one quick, clear error instead of a timeout, never takes the other Motifs down with it, and never reveals anything a caller couldn't already see (D-60).

## Notes
Read the snapshot and the Lockdown flag (FER-0009) together if the plan can, so a request makes one Durable Object read. `paths:` is wide because this story touches Cadence's request handling throughout; the plan should narrow it. It must not run at the same time as another Cadence story.

Plan (development/backlog/plans/CAD-0007.md): a chain of four PRs; PR 3 is stacked on PR 2 and they merge together; FUG-0011 PR 4 lands first; PR 2 and PR 3 merge only after a production release carries PR 1 (Release gate).

## Out of scope
Cadence's own Tools and the Owner's switches (CAD-0008).
