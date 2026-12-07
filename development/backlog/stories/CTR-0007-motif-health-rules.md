---
id: CTR-0007
context: Contract
epic: CTR
title: Motif health rules - states, circuit breaker and what is routable
type: domain
wave: null   # after CTR-0004
branch: story/CTR-0007-motif-health
model_tier: top
paths:
  - crates/counterpoint/src/health.rs
  - crates/counterpoint/src/health/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/health_*.rs
  - crates/counterpoint/schema/motif_health*.schema.json
  - GLOSSARY.md
  - requirements/decisions.md
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
depends_on: [CTR-0004, CTR-0005]
decisions: [D-60, D-61, D-03, D-06, D-24, D-30, D-32, D-35]
blocked_by_oq: []
acceptance:
  - "Given an Online Motif, when a probe fails, then it becomes Degraded with the probe's reason"
  - "Given a Degraded Motif, when failed probes reach the opening threshold, then it becomes Offline"
  - "Given an Offline Motif, when a probe succeeds, then it becomes Degraded, and it becomes Online only after the closing threshold of successful probes"
  - "Given any state, when the Owner disables a Motif, then it is Disabled, and no probe or isolate breaker moves it out"
  - "Given a Disabled Motif, when the Owner enables it, then it becomes Offline with a probe due at once"
  - "Given a probe whose manifest is malformed, names another Motif or has an incompatible Contract version, then it counts as a failed probe with that reason"
  - "Given a successful probe whose manifest digest differs from the last accepted one, then the transition records manifest_changed"
  - "routable is true only for Online and Degraded, and visible_tools_available drops the Tools of every other Motif (property test: it never returns a Tool that visible_tools would not)"
  - "motif_status_for returns only Motifs whose Tools the Scope set can see, and adds reasons, digests and history only when the set holds cadence:admin"
  - "the registry's history keeps at most its fixed number of transitions, oldest dropped first"
  - "cadence is a reserved Motif id: accept_manifest refuses a binding or manifest named cadence"
  - "Given an isolate's own breaker, when transport failures or timeouts to a Motif reach its threshold, then that Motif's calls fail fast in that isolate until the cool-down ends or a newer snapshot arrives, and Tool errors or refused input never count"
  - "thresholds come in as a HealthPolicy value and none is a constant in the crate"
security:
  - "Given a Scope set without a Motif's Scope, when its status is asked for, then that Motif is absent, the same whether it is Online, Offline or Disabled"
  - "Given a caller who makes its own calls fail (bad arguments, refused input, Tool errors), when the isolate breaker folds them, then they never count toward opening the circuit"
  - "Given failure counts near the integer limit, or a now earlier than the last change, when folded, then counts saturate and the state and cool-down do not move backwards or panic"
  - "Given a Disabled Motif, when anything but the Owner's Enable is folded, then it stays Disabled"
  - "Given any sequence of probes, isolate outcomes and Owner actions (property test), when folded, then a Tool that visible_tools does not allow is never routable"
  - "Given a binding whose name differs from cadence only by case or a look-alike character, when its manifest is accepted, then it is refused, not normalised"
  - "Given a HealthPolicy with a zero or inverted threshold, when it is built, then it is refused, so a typo can't hold every circuit open or closed"
tasks:
  - "health module: MotifState, Reason, ProbeOutcome, IsolateBreaker, CallFailure, OwnerAction, HealthPolicy, MotifHealth, Transition"
  - "fold(health, event, now, policy) returning the new health and any Transition"
  - "routable, visible_tools_available, motif_status_for"
  - "reserve cadence in accept_manifest"
  - "JSON Schema export for the registry snapshot and the status answer"
  - "Glossary: Motif registry, Motif state, Probe, Circuit breaker, Manifest digest"
---

## Intent
Every rule about whether a Motif is up, and what that means for routing, as pure Counterpoint functions, so Cadence's registry is a thin shell and the rules are tested once (D-60, D-24). Health can only ever narrow what a Scope set reaches.

## Interface

```rust
pub enum MotifState { Online, Degraded, Offline, Disabled }
pub enum ProbeOutcome { Accepted { digest: ManifestDigest, latency_ms: u32 }, Refused(Reason), Failed(Reason) }
pub enum CallFailure { Transport, Timeout }   // the only outcomes an isolate breaker counts
pub fn breaker_step(b: &IsolateBreaker, f: Option<CallFailure>, now: UnixSeconds, p: &HealthPolicy) -> IsolateBreaker;
pub enum OwnerAction { Disable, Enable }
pub struct HealthPolicy { /* thresholds, from config; built with checks */ }
pub fn fold(h: &MotifHealth, e: &HealthEvent, now: UnixSeconds, p: &HealthPolicy) -> (MotifHealth, Option<Transition>);
pub fn routable(state: MotifState) -> bool;
pub fn visible_tools_available<'a>(manifests: &'a [ToolManifest], health: &Registry, scopes: &ScopeSet) -> Vec<&'a ToolSpec>;
pub fn motif_status_for(health: &Registry, manifests: &[ToolManifest], scopes: &ScopeSet) -> Vec<MotifStatus>;
```

## Notes
- The ordering of checks on a call (Lockdown, unknown Tool, Scope, availability) is D-60's; the plan should give Cadence one Counterpoint function that applies it, so TypeScript can't reorder it.
- A pure fold over events fits P-1; storage of the events is the Durable Object's (CAD-0006).

## Out of scope
Storage, the Cron Trigger, isolate caching (CAD-0006, CAD-0007). Cadence's Tool manifest (CAD-0008).
