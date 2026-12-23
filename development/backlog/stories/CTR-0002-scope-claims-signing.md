---
id: CTR-0002
context: Contract
epic: CTR
title: Scope claims, Ed25519 signing and verification
status: done
type: security
wave: 3
branch: claude/project-thread-z21whi-ctr-0002
model_tier: top
paths:
  - crates/counterpoint/src/claims.rs
  - crates/counterpoint/src/signing.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/claims_*.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/schema/scope_claims.schema.json
  - crates/counterpoint/Cargo.toml
  - Cargo.lock
  - development/backlog/followups.md
  - GLOSSARY.md
depends_on: [CTR-0001]
decisions: [D-04, D-25, D-03, D-06, D-35]
blocked_by_oq: []
acceptance:
  - "a claim signed with a key verifies with the matching public key and returns the same ScopeClaims"
  - "changing any byte of the payload or signature makes verification fail (property test)"
  - "verification fails when the claim's key id is not in the verifier's key set"
  - "verification fails when the claims' issuer is not the issuer the key set was built for"
  - "verification fails when the audience is a different Motif"
  - "verification fails when now is at or after expires_at, and when issued_at is more than 5 seconds after now"
  - "ScopeClaims::new refuses a lifetime longer than 60 seconds or not above zero, an empty Scope set, a Scope of another Motif than the audience, and claims too large to sign"
  - "the signed encoding is deterministic: signing the same claims twice gives identical bytes, and the payload is the claims' JSON with keys in sorted order and no whitespace, pinned by an exact byte fixture"
  - "authorize_call fails when the claims do not allow the Tool's required Scope, or when the Tool belongs to another Motif than the claims' audience; it accepts only verified claims"
  - "Debug output of a SigningKey never contains key material"
  - "signing_input returns exactly the bytes that sign covers, so an outside Ed25519 signer produces a signature verify accepts"
  - "check_signed_payload applies every verify check except the signature itself, through the same code as verify, and exists only with the edge feature, which is off by default"
  - "VerifyingKeySet refuses an empty list, a repeated key id, one key under two ids, and any key that is non-canonical, of small order or not torsion-free"
security:
  - "Given an attacker swaps the key id for another key the verifier also trusts, when the claims are verified, then the signature fails because it covers the key id"
  - "Given claims signed for one Motif, when they are replayed to another Motif within their lifetime, then they are rejected as the wrong audience"
  - "Given a signed claims string with an extra segment, an algorithm field, any unknown or duplicate JSON key, or a type tag other than scope-claims-v1, when it is verified, then it is rejected"
  - "Given a valid payload re-encoded with padding or the standard base64 alphabet, when it is verified, then it is rejected as non-canonical"
  - "Given a signature that only a non-strict Ed25519 check would accept (small-order key, malleable signature), when it is verified, then it is rejected"
  - "Given a signed claims string longer than 4 KiB, when it is verified, then it is rejected before any decoding"
  - "Given a Motif's key set is built from a small-order public key (such as the identity point, under which R = B, S = 1 verifies any message on a lax verifier), when the set is built, then it is refused, so neither native nor edge verification can ever trust it"
  - "Given claims validly signed by staging's Cadence, when presented to the production Motif with the same Motif id, then they are refused (unknown key, or wrong issuer if the key id collides)"
  - "Given a payload with the same claims but whitespace, reordered keys or a unicode escape, validly signed with a trusted key, when verified, then it is refused as non-canonical"
  - "Given unverified ScopeClaims built in code, when passed to authorize_call, then it does not compile"
  - "Given a timestamp above 2^53 - 1 or an issued_at + 5 that would overflow, when claims are verified, then they are refused without panicking"
tasks:
  - claims.rs - ScopeClaims with validating constructor, UnixSeconds and Issuer newtypes
  - signing.rs - SigningKey (wraps ed25519_dalek::SigningKey, zeroize on drop), VerifyingKeySet bound to an Issuer, SignedClaims encode/decode, sign, verify -> VerifiedClaims
  - authorize_call(manifest spec, verified claims) -> Result<(), CounterpointError>
  - property tests for tamper, round trip, determinism
  - schema export for ScopeClaims
  - edge feature and its default-off test
---

## Intent
A Motif can prove a call came from Cadence, for itself, recently, with the Scope the Tool needs, using only pure functions.

## Interface

```rust
pub struct UnixSeconds(u64);           // at most 2^53 - 1 (UnixSeconds::MAX); TryFrom<u64>
pub struct Issuer(String);             // https://, lower-case host [a-z0-9.-], optional path [A-Za-z0-9._~/-], <= 128 bytes

pub struct ScopeClaims { /* private: issuer, audience, subject, grant, scopes, issued_at, expires_at, request; getters */ }
impl ScopeClaims {
    pub const MAX_LIFETIME_SECS: u64 = 60;
    pub fn new(issuer: Issuer, audience: MotifId, subject: SubjectId, grant: GrantId, scopes: ScopeSet,
               issued_at: UnixSeconds, expires_at: UnixSeconds, request: RequestId) -> Result<Self, CounterpointError>;
    // refuses: expires_at <= issued_at, lifetime > 60, empty ScopeSet, a Scope outside the audience, too large to sign
}
pub const MAX_SIGNED_CLAIMS_BYTES: usize = 4096;

pub struct SigningKey { id: KeyId, key: ed25519_dalek::SigningKey } // no Clone, Debug prints the id only
impl SigningKey { pub fn from_bytes(id: KeyId, secret: &[u8; 32]) -> Self; pub fn id(&self) -> &KeyId; pub fn verifying_key(&self) -> [u8; 32]; }
pub struct VerifyingKeySet { issuer: Issuer, keys: BTreeMap<KeyId, ed25519_dalek::VerifyingKey> }
impl VerifyingKeySet { pub fn from_pairs(issuer: Issuer, pairs: &[(KeyId, [u8; 32])]) -> Result<Self, CounterpointError>; }

/// Wire form: "scope-claims-v1.<kid>.<base64url(canonical JSON)>.<base64url(signature)>", unpadded.
/// Canonical JSON: keys in sorted order, no whitespace; the signature covers everything before the last ".".
pub struct SignedClaims(String);       // from_wire(String), as_str()
pub struct SigningInput(Vec<u8>);      // as_bytes(); only signing_input builds one
pub struct VerifiedClaims(ScopeClaims); // no public constructor; claims(), into_claims()

pub fn sign(claims: &ScopeClaims, key: &SigningKey) -> SignedClaims;
pub fn verify(signed: &SignedClaims, keys: &VerifyingKeySet, expected_audience: &MotifId, now: UnixSeconds)
    -> Result<VerifiedClaims, CounterpointError>;
pub fn authorize_call(tool: &ToolSpec, claims: &VerifiedClaims) -> Result<(), CounterpointError>;

// For the edge (D-25): Workers sign and verify with native Web Crypto, Counterpoint does the rest.
pub fn signing_input(claims: &ScopeClaims, kid: &KeyId) -> SigningInput;
pub fn assemble(signing_input: &SigningInput, signature: &[u8; 64]) -> SignedClaims;
pub struct SignatureParts { /* private; kid(), signing_input(), signature() */ }
pub fn split(signed: &SignedClaims) -> Result<SignatureParts, CounterpointError>;  // shape check only
#[cfg(feature = "edge")]
pub mod edge {
    /// Every check verify() makes after the signature. Call only after the signature over parts.signing_input verified.
    pub fn check_signed_payload(parts: &SignatureParts, keys: &VerifyingKeySet, expected_audience: &MotifId, now: UnixSeconds)
        -> Result<VerifiedClaims, CounterpointError>;
}

// New CounterpointError variants:
// MalformedClaims(&'static str), ClaimsTooLarge { len }, InvalidIssuer { len }, UnknownKey(KeyId), BadSignature,
// WrongIssuer, WrongAudience { expected, got }, Expired, IssuedInFuture, LifetimeTooLong, EmptyLifetime, NoScopes,
// ScopeOutsideAudience(Scope), ScopeNotGranted(Scope), WeakVerifyingKey(KeyId), DuplicateKey(KeyId), EmptyKeySet,
// TimeOutOfRange
```

## Notes
- Time is a parameter. No clock reads in the crate.
- `verify` checks, in order: shape (size first), key id known, signature, then decodes the payload strictly and checks issuer, audience and time. Return the first failure; never decode an unverified payload into a ScopeClaims a caller could use.
- Use `ed25519_dalek::VerifyingKey::verify_strict`.
- Key bytes come in as arrays from the Worker (secret/var); this crate never reads env.
- Updated from the approved plan (`development/backlog/plans/CTR-0002.md`).

## Out of scope
Key rotation tooling, WASM bindings (CTR-0003).
