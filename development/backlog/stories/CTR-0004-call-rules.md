---
id: CTR-0004
context: Contract
epic: CTR
title: Counterpoint call rules - routing, manifest checks and claim issuing
status: done
type: domain
wave: 4
branch: claude/project-thread-z21whi-ctr-0004
model_tier: top
paths:
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/calls_*.rs
  - crates/counterpoint/src/visibility.rs
  - crates/counterpoint/src/manifest.rs
  - GLOSSARY.md
  - development/backlog/followups.md
depends_on: [CTR-0002]
decisions: [D-02, D-03, D-04, D-09, D-17, D-24, D-35]
blocked_by_oq: []
acceptance:
  - "route returns the bound MotifId and ToolSpec of a Tool its Motif's accepted manifest lists"
  - "route refuses a Tool whose Motif is not bound, and a Tool the bound Motif's manifest does not list, with the same UnknownTool refusal for both"
  - "accept_manifest refuses a manifest whose MotifId differs from the binding's MotifId"
  - "accept_manifest refuses a manifest whose contract version is not compatible with CONTRACT_VERSION (is_compatible_with)"
  - "BoundMotifs.claims_for_call, given a Tool name, produces claims whose audience is the Motif it routes to, whose scopes are the token scopes intersected with the Motif's scopes, and whose lifetime is 30 seconds; it refuses an unknown Tool with UnknownTool before checking Scope, and a Tool whose required Scope the token doesn't allow with ScopeNotGranted naming that Scope"
  - "claims_for_call never includes a Scope belonging to another Motif (property test)"
  - "last_used_due is true when nothing was written, the last write is 60 seconds or more old, or the last write is after now; false otherwise"
  - "motif_for_binding gives echo for MOTIF_ECHO and refuses any binding name that is not MOTIF_ followed by the upper-case form of a valid Motif id, and MOTIF_CADENCE with ReservedMotif"
  - "a refused manifest leaves every Motif bound before it, and BoundMotifs lists the visible tools of its manifests as visible_tools does"
security:
  - "Given a token whose Scopes don't include the Tool's required Scope (including one with none of the target Motif's Scopes), when claims are built for the call, then it is refused with ScopeNotGranted and no claims are issued"
  - "Given a Motif whose manifest declares Tools under another Motif's name, when the manifest is accepted, then it is refused so routing cannot be hijacked"
  - "Given two bindings that resolve to the same MotifId, when the second manifest is accepted, then it is refused"
  - "Given two binding names that differ only by case, whitespace or a look-alike character, when they are mapped to Motif ids, then only the exact upper-case form is accepted"
  - "Given a Tool name that differs from a listed Tool only by case or surrounding whitespace, when it is routed, then it is not found"
  - "Given a token scoped to one Motif that also holds another Motif's Scopes, when claims are built for a call, then they carry no Scope of the other Motif (property test)"
  - "Given a caller naming a Tool of an unbound Motif and one of a bound Motif that isn't listed, when routed, then both get the same refusal"
  - "Given a binding named MOTIF_CADENCE, when it is mapped to a Motif id, then it is refused, so no Motif can take Cadence's own Tool names"
  - "Given a now near the end of UnixSeconds, when claims are built, then it is refused with TimeOutOfRange, never wrapped or saturated"
tasks:
  - calls.rs module in counterpoint
  - motif_for_binding (exact MOTIF_ + upper-case Motif id; refuses MOTIF_CADENCE)
  - BoundMotifs registry built from (MotifId, ToolManifest) pairs via accept_manifest; manifests() iterator and visible_tools sharing one filter with the free visible_tools
  - route, BoundMotifs::claims_for_call (route, then Scope, then build), last_used_due
  - CallError variants added to CounterpointError
  - FU-024 (manifest.rs wording, visit_f64, ToolManifest::new doc) and the Glossary's Gateway section
  - follow-ups FU-140..142; FU-073 re-owned; FU-063 noted; FU-021 narrowed; FU-024 and FU-112 closed
---

## Intent
Every decision Cadence makes about a call, as pure Counterpoint functions Cadence's Worker calls through the one WASM package (D-24). They live in Counterpoint rather than a Cadence crate so there is one Rust core and one WASM build, and so private Motifs' tests can use the same rules.

## Interface
Amended by the approved plan (`development/backlog/plans/CTR-0004.md`).

```rust
pub fn motif_for_binding(name: &str) -> Result<MotifId, CounterpointError>;

pub struct BoundMotifs { /* BTreeMap<MotifId, ToolManifest> */ }
impl BoundMotifs {
    pub fn new() -> Self;
    pub fn accept_manifest(&mut self, binding: MotifId, manifest: ToolManifest) -> Result<(), CounterpointError>;
    pub fn manifests(&self) -> impl Iterator<Item = &ToolManifest>;
    pub fn visible_tools(&self, scopes: &ScopeSet) -> Vec<&ToolSpec>;
    pub fn route(&self, tool: &ToolName) -> Result<(&MotifId, &ToolSpec), CounterpointError>;
    pub fn claims_for_call(&self, ctx: &CallContext, tool: &ToolName, now: UnixSeconds) -> Result<ScopeClaims, CounterpointError>;
}

pub struct CallContext { pub issuer: Issuer, pub subject: SubjectId, pub grant: GrantId, pub token_scopes: ScopeSet, pub request: RequestId }
pub const CLAIM_LIFETIME_SECS: u64 = 30;

pub const LAST_USED_INTERVAL_SECS: u64 = 60;
pub fn last_used_due(last_written: Option<UnixSeconds>, now: UnixSeconds) -> bool;

// New CounterpointError variants:
// UnknownTool(ToolName), ManifestMotifMismatch { binding: MotifId, manifest: MotifId },
// IncompatibleContract { motif: MotifId, theirs: ContractVersion, ours: ContractVersion },
// MotifAlreadyBound(MotifId), ReservedMotif(MotifId)
```

## Notes
`claims_for_call` narrows the token's Scopes to the target Motif's, so a Motif never learns what else the caller may do. The Scope check against the Tool happens twice on purpose: Cadence refuses early with a 403 and step-up hint (from `claims_for_call`'s `ScopeNotGranted`), and the Motif refuses again with `authorize_call`.
