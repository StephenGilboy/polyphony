---
id: CTR-0004
epic: CTR
title: Counterpoint call rules - routing, manifest checks and claim issuing
type: domain
wave: 4
branch: story/CTR-0004-call-rules
model_tier: top
paths:
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/calls_*.rs
depends_on: [CTR-0002]
decisions: [D-02, D-03, D-04, D-09, D-17, D-24]
blocked_by_oq: []
acceptance:
  - "route returns the MotifId of a Tool whose motif part matches a bound Motif"
  - "route refuses a Tool whose Motif is not bound, and a Tool the bound Motif's manifest does not list"
  - "accept_manifest refuses a manifest whose MotifId differs from the binding's MotifId"
  - "accept_manifest refuses a manifest whose contract major version differs from CONTRACT_VERSION"
  - "claims_for_call produces claims whose audience is the routed Motif, whose scopes are the token scopes intersected with the Motif's scopes, and whose lifetime is 30 seconds"
  - "claims_for_call never includes a Scope belonging to another Motif (property test)"
  - "last_used_due is true when nothing was written or the last write is 60 seconds or more old, false otherwise"
tasks:
  - calls.rs module in counterpoint
  - BoundMotifs registry built from (MotifId, ToolManifest) pairs via accept_manifest
  - route, claims_for_call, last_used_due
  - CallError variants added to CounterpointError
---

## Goal
Every decision Cadence makes about a call, as pure Counterpoint functions Cadence's Worker calls through the one WASM package (D-24). They live in Counterpoint rather than a Cadence crate so there is one Rust core and one WASM build, and so private Motifs' tests can use the same rules.

## Interface

```rust
pub struct BoundMotifs { /* BTreeMap<MotifId, ToolManifest> */ }
impl BoundMotifs {
    pub fn new() -> Self;
    pub fn accept_manifest(&mut self, binding: MotifId, manifest: ToolManifest) -> Result<(), CounterpointError>;
    pub fn manifests(&self) -> Vec<&ToolManifest>;
    pub fn route(&self, tool: &ToolName) -> Result<(&MotifId, &ToolSpec), CounterpointError>;
}

pub struct CallContext { pub issuer: String, pub subject: SubjectId, pub grant: GrantId, pub token_scopes: ScopeSet, pub request: RequestId }
pub const CLAIM_LIFETIME_SECS: u64 = 30;
pub fn claims_for_call(ctx: &CallContext, motif: &MotifId, now: UnixSeconds) -> Result<ScopeClaims, CounterpointError>;

pub const LAST_USED_INTERVAL_SECS: u64 = 60;
pub fn last_used_due(last_written: Option<UnixSeconds>, now: UnixSeconds) -> bool;

// New CounterpointError variants:
// UnknownMotif(MotifId), UnknownTool(ToolName), ManifestMotifMismatch { binding: MotifId, manifest: MotifId },
// IncompatibleContract { motif: MotifId, theirs: ContractVersion, ours: ContractVersion }
```

## Notes
`claims_for_call` narrows the token's Scopes to the target Motif's, so a Motif never learns what else the caller may do. The Scope check against the Tool happens twice on purpose: Cadence refuses early with a 403 and step-up hint, and the Motif refuses again with `authorize_call`.
