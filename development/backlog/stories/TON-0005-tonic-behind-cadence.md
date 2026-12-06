---
id: TON-0005
context: Profile
epic: TON
title: Tonic behind Cadence on staging, deployed by the pipeline, with live checks
type: edge
wave: null   # after CAD-0003, CTR-0005, TON-0002, TON-0003, OPS-0003
branch: story/TON-0005-behind-cadence
model_tier: top
paths:
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/motif-tonic/wrangler.jsonc
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/tests/policy_*.rs
  - development/scripts/deploy/**
  - development/live/tonic/**
depends_on: [TON-0002, TON-0003, CAD-0003, CTR-0005, OPS-0003]
decisions: [D-02, D-10, D-17, D-24, D-35, D-38, D-46, D-47]
blocked_by_oq: []
acceptance:
  - "tonic:read is in the Public scope set, decided by Counterpoint's grantable-scopes function and nowhere else"
  - "Cadence gains a service binding to polyphony-motif-tonic-<environment>, and no Cadence source file changes (product O3)"
  - "the deploy pipeline deploys motif-tonic to staging and, after approval, production, before Cadence, like every Motif"
  - "Given a Visitor's Grant with the Public scope on staging, when the client lists tools, then the Tonic Tools are listed and no Private Tool is"
  - "Given the same Grant, when tonic.profile is called on staging, then the answer carries the current staging Profile version"
  - "the live checks (OPS-0003) add a Tonic suite that runs through Access with the CI service token after each staging deploy"
security:
  - "Given a Grant without tonic:read, when it calls a Tonic Tool by name on staging, then 403 insufficient_scope and Tonic is never contacted"
  - "Given a staging token, when it is used against production, then it is refused (audience differs)"
  - "Given Tonic's binding, when the deploy config is checked, then only Cadence binds to Tonic"
  - "Given a call with Tool arguments that try to smuggle claims or headers, when it reaches Tonic, then Tonic sees only Cadence's signed claims"
  - "Given Tonic is unreachable or slow, when a Tonic Tool is called through Cadence, then the client gets a generic error and nothing internal"
  - "Given the live checks run in public CI, then they assert only on versions, shapes and refusals, and never print profile text"
tasks:
  - add tonic:read to the Public scope set in Counterpoint (with CTR-0005's tests)
  - service binding in Cadence's wrangler.jsonc per environment
  - add motif-tonic to the deploy order
  - live-check suite for Tonic
---

## Intent
Make Tonic reachable the way every Motif should be, by adding a binding and a Scope and nothing else, and prove it works end to end on staging before the first public launch (CAD-0005).

## Out of scope
The production deploy (CAD-0005, Stephen's approval, D-47). Writing the first real Profile document (Stephen, before CAD-0005).
