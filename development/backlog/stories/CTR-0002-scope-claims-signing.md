---
id: CTR-0002
context: Contract
epic: CTR
title: Scope claims, Ed25519 signing and verification
type: security
wave: 3
branch: story/CTR-0002-claims
model_tier: top
paths:
  - crates/counterpoint/src/claims.rs
  - crates/counterpoint/src/signing.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/claims_*.rs
  - crates/counterpoint/Cargo.toml
  - GLOSSARY.md
depends_on: [CTR-0001]
decisions: [D-04, D-25, D-03, D-06, D-35]
blocked_by_oq: []
acceptance:
  - "a claim signed with a key verifies with the matching public key and returns the same ScopeClaims"
  - "changing any byte of the payload or signature makes verification fail (property test)"
  - "verification fails when the claim's key id is not in the verifier's key set"
  - "verification fails when the audience is a different Motif"
  - "verification fails when now is after expires_at, and when issued_at is more than 5 seconds in the future"
  - "ScopeClaims::new refuses a lifetime longer than 60 seconds"
  - "the signed encoding is deterministic: signing the same claims twice gives identical bytes"
  - "authorize_call fails when the claims do not allow the Tool's required Scope"
  - "Debug output of a SigningKey never contains key material"
  - "signing_input returns exactly the bytes that sign covers, so an outside Ed25519 signer produces a signature verify accepts"
  - "check_signed_payload applies every verify check except the signature itself, and is only exposed through the edge wrapper"
security:
  - "Given an attacker swaps the key id for another key the verifier also trusts, when the claims are verified, then the signature fails because it covers the key id"
  - "Given claims signed for one Motif, when they are replayed to another Motif within their lifetime, then they are rejected as the wrong audience"
  - "Given a signed claims string with an extra segment, an algorithm field or any unknown or duplicate JSON key, when it is verified, then it is rejected"
  - "Given a valid payload re-encoded with padding or the standard base64 alphabet, when it is verified, then it is rejected as non-canonical"
  - "Given a signature that only a non-strict Ed25519 check would accept (small-order key, malleable signature), when it is verified, then it is rejected"
  - "Given a signed claims string longer than 4 KiB, when it is verified, then it is rejected before any decoding"
tasks:
  - claims.rs - ScopeClaims with validating constructor, UnixSeconds newtype
  - signing.rs - SigningKey (wraps ed25519_dalek::SigningKey, zeroize on drop), VerifyingKeySet, SignedClaims encode/decode, sign, verify
  - authorize_call(manifest spec, verified claims) -> Result<(), CounterpointError>
  - property tests for tamper, round trip, determinism
---

## Intent
A Motif can prove a call came from Cadence, for itself, recently, with the Scope the Tool needs, using only pure functions.

## Interface

```rust
pub struct UnixSeconds(pub u64);

pub struct ScopeClaims {
    pub issuer: String,        // Cadence's canonical URL, e.g. "https://stephengilboy.com/mcp"
    pub audience: MotifId,
    pub subject: SubjectId,
    pub grant: GrantId,
    pub scopes: ScopeSet,
    pub issued_at: UnixSeconds,
    pub expires_at: UnixSeconds,
    pub request: RequestId,
}
impl ScopeClaims {
    pub const MAX_LIFETIME_SECS: u64 = 60;
    pub fn new(/* all fields */) -> Result<Self, CounterpointError>; // expires_at > issued_at, lifetime <= 60
}

pub struct SigningKey { id: KeyId, key: ed25519_dalek::SigningKey }
impl SigningKey { pub fn from_bytes(id: KeyId, secret: &[u8; 32]) -> Self; pub fn verifying_key(&self) -> (KeyId, [u8; 32]); }
pub struct VerifyingKeySet(BTreeMap<KeyId, ed25519_dalek::VerifyingKey>);
impl VerifyingKeySet { pub fn from_pairs(pairs: &[(KeyId, [u8; 32])]) -> Result<Self, CounterpointError>; }

/// Wire form: "<kid>.<base64url(canonical JSON)>.<base64url(signature)>"
/// Canonical JSON: serde_json with keys in struct order (fixed), no whitespace; the signature covers "<kid>.<payload b64>".
pub struct SignedClaims(String);

pub fn sign(claims: &ScopeClaims, key: &SigningKey) -> SignedClaims;
pub fn verify(signed: &SignedClaims, keys: &VerifyingKeySet, expected_audience: &MotifId, now: UnixSeconds)
    -> Result<ScopeClaims, CounterpointError>;
pub fn authorize_call(tool: &ToolSpec, claims: &ScopeClaims) -> Result<(), CounterpointError>;

// For the edge (D-25): Workers sign and verify with native Web Crypto, Counterpoint does the rest.
pub fn signing_input(claims: &ScopeClaims, kid: &KeyId) -> Vec<u8>;   // "<kid>.<payload b64>" as bytes
pub fn assemble(signing_input: &[u8], signature: &[u8; 64]) -> SignedClaims;
pub struct SignatureParts { pub kid: KeyId, pub signing_input: Vec<u8>, pub signature: [u8; 64] }
pub fn split(signed: &SignedClaims) -> Result<SignatureParts, CounterpointError>;  // shape check only
/// Every check verify() makes after the signature. Call only after the signature over parts.signing_input verified.
pub fn check_signed_payload(parts: &SignatureParts, known_kids: &[KeyId], expected_audience: &MotifId, now: UnixSeconds)
    -> Result<ScopeClaims, CounterpointError>;

// New CounterpointError variants:
// MalformedClaims, UnknownKey(KeyId), BadSignature, WrongAudience { expected: MotifId, got: MotifId },
// Expired, IssuedInFuture, LifetimeTooLong, ScopeNotGranted(Scope)
```

## Notes
- Time is a parameter. No clock reads in the crate.
- `verify` checks, in order: shape, key id known, signature, audience, time, then decodes. Return the first failure; never decode an unverified payload into a ScopeClaims a caller could use.
- Use `ed25519_dalek::VerifyingKey::verify_strict`.
- Key bytes come in as arrays from the Worker (secret/var); this crate never reads env.

## Out of scope
Key rotation tooling, WASM bindings (CTR-0003).
