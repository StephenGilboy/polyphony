---
id: CTR-0011
context: Contract
epic: CTR
title: Signed claims are for one call - its Tool, its arguments and only the Scope it needs
status: done
type: security
wave: null   # after CTR-0010, CAD-0012 and CAD-0013
branch: story/CTR-0011-claims-for-one-call
model_tier: top
paths:
  - crates/counterpoint/Cargo.toml
  - Cargo.lock
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/claims.rs
  - crates/counterpoint/src/signing.rs
  - crates/counterpoint/src/digest.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/src/health/probe.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/own_tools.rs
  - crates/counterpoint/src/version.rs
  - crates/counterpoint/src/view.rs
  - crates/counterpoint/src/visibility.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/packages/testkit/src/claims.ts
  - edge/packages/testkit/test/claims.test.ts
  - edge/workers/motif-antiphon/src/index.ts
  - edge/workers/motif-antiphon/src/shell/motif.ts
  - edge/workers/motif-antiphon/test/**
  - edge/workers/motif-echo/src/index.ts
  - edge/workers/motif-echo/src/shell/motif.ts
  - edge/workers/motif-echo/test/**
  - edge/workers/motif-fugue/src/index.ts
  - edge/workers/motif-fugue/src/shell/motif.ts
  - edge/workers/motif-fugue/test/**
  - edge/workers/motif-repertoire/src/index.ts
  - edge/workers/motif-repertoire/src/shell/motif.ts
  - edge/workers/motif-repertoire/test/**
  - edge/workers/motif-tonic/src/index.ts
  - edge/workers/motif-tonic/src/shell/motif.ts
  - edge/workers/motif-tonic/test/**
  - development/templates/motif/README.md
  - development/templates/motif/worker/**
  - edge/workers/cadence/src/shell/call_motif.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/shell/page_read.ts
  - edge/workers/cadence/src/shell/public_chat.ts
  - edge/workers/cadence/test/**
  - development/threat-model.md
  - development/runbooks/deploy.md
  - development/runbooks/production-launch.md
  - development/backlog/epics/CTR.md
  - development/backlog/followups/**
  - GLOSSARY.md
depends_on: [CTR-0010, CAD-0012, CAD-0013]
decisions: [D-04, D-24, D-25, D-60, D-196, D-198, D-332, D-371, D-409]
blocked_by_oq: []
acceptance:
  - "Given a token holding several Scopes of a Motif, when Cadence issues claims for a Tool, then they carry only the Scope that Tool requires"
  - "Given a call, when Cadence signs its claims, then they name the Tool and carry one SHA-256 over the arguments, the client's capabilities, the requestState and the inputResponses, exactly as sent, an absent one told apart from an empty one"
  - "Given claims for a call, when a Motif is asked to authorize it, then Counterpoint compares the Tool and the hash with what the Motif received, before the Motif parses the arguments"
  - "Given a Motif whose accepted manifest declares a Contract version from before this change, when Cadence calls it, then the claims take the old form and the call works; given one that declares this version, then the new form"
  - "Given any mix of a Cadence and a Motif, each from the release before or the release after a step of this change, when Cadence calls the Motif with the manifest that Motif serves, then the call is answered"
  - "Once production runs a Cadence that names the call, the old form is retired: a Motif refuses claims that name no call, and Cadence leaves out a Motif whose Contract version can't read them, and refuses its probe for the same reason"
security:
  - "Given claims captured from a call to one Tool, when they are sent with another Tool of the same Motif that needs the same Scope, then the call is refused"
  - "Given claims captured from a call, when they are sent with other arguments, capabilities, requestState or inputResponses, or with one of them added, dropped, or moved into another's place, then the call is refused"
  - "Given a token with a read and a write Scope, when claims are built for a read Tool, then a write Tool of the same Motif refuses them"
  - "Given claims that name a call, when the call is taken out or changed, then the signature no longer verifies"
  - "Given claims naming a Tool of another Motif than their audience, when they are built or decoded, then they are refused"
  - "Given a Motif that passes on less than it received, then its calls are refused, never let through"
  - "Given any refusal here, then neither the answer nor the log holds the arguments or the hash, and the client can't tell it from any other refused call"
tasks:
  - "PR 1: claims carry only the Tool's Scope (FU-878)"
  - "PR 2: claims may name a call; every Motif checks it; Contract 0.2.2"
  - "PR 3: Cadence names the call for every Motif that can read it"
  - "PR 4, after PR 3 is live in production: the old form is retired"
---

## Intent
The claims Cadence signs should be good for the one call they were made for. Today, whoever got hold of them inside the service-binding network could, for 30 seconds, call the same Motif with other arguments or another Tool. That is an accepted risk while every Motif is ours, and stops being one when a Motif can come from another repository, so this lands before the first such Motif can be bound or installed. No call may fail because two Workers are on different sides of the change.

## Notes
Picks up FU-878 and FU-879. Stephen agreed to the change on 2026-12-22.

## Out of scope
Refusing an exact replay of the same call (the plan says why). FU-880, which is Fermata's. Anything about how outside Motifs are bound or installed.
