---
id: CTR-0005
context: Contract
epic: CTR
title: Counterpoint access policy - grantable Scopes, the Public scope set, lifetimes and SubjectId derivation
type: domain
wave: 6
branch: story/CTR-0005-access-policy
model_tier: top
paths:
  - crates/counterpoint/src/access.rs
  - crates/counterpoint/src/access/**
  - crates/counterpoint/src/scope.rs
  - crates/counterpoint/src/ids.rs
  - crates/counterpoint/src/claims.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/access_*.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
  - development/backlog/followups.md
depends_on: [CTR-0003]
decisions: [D-08, D-09, D-10, D-11, D-24, D-25, D-34, D-61, D-71, D-72, D-82, D-91, D-96, D-104, D-113, D-115, D-30, D-32, D-35]
blocked_by_oq: [OQ-03]
acceptance:
  - "Scope::is_private is true for every Scope in the Private scope table and false for every Scope in the Public scope set; no Scope is in both"
  - "ScopeSet::public() returns exactly the Public scope set, and it is the only source of it (FU-082)"
  - "the policy table lists the Scopes the decisions name: echo:read, tonic:read, cadence:read, arpeggio:read, antiphon:send, fugue:read and fugue:respond as Public; cadence:admin, arpeggio:read_private, arpeggio:write, antiphon:read_private, antiphon:write, fugue:read_private and fugue:write as Private (D-10, D-61, D-71, D-72, D-91, D-96, D-113, D-115; FU-071, FU-092, FU-170)"
  - "ScopeSet::chat_model() is the Public scope set minus its write Scopes (antiphon:send, fugue:respond), for PublicChat's listing and calling (D-82, FU-091, FU-170)"
  - "Given a Visitor's Subject, when grantable_scopes runs, then it returns the Public scope set and nothing else"
  - "Given the configured Owner's Subject, when grantable_scopes runs, then it returns the Public scope set and every Private scope"
  - "Given requested Scopes, when grant_scopes runs, then the result is the requested set intersected with grantable_scopes, so a client that asks for more gets less, never an error (D-10)"
  - "Given a requested scope string with offline_access, unknown tokens or a Scope that isn't in the policy table, when it is parsed for a request, then offline_access is reported apart, the rest are dropped, and the Scopes left are only known ones (FU-022)"
  - "Given an empty or absent scope request, when grant_scopes runs, then the Grant gets the Public scope set and no Private scope, the Owner's included"
  - "Given any Scope set, grant_scopes never returns a Scope outside grantable_scopes for that Subject (property test)"
  - "normalise_email trims and lower-cases the whole address and nothing else: no plus-tag or dot stripping (D-11)"
  - "subject_id_from_mac turns a 32-byte HMAC-SHA256 into the SubjectId's unpadded base64url form, and parity fixtures pin that Web Crypto's HMAC over normalise_email's bytes and Counterpoint's native derivation give the same SubjectId"
  - "the reserved chat Subject is a Subject no email-derived SubjectId can equal, and Scope claims can carry it (property test, FU-084)"
  - "the lifetimes of an Access token, a Grant and a Sign-in link are Counterpoint constants set to OQ-03's defaults, and sign_in_link_usable is false once the link is used or its lifetime has passed"
  - "every function above is exposed through counterpoint-wasm and @polyphony/counterpoint, with generated TS types, and TypeScript gets a ScopeSet only from them (FU-019)"
security:
  - "Given a Visitor's client that asks for a Private scope by name, when grant_scopes runs, then the Private scope is not in the result"
  - "Given a Subject that differs from the Owner's only by case of the local part, a plus tag or an extra dot, when grantable_scopes runs, then it is treated as a Visitor (D-34, D-11)"
  - "Given no Owner is configured, when grantable_scopes runs for any Subject, then it returns the Public scope set only, never every Scope"
  - "Given a Scope that is well formed but in neither table, when it is requested by anyone, then it is never granted (fail closed)"
  - "Given a scope string with tabs, Unicode look-alikes, upper case or a repeated separator, when it is parsed for a request, then no Scope is granted that the exact string doesn't name"
  - "Given an email with leading or trailing Unicode spaces, control characters or more than one @, when it is normalised, then it is refused rather than guessed at"
  - "Given a refusal, when its message is read, then it echoes none of the email"
tasks:
  - access.rs - the Public and Private scope tables, is_private, public(), chat_model(), grantable_scopes(subject, owner), grant_scopes(requested, subject, owner)
  - requested-scope parsing that splits offline_access out (FU-022), beside the strict parse_oauth_string
  - normalise_email, subject_id_from_mac and a native derivation for Rust callers and fixtures; parity fixtures for the Web Crypto path
  - reserved chat Subject in ids.rs or claims.rs (plan chooses), with the Scope claims schema and Contract version updated as the plan decides
  - lifetime constants and sign_in_link_usable
  - WASM exports and generated TS types; Glossary rows for Public scope, Private scope, Owner and the chat Subject
---

## Intent
One place decides who may be granted what, and it is Counterpoint (D-10, D-24): Fermata and Cadence only call it. Every Scope the decisions have named so far gets its Public or Private class here, so no Worker can widen access by a TypeScript bug or a forgotten table row.

## Interface

```rust
// crates/counterpoint/src/access.rs (pure)
pub struct OwnerSubject(SubjectId);                         // from deploy config (D-104), never code
impl Scope { pub fn is_private(&self) -> bool; }
impl ScopeSet {
    pub fn public() -> ScopeSet;                            // FU-082
    pub fn chat_model() -> ScopeSet;                        // Public minus write Scopes (FU-091)
}
pub fn grantable_scopes(subject: &SubjectId, owner: Option<&OwnerSubject>) -> ScopeSet;
pub struct ScopeRequest { pub scopes: ScopeSet, pub offline_access: bool }
pub fn parse_scope_request(s: &str) -> ScopeRequest;       // lenient: drops what isn't ours
pub fn grant_scopes(requested: &ScopeRequest, subject: &SubjectId, owner: Option<&OwnerSubject>) -> ScopeSet;

pub struct NormalisedEmail(String);
pub fn normalise_email(raw: &str) -> Result<NormalisedEmail, CounterpointError>;
pub fn subject_id_from_mac(mac: &[u8; 32]) -> SubjectId;  // the HMAC itself is Web Crypto at the edge (D-25)

pub const ACCESS_TOKEN_LIFETIME_SECS: u64;                  // OQ-03
pub const GRANT_LIFETIME_SECS: u64;                         // OQ-03
pub const SIGN_IN_LINK_LIFETIME_SECS: u64;                  // OQ-03
pub fn sign_in_link_usable(issued_at: UnixSeconds, used: bool, now: UnixSeconds) -> bool;
```

## Notes
- The epic's outline first listed this as a FER story; it is Counterpoint's (D-24), so it is CTR-0005 and the FER epic no longer has its own id for it. OQ-03 lists it under its old id.
- Scope names are not secret (D-06 is about limits and identity). A private Motif in its own repo gets its Scopes added here like any other, unless Stephen decides otherwise (see the PR that filed this story).
- Lifetimes are listed in OQ-03; they are not rate limits, so they stay in code.
- The Owner's TOTP rules are FER-0007's (`owner_totp.rs`), backup codes FER-0008's, Lockdown FER-0009's, retention FER-0010's. Each depends on this story, which keeps their files ordered after Counterpoint's (FU-015).
- CTR-0007 and CTR-0008 also touch `lib.rs` and `error.rs`; when either is placed beside this one, order them with `depends_on`.
- TON-0005's and CAD-0008's tasks to add their Scopes become checks that the Scopes are already here.

## Out of scope
Storing Subjects and the pepper (FER-0002). The OAuth flow that calls `grant_scopes` (FER-0003, FER-0004). The reserved chat Subject's use in Cadence (OVT-0003). Release tags for private repos (CTR-0006).
