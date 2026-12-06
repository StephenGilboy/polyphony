---
id: CTR-0001
context: Contract
epic: CTR
title: Counterpoint types - ids, Scopes, Tool manifests, contract version
type: domain
wave: 2
branch: story/CTR-0001-types
model_tier: mid
paths:
  - crates/counterpoint/src/**
  - crates/counterpoint/tests/**
  - crates/counterpoint/Cargo.toml
  - GLOSSARY.md
depends_on: [PLAT-0002]
decisions: [D-03, D-05, D-10, D-17, D-35]
blocked_by_oq: []
acceptance:
  - "MotifId accepts lowercase ascii letters digits and underscores starting with a letter, up to 32 chars, and rejects anything else"
  - "ToolName parses motif.tool and exposes its MotifId, and rejects names without exactly one dot"
  - "Scope parses motif:verb and rejects other shapes"
  - "ScopeSet intersection is commutative, associative and idempotent (property test)"
  - "ScopeSet::allows returns true only when the set contains the exact Scope"
  - "a ToolManifest whose Tool names belong to a different Motif than the manifest's MotifId is rejected"
  - "a ToolManifest with a duplicate Tool name is rejected"
  - "ContractVersion::is_compatible_with is true for equal major versions and false otherwise, and 0.x versions require equal minor"
  - "ToolResult serialises with a kind tag of ok or err"
  - "every public type round-trips through serde_json unchanged (property test)"
  - "JSON Schema is exported for ToolManifest, Scope, ScopeSet and ToolName"
  - "visible_tools returns exactly the Tools whose required Scope the ScopeSet allows, from manifests compatible with CONTRACT_VERSION, in name order"
security:
  - "Given a manifest with a Tool or Motif name using uppercase, Unicode look-alikes or zero-width characters, when it is parsed, then it is rejected rather than normalised"
  - "Given a manifest whose Tool requires a Scope belonging to another Motif, when it is parsed, then it is rejected with ScopeOutsideMotif"
  - "Given a manifest larger than 64 KiB or an input schema nested deeper than 32 levels, when it is parsed, then it is rejected without panicking"
  - "Given a Scope string with surrounding whitespace, a second colon or an empty verb, when it is parsed, then it is rejected"
  - "Given any rejected input, when the error is displayed, then it echoes at most the first 64 characters of the input"
tasks:
  - ids.rs - MotifId, ToolName, SubjectId, GrantId, RequestId, KeyId newtypes with TryFrom<&str> and Display
  - scope.rs - Scope, Verb, ScopeSet (BTreeSet-backed), intersection, allows
  - manifest.rs - ToolSpec, ToolManifest with validating constructor
  - version.rs - ContractVersion and CONTRACT_VERSION const
  - visibility.rs - visible_tools
  - result.rs - ToolResult, Content, ToolErrorCode
  - error.rs - CounterpointError
  - schema export via schemars, written by a test-only binary to crates/counterpoint/schema/
---

## Intent
The vocabulary every other part speaks, with invalid values impossible to construct.

## Interface

```rust
// ids.rs
pub struct MotifId(String);        // ^[a-z][a-z0-9_]{0,31}$
pub struct ToolName { motif: MotifId, tool: String } // "<motif>.<tool>", tool part same charset
pub struct SubjectId(String);      // opaque base64url, 43 chars (HMAC-SHA256), validated length + alphabet
pub struct GrantId(String);        // opaque, 1..=64 chars [A-Za-z0-9_-]
pub struct RequestId(String);      // opaque, 1..=64 chars [A-Za-z0-9_-]
pub struct KeyId(String);          // 1..=32 chars [a-z0-9-]
impl TryFrom<&str> for each; impl Display, Serialize (as string), Deserialize (validating), JsonSchema.
impl ToolName { pub fn motif(&self) -> &MotifId; pub fn tool(&self) -> &str; }

// scope.rs
pub struct Verb(String);           // ^[a-z][a-z0-9_]{0,31}$
pub struct Scope { motif: MotifId, verb: Verb } // "<motif>:<verb>"
pub struct ScopeSet(BTreeSet<Scope>);
impl ScopeSet {
    pub fn empty() -> Self;
    pub fn from_iter<I: IntoIterator<Item = Scope>>(i: I) -> Self;
    pub fn intersection(&self, other: &ScopeSet) -> ScopeSet;
    pub fn allows(&self, scope: &Scope) -> bool;
    pub fn iter(&self) -> impl Iterator<Item = &Scope>;
    pub fn to_oauth_string(&self) -> String;            // space-separated, sorted
    pub fn parse_oauth_string(s: &str) -> Result<Self, CounterpointError>;
}

// manifest.rs
pub struct ToolSpec {
    pub name: ToolName,
    pub description: String,          // 1..=1024 chars
    pub input_schema: serde_json::Value, // must be a JSON object with "type": "object"
    pub required_scope: Scope,        // its motif must equal name.motif()
}
pub struct ToolManifest { motif: MotifId, contract: ContractVersion, tools: Vec<ToolSpec> }
impl ToolManifest {
    pub fn new(motif: MotifId, contract: ContractVersion, tools: Vec<ToolSpec>) -> Result<Self, CounterpointError>;
    pub fn motif(&self) -> &MotifId; pub fn contract(&self) -> &ContractVersion; pub fn tools(&self) -> &[ToolSpec];
}
// Deserialize goes through new(), so an invalid manifest can't be decoded.

// version.rs
pub struct ContractVersion { pub major: u16, pub minor: u16, pub patch: u16 }
pub const CONTRACT_VERSION: ContractVersion; // from CARGO_PKG_VERSION at compile time
impl ContractVersion { pub fn is_compatible_with(&self, other: &ContractVersion) -> bool; }

// result.rs - what a Motif returns for a Tool call (text content only in v1)
pub enum Content { Text { text: String } }
pub enum ToolErrorCode { InvalidArguments, NotFound, Unavailable, Internal }
pub enum ToolResult { Ok { content: Vec<Content> }, Err { code: ToolErrorCode, message: String } }
// serde: #[serde(tag = "kind", rename_all = "snake_case")]

// visibility.rs
pub fn visible_tools<'a>(manifests: &'a [ToolManifest], scopes: &ScopeSet) -> Vec<&'a ToolSpec>;

// error.rs
#[derive(thiserror::Error, Debug, PartialEq, Eq)]
pub enum CounterpointError {
    InvalidMotifId(String), InvalidToolName(String), InvalidScope(String), InvalidId { kind: &'static str, value: String },
    ToolOutsideMotif { tool: String, motif: String }, DuplicateTool(String), ScopeOutsideMotif { tool: String, scope: String },
    InvalidInputSchema(String), DescriptionLength(usize),
}
```

## Notes
- No scope hierarchy in v1 (`allows` is exact match). The MCP spec says servers must honour hierarchies if they have them; we don't, and the doc comment says so.
- Error values carry the rejected input only for ids and names, never for anything that could be a token.

## Out of scope
Claims and signing (CTR-0002), WASM (CTR-0003).
