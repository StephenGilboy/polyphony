---
id: CAD-0016
context: Gateway
epic: CAD
title: Cadence lists and calls the added Motifs behind Segue, each with its own state
type: security
wave: null   # after FER-0023 and KIT-0011
branch: story/CAD-0016-added-motifs-behind-one-binding
model_tier: top
paths:
  - edge/workers/cadence/**
  - crates/counterpoint/src/health/**
  - crates/counterpoint/src/health.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/segue/**
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/live/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FER-0023, KIT-0011]
decisions: [D-02, D-10, D-24, D-60, D-61, D-379, D-418, D-456, D-460]
blocked_by_oq: []
acceptance:
  - "Given an app that holds an added Motif's Scope, when it lists Tools, then that Motif's Tools are there in the approved words, and a call reaches it"
  - "Given a Motif was approved and is ready, then an app that is given its Scope sees it without a deploy of Cadence"
  - "Given Segue doesn't answer, then every added Motif is Offline, every built-in one is as before, and nobody has to sign in again"
  - "Given one added Motif isn't ready, then only that one is Offline"
  - "Given a Motif was removed, then it is gone from the registry, the Tool list and the status at the next probe"
  - "Given the Owner's status Tool, then it shows each added Motif the caller's Scopes can see"
  - "Given no added Motif, then Cadence answers exactly as it did before"
security:
  - "Given a caller without an added Motif's Scope, when it lists, calls or asks for status, then every answer is the one for a Motif that doesn't exist, whatever state it is in"
  - "Given Segue names a Motif with a reserved id or a built-in Motif's, then it is left out"
  - "Given Segue names a Tool or Scope outside a Motif's own id, or sends a list that is too long or malformed, then the whole answer is refused and counts as no answer"
  - "Given a malformed or missing answer, then no registry entry is removed"
  - "Given a write Tool of an added Motif, then a timeout says that the change may have gone through (D-404)"
  - "Given the site's chat, the page reader or any Visitor, then none can reach an added Motif"
  - "Given a probe, then no sandbox is started"
tasks:
  - "PR 1: registry entries that can come and go, and one binding that holds many"
  - "PR 2: the probe asks Segue, and all go Offline together"
  - "PR 3: listing and calling for a Grant with an Installed Scope"
  - "PR 4: staging and the live checks"
---

## Intent
To the Owner's agents, an added Motif is simply there beside the built-in ones. When something is wrong with it, only it is missing.

## Interface
```
Segue.motifs() -> [{ motif, installation, version, manifest, ready }]     the version that answers now, a stand-in included
```

## Notes
- Today a Motif is a binding named `MOTIF_*`: the probe, the snapshot, the breaker, the Owner's switch and the routing all rely on that. This is the largest change Cadence has had since the registry.
- The binding to Segue isn't named `MOTIF_*`, so nothing takes it for a Motif by accident.
- Fermata already names Installed Scopes on each token check (FER-0023's PR 1). This story adds the list and the way there.
- The Owner's terminal switch (CAD-0008) stays for built-in Motifs. An added one is paused on its own page.

## Out of scope
Forms are passed on as for any Motif, if the kit ever offers them. Panels (FU-898). Motif views (parked, D-434).
