---
id: CTR-0005
context: Contract
epic: CTR
title: Counterpoint access policy - Public and Private scopes, grantable Scopes, the Owner and Subject derivation
status: done
type: security
wave: 6
branch: story/CTR-0005-access-policy
model_tier: top
paths:
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/src/ids.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/policy_*.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
  - crates/counterpoint/src/claims.rs
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/signing.rs
  - crates/counterpoint/tests/calls_behaviour.rs
  - crates/counterpoint/tests/claims_behaviour.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/tests/policy_*.proptest-regressions
  - crates/counterpoint-wasm/schema/**
  - crates/counterpoint-wasm/tests/**
  - requirements/decisions.md
  - development/backlog/followups.md
depends_on: [CTR-0004, CTR-0003, INFRA-0004, PLAT-0008]   # INFRA-0004 (#47) and PLAT-0008 (#54), both merged, also write requirements/decisions.md
decisions: [D-10, D-11, D-24, D-25, D-34, D-71, D-72, D-82, D-91, D-96, D-104, D-113, D-115, D-06, D-30, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given a Scope Counterpoint's policy lists as Public, when the Public scope set is built, then it holds that Scope, and it never holds a Private scope (property test)"
  - "Given a Scope no Motif's policy lists, when anyone asks what it is, then it is neither Public nor Private and is never grantable"
  - "Given a verified Visitor who is not the Owner, when grantable_scopes runs, then it returns the Public scope set and nothing else"
  - "Given the Subject is the configured Owner, when grantable_scopes runs, then it returns the Public scope set plus every Private scope"
  - "Given a client asks for more Scopes than the Subject may be granted, when the granted Scopes are worked out, then the result is the intersection of what was asked and what is grantable (property test)"
  - "Given a scope request that adds offline_access to Scopes, when it is split, then the Scopes form a Scope set and offline_access is passed to the OAuth layer, never into the Scope set (FU-022)"
  - "Given the policy, when the chat model Scope set is built, then it is the Public scope set minus every Scope that allows a write (property test)"
  - "Given the policy, then arpeggio:read, antiphon:send, echo:read, fugue:read and fugue:respond are Public; antiphon:send and fugue:respond are writes; echo:read is a read; arpeggio:read_private, arpeggio:write, antiphon:read_private, antiphon:write, fugue:read_private and fugue:write are Private"
  - "Given an email typed with surrounding spaces or upper-case letters, when it is normalised, then the result is trimmed and lower-cased and keeps any plus tag and dots (D-11)"
  - "Given a 32-byte digest, when it becomes a SubjectId, then it is the unpadded base64url form that SubjectId already accepts, and the same digest always gives the same SubjectId"
  - "Given the chat Subject, when it is compared with any Subject from a digest, then they are never equal (property test), its grantable Scopes are the Public scope set, and asking it for a verified SubjectId gives none"
  - "Given a scope request with no Scope (omitted, empty, or only offline_access), when it is split, then its Scopes are the Public scope set, for the Owner too, and no Private scope is granted"
  - "Given held Scopes that include one the Subject may not be granted, when check_held_scopes runs, then it is refused naming that Scope"
  - "Given a token without a Tool's required Scope, when it calls the Tool, then a Public Scope gives ScopeNotGranted naming it and any other Scope gives the same UnknownTool as a Tool no Motif lists"
  - "the TS package exposes grantableScopes, grantScopes, checkHeldScopes, splitScopeRequest, publicScopes, chatModelScopes, normaliseEmail, subjectIdFromDigest, isOwner and chatClaimsForCall, with every decision made in WASM and none re-implemented in TS"
security:
  - "Given a client asks for a Private scope for a Subject that is not the Owner, when the granted Scopes are worked out, then the Private scope is silently left out and nothing else changes"
  - "Given a scope string with a Scope that differs from a Private scope only by case, whitespace, a look-alike character or a wildcard, when it is parsed, then it is refused or matches nothing, never the Private scope"
  - "Given an address that differs from the Owner's only by a plus tag, an extra dot, a look-alike or an invisible character, when it is normalised, then it never yields the Owner's normalised address"
  - "Given an address holding a refused character, a control character or no single @, when it is normalised, then it is refused and the error echoes none of the input"
  - "Given no Owner SubjectId is configured, when grantable_scopes runs, then no Subject is the Owner and no Private scope is grantable"
  - "Given the reserved chat Subject, when it is checked against the configured Owner, then it is never the Owner, even if the configured value is the chat Subject's spelling"
  - "Given a Scope listed as both Public and Private, or a write Scope missing from the policy, when the crate's tests run, then they fail"
  - "Given an address with a full-width or look-alike @, a second @ after normalising, or any non-ASCII character, when it is normalised, then it is refused (validated after normalising)"
  - "Given an address holding the Kelvin sign, a dotless i or another character that Unicode lower-cases to ASCII, when it is normalised, then it is refused and never yields an ASCII address"
  - "Given claims or a call context whose Subject is a spelling near chat (case, padding, 43 characters ending in chat), when parsed, then it is refused or is a verified SubjectId, never the chat Subject"
  - "Given a configured Owner value that is empty, malformed or chat, when it is parsed, then it is refused and the error echoes none of it"
  - "Given a scope request over the size limit, when it is split, then it is refused by length before any parsing"
  - "Given a token-path call context whose subject is chat, when it is parsed, then it is refused"
  - "Given a chat call context holding a Private scope or a Scope the policy doesn't list, when it is built, then it is refused naming that Scope"
  - "Given Scope claims whose Subject is chat and that hold a Scope beyond the Public scope set, when built, deserialised or verified, then they are refused naming it"
  - "Given a token without a Private Tool's Scope, when the Motif checks verified claims with authorize_call, then it answers UnknownTool, the same as Cadence"
tasks:
  - policy module in Counterpoint with each Motif's Scopes, Public or Private, read or write, as one reviewed table
  - ScopeSet public and chat_model, Scope is_private, OwnerSubject from config, grantable_scopes and grant_scopes
  - scope request split for offline_access and any other OAuth-level token the library needs
  - email normalisation and SubjectId from an HMAC digest; the HMAC itself stays in the caller (Web Crypto, D-25)
  - reserved chat Subject in ids.rs with its property test (FU-084)
  - WASM exports and TS wrappers; Glossary rows for any new word
  - Subject (verified SubjectId or the chat Subject) in claims and call context; CallContext::verified and CallContext::chat, and the chat_claims_for_call export
  - D-196 in claims_for_call and authorize_call; check_held_scopes
---

## Intent
One place decides which Scopes any Subject may hold, who the Owner is and how an email becomes a Subject, so Fermata, Cadence, Overture and every Motif ask the same tested rule and none of them decides access in TypeScript (D-10, D-24).

## Interface

```rust
// crates/counterpoint/src/policy.rs (pure)
pub enum Reach { Public, Private }
pub enum Effect { Read, Write }
pub fn scope_policy(scope: &Scope) -> Option<(Reach, Effect)>;   // None: unknown, never grantable
impl ScopeSet { pub fn public() -> ScopeSet; pub fn chat_model() -> ScopeSet; pub fn is_subset(&self, of: &ScopeSet) -> bool; }
impl Scope { pub fn is_private(&self) -> bool; pub fn is_public(&self) -> bool; }

// crates/counterpoint/src/ids.rs (D-198)
pub enum Subject { Verified(SubjectId), Chat }   // wire: a SubjectId or exactly "chat"
impl Subject { pub fn chat() -> Subject; pub fn verified(&self) -> Option<&SubjectId>; pub fn is_chat(&self) -> bool; }

pub struct OwnerSubject(/* SubjectId from config, D-104 */);
pub fn is_owner(subject: &Subject, owner: Option<&OwnerSubject>) -> bool;
pub fn grantable_scopes(subject: &Subject, owner: Option<&OwnerSubject>) -> ScopeSet;
pub fn grant_scopes(requested: &ScopeSet, subject: &Subject, owner: Option<&OwnerSubject>) -> ScopeSet;
pub fn check_held_scopes(held: &ScopeSet, subject: &Subject, owner: Option<&OwnerSubject>) -> Result<(), CounterpointError>;

pub struct ScopeRequest { pub scopes: ScopeSet, pub offline_access: bool, pub defaulted: bool }
pub fn split_scope_request(oauth: Option<&str>) -> Result<ScopeRequest, CounterpointError>;   // D-195

// crates/counterpoint/src/calls.rs: fields private; the token path holds a SubjectId,
// a chat context only Public Scopes (check_held_scopes for the chat Subject)
impl CallContext { pub fn verified(issuer, subject: SubjectId, grant, token_scopes, request) -> CallContext;
                   pub fn chat(issuer, grant, token_scopes, request) -> Result<CallContext, CounterpointError>; }

pub struct NormalisedEmail(/* trimmed, lower-cased */);
pub fn normalise_email(raw: &str) -> Result<NormalisedEmail, CounterpointError>;
pub fn subject_from_digest(digest: [u8; 32]) -> SubjectId;
```

Fermata computes `HMAC-SHA256(pepper, normalised email)` with the pepper imported as a non-extractable key and hands the digest to `subject_from_digest`; the pepper never crosses into WASM (D-25 pattern).

## Notes
- Follow-ups folded in: FU-022 (split OAuth-level tokens, `parse_oauth_string("")` stays the empty set), FU-071 (Arpeggio's Scopes), FU-082 (the Public scope set as a function Cadence's PublicChat uses as its only Scope source; the Glossary already names it `ScopeSet::public()`), FU-084 (reserved chat Subject), FU-091's Counterpoint part (`ScopeSet::chat_model()`), FU-092 (Antiphon's Scopes), FU-170 (Fugue's Scopes).
- `tonic:read` arrives with TON-0005 and `cadence:read` and `cadence:admin` with CAD-0008; each adds its rows to the policy table with these tests. Whether `echo:read` belongs in the table, given Echo is never deployed to production, is the plan's call.
- FU-063 (should an unknown Tool and a Private Tool outside the caller's Scopes get the same answer) may be settled here or in CAD-0003's plan.
- What an empty scope request is granted (nothing, or the Public scope set) is a product choice: the plan proposes one and says which decision it needs.
- D-08 and D-10 still say `fermata_core`; D-24 moved that policy here. Owner identity is config (D-104): the policy never holds an address, a SubjectId or a name of anyone's.
- CTR-0007 and CTR-0008 also edit `lib.rs` and `error.rs`; order them after this story with `depends_on` when they are placed.

## Out of scope
Sign-in link and Grant lifetimes (FER-0001), the TOTP and backup-code rules (FER-0007, FER-0008), storage and the OAuth wiring (FER-0002, FER-0004), and Cadence's use of the policy on the call path (CAD-0003).
