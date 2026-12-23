---
id: CTR-0001
context: Contract
epic: CTR
title: Counterpoint types - ids, Scopes, Tool manifests, contract version
status: done
type: domain
wave: 2
branch: claude/project-thread-z21whi-ctr-0001
model_tier: mid
paths:
  - crates/counterpoint/src/**
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/Cargo.toml
  - Cargo.lock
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
  - "Two Contract versions are compatible when they are in the same compatibility class: equal major from 1.0, equal major and minor for 0.y, identical for 0.0.z; the rule is symmetric"
  - "ToolResult serialises with a kind tag of ok or err"
  - "every public type round-trips through serde_json unchanged (property test)"
  - "JSON Schema is exported for ToolManifest, ToolResult, Scope, ScopeSet and ToolName, and the committed schema files match what the types export"
  - "visible_tools returns exactly the Tools whose required Scope the ScopeSet allows, from manifests compatible with CONTRACT_VERSION, in name order"
  - "Scope and ToolName order the same way as their strings, so ScopeSet's order and to_oauth_string match any string sort"
  - "parse_oauth_string accepts single-space separated Scopes, collapses duplicates, and rejects empty tokens, tabs and other separators"
  - "Given a manifest that is well-formed JSON of the right shape but breaks a rule, when it is parsed with ToolManifest::from_json, then the error is that rule's own variant, and plain serde_json's error message starts with the same text"
security:
  - "Given a manifest with a Tool or Motif name using uppercase, Unicode look-alikes or zero-width characters, when it is parsed, then it is rejected rather than normalised"
  - "Given a manifest whose Tool requires a Scope belonging to another Motif, when it is parsed, then it is rejected with ScopeOutsideMotif"
  - "Given a manifest larger than 64 KiB or an input schema nested deeper than 32 levels, when it is parsed, then it is rejected without panicking"
  - "Given a Scope string with surrounding whitespace, a second colon or an empty verb, when it is parsed, then it is rejected"
  - "Given a rejected MotifId, ToolName, Verb, Scope, KeyId or ContractVersion, when the error is displayed, then it echoes at most the first 64 characters of the input; SubjectId, GrantId, RequestId, description and schema errors echo none of it"
  - "Given a SubjectId whose last character sets the unused padding bits, when it is parsed, then it is rejected, so one Subject has one spelling"
  - "Given a Tool description, input-schema key or input-schema string containing invisible, bidi, variation-selector, tag or control characters (Unicode Default_Ignorable_Code_Point, Bidi_Control, Cc, U+2028/U+2029, U+FFF9-FFFB; descriptions and string values may keep tab and newline), when the manifest is parsed, then it is rejected"
  - "Given an input schema with a $ref, $dynamicRef or $recursiveRef not starting with #, any $id, a $schema other than the 2020-12 dialect, or an x-mcp-header key, anywhere in the schema, when the manifest is parsed, then it is rejected"
  - "Given an input schema with the same key twice in one object, when the manifest is parsed, then it is rejected"
  - "Given a string shaped like an access token, when it is parsed as a SubjectId, GrantId or RequestId, then the displayed error contains no part of it"
  - "Given a ScopeSet JSON array with the same Scope twice, or not in ascending order, when it is parsed, then it is rejected (DuplicateScope, UnsortedScopeSet), so one Scope set has one spelling"
  - "Given a ScopeSet holding tonic:read, when it is asked about tonic:read_all, TONIC:read or a wildcard, then it does not allow it, and tonic:* and *:read fail to parse"
  - "Given a rejected name containing a newline or terminal escape, when the error is displayed, then those characters appear escaped"
  - "Given any string, when it is parsed as any id, Scope, ToolName, ScopeSet or manifest, then it returns a value or an error and never panics (property test)"
tasks:
  - "error.rs - CounterpointError and JsonErrorCategory"
  - "refused.rs - the Unicode 18.0.0 refused-character table (plus U+FFF9-FFFB)"
  - "ids.rs - MotifId, ToolName, SubjectId, GrantId, RequestId, KeyId newtypes with TryFrom, FromStr, Display, serde and hand-written JsonSchema"
  - "scope.rs - Scope, Verb, ScopeSet (BTreeSet-backed, strictly ascending JSON array), intersection, allows, OAuth string form"
  - "manifest.rs - ToolSpec, ToolManifest with validating constructors, from_json with size and depth pre-checks"
  - "version.rs - ContractVersion and CONTRACT_VERSION const (crate version 0.1.0)"
  - "result.rs - ToolResult, Content, ToolErrorCode"
  - "visibility.rs - visible_tools"
  - "schema export by a compare-or-write integration test into crates/counterpoint/schema/ that fails on any drift in either mode"
  - "GLOSSARY Contract section"
---

## Intent
The vocabulary every other part speaks, with invalid values impossible to construct.

## Interface

Amended from the approved plan (development/backlog/plans/CTR-0001.md).

```rust
// ids.rs
pub struct MotifId(String);        // ^[a-z][a-z0-9_]{0,31}$
pub struct ToolName { .. }         // "<motif>.<tool>", tool part same charset; canonical string kept beside its MotifId,
                                   // Eq/Ord/Hash from the string
pub struct SubjectId(String);      // base64url, 43 chars (HMAC-SHA256), last char in [AEIMQUYcgkosw048] (one spelling)
pub struct GrantId(String);        // opaque, 1..=64 chars [A-Za-z0-9_-]
pub struct RequestId(String);      // opaque, 1..=64 chars [A-Za-z0-9_-]
pub struct KeyId(String);          // 1..=32 chars [a-z0-9-]
impl TryFrom<&str>, TryFrom<String>, FromStr, Display, AsRef<str>, Serialize (as string), Deserialize (validating),
     JsonSchema (hand-written, pattern and maxLength) for each.
impl ToolName { pub fn motif(&self) -> &MotifId; pub fn tool(&self) -> &str; pub fn as_str(&self) -> &str; }

// scope.rs
pub struct Verb(String);           // ^[a-z][a-z0-9_]{0,31}$
pub struct Scope { .. }            // "<motif>:<verb>"; canonical string kept beside its MotifId and Verb, Eq/Ord/Hash from the string
impl Scope { pub fn new(motif: MotifId, verb: Verb) -> Scope; pub fn motif(&self) -> &MotifId; pub fn verb(&self) -> &Verb; }
pub struct ScopeSet(BTreeSet<Scope>); // JSON: array of Scope strings, strictly ascending; unsorted or duplicate refused
impl FromIterator<Scope> for ScopeSet;
impl ScopeSet {
    pub fn empty() -> Self;
    pub fn intersection(&self, other: &ScopeSet) -> ScopeSet;
    pub fn allows(&self, scope: &Scope) -> bool;        // exact match, no hierarchy
    pub fn iter(&self) -> impl Iterator<Item = &Scope>;
    pub fn to_oauth_string(&self) -> String;            // single-space separated, ascending
    pub fn parse_oauth_string(s: &str) -> Result<Self, CounterpointError>; // "" is the empty set
}

// refused.rs
pub const REFUSED: &[(u32, u32)];  // Unicode 18.0.0 Default_Ignorable_Code_Point, Bidi_Control, Cc, U+2028/9, U+FFF9-FFFB
pub fn is_refused(c: char) -> bool;

// manifest.rs
pub const MAX_MANIFEST_BYTES: usize;    // 64 KiB
pub const MAX_SCHEMA_DEPTH: usize;      // 32
pub const MAX_DESCRIPTION_CHARS: usize; // 1024
pub struct ToolSpec { .. }              // private fields
impl ToolSpec {
    pub fn new(name: ToolName, description: String, input_schema: serde_json::Value, required_scope: Scope)
        -> Result<Self, CounterpointError>;
    pub fn name(&self) -> &ToolName; pub fn description(&self) -> &str;
    pub fn input_schema(&self) -> &serde_json::Value; pub fn required_scope(&self) -> &Scope;
}
pub struct ToolManifest { motif: MotifId, contract: ContractVersion, tools: Vec<ToolSpec> }
impl ToolManifest {
    pub fn new(motif: MotifId, contract: ContractVersion, tools: Vec<ToolSpec>) -> Result<Self, CounterpointError>;
    pub fn from_json(json: &str) -> Result<Self, CounterpointError>; // size and depth pre-checks first; use for untrusted input
    pub fn motif(&self) -> &MotifId; pub fn contract(&self) -> &ContractVersion; pub fn tools(&self) -> &[ToolSpec];
}
// Deserialize goes through private raw wire structs and the same checks, so an invalid manifest can't be decoded.

// version.rs
pub struct ContractVersion { pub major: u16, pub minor: u16, pub patch: u16 } // serialised as "MAJOR.MINOR.PATCH"
pub const CONTRACT_VERSION: ContractVersion; // from CARGO_PKG_VERSION at compile time; crate is 0.1.0
impl ContractVersion { pub fn is_compatible_with(&self, other: &ContractVersion) -> bool; } // same compatibility class

// result.rs - what a Motif returns for a Tool call (text content only in v1)
pub enum Content { Text { text: String } }   // serde tag "type"
pub enum ToolErrorCode { InvalidArguments, NotFound, Unavailable, Internal }
pub enum ToolResult { Ok { content: Vec<Content> }, Err { code: ToolErrorCode, message: String } }
// serde: #[serde(tag = "kind", rename_all = "snake_case")]

// visibility.rs
pub fn visible_tools<'a>(manifests: &'a [ToolManifest], scopes: &ScopeSet) -> Vec<&'a ToolSpec>;

// error.rs
pub const MAX_ECHO_CHARS: usize; // 64
#[derive(thiserror::Error, Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum CounterpointError {
    InvalidName { kind: &'static str, value: String },   // MotifId, ToolName, Verb, Scope, KeyId, ContractVersion; first 64 chars, Debug-escaped
    InvalidOpaqueId { kind: &'static str, len: usize },  // SubjectId, GrantId, RequestId; none of the input
    ToolOutsideMotif { tool: ToolName, motif: MotifId },
    ScopeOutsideMotif { tool: ToolName, scope: Scope },
    DuplicateTool(ToolName),
    DuplicateScope(Scope),
    UnsortedScopeSet,
    InvalidDescription(&'static str),
    InvalidInputSchema(&'static str),
    DuplicateSchemaKey,
    ManifestTooLarge { len: usize },
    NestingTooDeep,
    MalformedManifest { line: usize, column: usize, category: JsonErrorCategory },
}
pub enum JsonErrorCategory { Syntax, Data, Eof }
```

## Notes
- No scope hierarchy in v1 (`allows` is exact match). The MCP spec says servers must honour hierarchies if they have them; we don't, and the doc comment says so.
- Error values carry the rejected input only for ids and names, never for anything that could be a token.

## Out of scope
Claims and signing (CTR-0002), WASM (CTR-0003).
