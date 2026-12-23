//! Signing and verifying Scope claims with Ed25519 (D-04, D-25).
//!
//! Wire form: `scope-claims-v1.<kid>.<payload>.<sig>`, where `payload` is the
//! claims' canonical JSON and `sig` the 64-byte Ed25519 signature, both in
//! unpadded base64url. The signature covers `scope-claims-v1.<kid>.<payload>`
//! as ASCII bytes. The leading type tag keeps these bytes from ever reading as
//! any other signed thing (Tonic's documents, Fermata's requests, a later
//! claims version); there is no algorithm field: the algorithm is Ed25519
//! because the key set holds only Ed25519 keys.
//!
//! Every function is pure: keys and the time are arguments. Natively,
//! [`sign`] and [`verify`] do the Ed25519 work with `ed25519-dalek`
//! (`verify_strict`). At the edge, Workers sign and verify with Web Crypto
//! and Counterpoint does the rest: [`signing_input`], [`assemble`], [`split`]
//! and, with the `edge` feature, `edge::check_signed_payload`, which runs the
//! very code [`verify`] runs after the signature.

use std::collections::BTreeMap;
use std::fmt;

use base64::Engine;
use base64::alphabet;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use ed25519_dalek::Signer;

use crate::calls::missing_scope;
use crate::claims::{
    CallDigest, Issuer, MAX_SIGNED_CLAIMS_BYTES, ScopeClaims, UnixSeconds, decode_canonical,
};
use crate::error::CounterpointError;
use crate::ids::{KeyId, MotifId};
use crate::manifest::ToolSpec;

/// The type tag that starts every signed Scope claims string.
const TAG: &str = "scope-claims-v1";
/// The longest key id.
const MAX_KID_CHARS: usize = 32;
/// An Ed25519 signature in unpadded base64url.
const SIGNATURE_CHARS: usize = 86;
/// How far in the future `issued_at` may be, in seconds.
const FUTURE_SKEW_SECS: u64 = 5;

/// The one base64 engine: URL-safe alphabet, no padding written, padding
/// refused on read, non-zero trailing bits refused. Every byte string has
/// exactly one encoding it decodes from.
const B64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(false),
);

/// The wire length of claims whose JSON payload is `payload_len` bytes,
/// signed under the longest key id.
pub(crate) fn wire_len_for_payload(payload_len: usize) -> usize {
    let encoded = (4 * payload_len).div_ceil(3);
    TAG.len() + 1 + MAX_KID_CHARS + 1 + encoded + 1 + SIGNATURE_CHARS
}

/// Cadence's key for signing Scope claims, with its key id.
///
/// No `Clone`; `Debug` shows the key id only; the secret is wiped when the
/// key is dropped. The caller's own copy of the 32 secret bytes is the
/// caller's to wipe.
pub struct SigningKey {
    id: KeyId,
    key: ed25519_dalek::SigningKey,
}

impl SigningKey {
    /// The key with this id and 32-byte Ed25519 secret (seed).
    pub fn from_bytes(id: KeyId, secret: &[u8; 32]) -> Self {
        Self {
            id,
            key: ed25519_dalek::SigningKey::from_bytes(secret),
        }
    }

    /// The key id.
    pub fn id(&self) -> &KeyId {
        &self.id
    }

    /// The 32-byte public key, for a [`VerifyingKeySet`].
    pub fn verifying_key(&self) -> [u8; 32] {
        self.key.verifying_key().to_bytes()
    }
}

impl fmt::Debug for SigningKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SigningKey")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

/// The public keys a Motif trusts for one issuer (Cadence in this
/// environment), by key id. Several ids at once is normal during rotation.
///
/// Every key in a set is canonically encoded, not of small order and
/// torsion-free, so a lax verifier (such as Web Crypto at the edge) and a
/// strict one agree on everything signed with it.
#[derive(Clone, PartialEq, Eq)]
pub struct VerifyingKeySet {
    issuer: Issuer,
    keys: BTreeMap<KeyId, ed25519_dalek::VerifyingKey>,
}

impl VerifyingKeySet {
    /// The set of these `(key id, public key)` pairs, for `issuer`. Refuses
    /// an empty list (`EmptyKeySet`), a repeated key id or one key under two
    /// ids (`DuplicateKey`), and any key that isn't a point, isn't
    /// canonically encoded, is of small order or isn't torsion-free
    /// (`WeakVerifyingKey`).
    pub fn from_pairs(
        issuer: Issuer,
        pairs: &[(KeyId, [u8; 32])],
    ) -> Result<Self, CounterpointError> {
        if pairs.is_empty() {
            return Err(CounterpointError::EmptyKeySet);
        }
        let mut keys = BTreeMap::new();
        for (id, bytes) in pairs {
            if keys.contains_key(id) {
                return Err(CounterpointError::DuplicateKey(id.clone()));
            }
            let key =
                vetted_key(bytes).ok_or_else(|| CounterpointError::WeakVerifyingKey(id.clone()))?;
            if keys
                .values()
                .any(|k: &ed25519_dalek::VerifyingKey| k == &key)
            {
                return Err(CounterpointError::DuplicateKey(id.clone()));
            }
            keys.insert(id.clone(), key);
        }
        Ok(Self { issuer, keys })
    }

    /// The issuer the set was built for.
    pub fn issuer(&self) -> &Issuer {
        &self.issuer
    }

    /// The key ids, in order.
    pub fn key_ids(&self) -> impl Iterator<Item = &KeyId> {
        self.keys.keys()
    }

    fn get(&self, id: &KeyId) -> Result<&ed25519_dalek::VerifyingKey, CounterpointError> {
        self.keys
            .get(id)
            .ok_or_else(|| CounterpointError::UnknownKey(id.clone()))
    }
}

impl fmt::Debug for VerifyingKeySet {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VerifyingKeySet")
            .field("issuer", &self.issuer)
            .field("key_ids", &self.keys.keys().collect::<Vec<_>>())
            .finish()
    }
}

/// The key, if it decodes from exactly these bytes, isn't of small order
/// and is torsion-free.
fn vetted_key(bytes: &[u8; 32]) -> Option<ed25519_dalek::VerifyingKey> {
    let key = ed25519_dalek::VerifyingKey::from_bytes(bytes).ok()?;
    let point = key.to_edwards();
    let canonical = point.compress().to_bytes() == *bytes;
    (canonical && !key.is_weak() && point.is_torsion_free()).then_some(key)
}

/// Signed Scope claims as they travel: an opaque string until [`split`] or
/// [`verify`] judges it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedClaims(String);

impl SignedClaims {
    /// Any string from the wire; nothing is checked yet.
    pub fn from_wire(s: String) -> Self {
        Self(s)
    }

    /// The wire string.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl From<SignedClaims> for String {
    fn from(signed: SignedClaims) -> String {
        signed.0
    }
}

/// The bytes an Ed25519 signature over Scope claims covers:
/// `scope-claims-v1.<kid>.<payload>`. Only [`signing_input`] and [`split`]
/// make one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SigningInput(Vec<u8>);

impl SigningInput {
    /// The bytes to sign or verify.
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

/// The signing input for `claims` under key id `kid`.
pub fn signing_input(claims: &ScopeClaims, kid: &KeyId) -> SigningInput {
    let payload = B64.encode(claims.canonical_json());
    SigningInput(format!("{TAG}.{kid}.{payload}").into_bytes())
}

/// The wire form of a signing input and a signature over it (made, for
/// example, by Web Crypto at the edge).
pub fn assemble(signing_input: &SigningInput, signature: &[u8; 64]) -> SignedClaims {
    let input = String::from_utf8_lossy(&signing_input.0);
    SignedClaims(format!("{input}.{}", B64.encode(signature)))
}

/// Signs `claims` with `key`. Ed25519 is deterministic: the same claims and
/// key always give the same string.
pub fn sign(claims: &ScopeClaims, key: &SigningKey) -> SignedClaims {
    let input = signing_input(claims, &key.id);
    let signature = key.key.sign(&input.0).to_bytes();
    assemble(&input, &signature)
}

/// Signed claims taken apart by [`split`]: the key id, the signing input and
/// the signature. Read-only, and only `split` makes one, so the signing input
/// verified is always the one whose payload is checked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignatureParts {
    kid: KeyId,
    signing_input: SigningInput,
    signature: [u8; 64],
    payload: Vec<u8>,
}

impl SignatureParts {
    /// The key id the claims name.
    pub fn kid(&self) -> &KeyId {
        &self.kid
    }

    /// The bytes the signature must cover.
    pub fn signing_input(&self) -> &SigningInput {
        &self.signing_input
    }

    /// The 64-byte Ed25519 signature.
    pub fn signature(&self) -> &[u8; 64] {
        &self.signature
    }
}

/// Checks the shape of signed claims, without parsing any JSON, in this
/// order: at most [`MAX_SIGNED_CLAIMS_BYTES`] (`ClaimsTooLarge`, before
/// anything else); then ASCII, exactly four `.`-separated segments, the
/// `scope-claims-v1` tag, a key id, a non-empty canonical base64url payload
/// and an 86-character canonical base64url signature (`MalformedClaims`).
pub fn split(signed: &SignedClaims) -> Result<SignatureParts, CounterpointError> {
    let s = signed.0.as_str();
    if s.len() > MAX_SIGNED_CLAIMS_BYTES {
        return Err(CounterpointError::ClaimsTooLarge { len: s.len() });
    }
    if !s.is_ascii() {
        return Err(CounterpointError::MalformedClaims("not ASCII"));
    }
    let segments: Vec<&str> = s.split('.').collect();
    let [tag, kid, payload, signature] = segments.as_slice() else {
        return Err(CounterpointError::MalformedClaims(
            "not four dot-separated segments",
        ));
    };
    if *tag != TAG {
        return Err(CounterpointError::MalformedClaims("unknown type tag"));
    }
    let kid =
        KeyId::try_from(*kid).map_err(|_| CounterpointError::MalformedClaims("invalid key id"))?;
    let payload_bytes = match B64.decode(payload) {
        Ok(bytes) if !bytes.is_empty() => bytes,
        _ => {
            return Err(CounterpointError::MalformedClaims(
                "payload is not canonical base64url",
            ));
        }
    };
    let signature_bytes: [u8; 64] = if signature.len() == SIGNATURE_CHARS {
        B64.decode(signature).ok().and_then(|b| b.try_into().ok())
    } else {
        None
    }
    .ok_or(CounterpointError::MalformedClaims(
        "signature is not canonical base64url",
    ))?;
    let input_len = s.len() - signature.len() - 1;
    Ok(SignatureParts {
        kid,
        signing_input: SigningInput(s.as_bytes()[..input_len].to_vec()),
        signature: signature_bytes,
        payload: payload_bytes,
    })
}

/// Claims that passed [`verify`] (or the edge's equivalent). There is no
/// other way to make one, so [`authorize_call`] can't be handed claims nobody
/// checked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedClaims(ScopeClaims);

impl VerifiedClaims {
    /// The claims.
    pub fn claims(&self) -> &ScopeClaims {
        &self.0
    }

    /// The claims, by value.
    pub fn into_claims(self) -> ScopeClaims {
        self.0
    }
}

/// Every check after the signature, shared by [`verify`] and the edge so
/// the two can't drift. First failure wins, in this order: key id known;
/// payload is canonical claims JSON; the claims' own rules; issuer; audience;
/// expiry; issued in the future.
fn check_payload(
    parts: &SignatureParts,
    keys: &VerifyingKeySet,
    expected_audience: &MotifId,
    now: UnixSeconds,
) -> Result<VerifiedClaims, CounterpointError> {
    keys.get(&parts.kid)?;
    let claims = decode_canonical(&parts.payload)?;
    if claims.issuer() != keys.issuer() {
        return Err(CounterpointError::WrongIssuer);
    }
    if claims.audience() != expected_audience {
        return Err(CounterpointError::WrongAudience {
            expected: expected_audience.clone(),
            got: claims.audience().clone(),
        });
    }
    if now >= claims.expires_at() {
        return Err(CounterpointError::Expired);
    }
    if claims.issued_at().get() > now.get().saturating_add(FUTURE_SKEW_SECS) {
        return Err(CounterpointError::IssuedInFuture);
    }
    Ok(VerifiedClaims(claims))
}

/// Verifies signed claims for the Motif `expected_audience` at time `now`:
/// [`split`]; the key id is in `keys` (`UnknownKey`); the strict Ed25519
/// signature verifies (`BadSignature`); then, and only then, the payload is
/// decoded and checked: canonical JSON (`MalformedClaims`), the claims' rules,
/// issuer is the set's (`WrongIssuer`), audience (`WrongAudience`), `now` is
/// before `expires_at` (`Expired`), and `issued_at` at most 5 seconds after
/// `now` (`IssuedInFuture`). The first failure is returned.
pub fn verify(
    signed: &SignedClaims,
    keys: &VerifyingKeySet,
    expected_audience: &MotifId,
    now: UnixSeconds,
) -> Result<VerifiedClaims, CounterpointError> {
    let parts = split(signed)?;
    let key = keys.get(&parts.kid)?;
    let signature = ed25519_dalek::Signature::from_bytes(&parts.signature);
    key.verify_strict(parts.signing_input.as_bytes(), &signature)
        .map_err(|_| CounterpointError::BadSignature)?;
    check_payload(&parts, keys, expected_audience, now)
}

/// Whether verified claims let their holder call `tool`: the Tool must belong
/// to the claims' audience (`WrongAudience`); claims that name a call must
/// name this Tool and the digest of what the Motif `received` beside them
/// (`WrongCall`, D-409); and the claims must allow the Tool's required Scope
/// exactly: else `ScopeNotGranted` for a Public Scope and
/// `UnknownTool` for any other, the same answers Cadence gives (D-196).
///
/// `received` is [`CallTexts::digest`](crate::CallTexts::digest) of the texts
/// as they arrived, asked before any of them is parsed, or `None` when they
/// can't be hashed (not text, or over the limit). Claims that name no call,
/// the form from before Contract 0.2.2, pass that step whatever it is.
///
/// Only [`VerifiedClaims`] are accepted; claims built in code are not:
///
/// ```compile_fail
/// use counterpoint::{authorize_call, ScopeClaims, ToolSpec};
///
/// fn call(tool: &ToolSpec, claims: &ScopeClaims) {
///     let _ = authorize_call(tool, claims, None);
/// }
/// ```
///
/// while the same code with verified claims compiles:
///
/// ```
/// use counterpoint::{authorize_call, ToolSpec, VerifiedClaims};
///
/// fn call(tool: &ToolSpec, claims: &VerifiedClaims) {
///     let _ = authorize_call(tool, claims, None);
/// }
/// ```
pub fn authorize_call(
    tool: &ToolSpec,
    claims: &VerifiedClaims,
    received: Option<&CallDigest>,
) -> Result<(), CounterpointError> {
    let claims = claims.claims();
    let motif = tool.name().motif();
    if motif != claims.audience() {
        return Err(CounterpointError::WrongAudience {
            expected: motif.clone(),
            got: claims.audience().clone(),
        });
    }
    if let Some(call) = claims.call()
        && (&call.tool != tool.name() || received != Some(&call.sha256))
    {
        return Err(CounterpointError::WrongCall);
    }
    if claims.scopes().allows(tool.required_scope()) {
        Ok(())
    } else {
        Err(missing_scope(tool))
    }
}

/// For the edge (D-25), with the `edge` feature only: CTR-0003's
/// `verifyClaims()` is the one intended caller.
#[cfg(feature = "edge")]
pub mod edge {
    use super::{
        CounterpointError, MotifId, SignatureParts, UnixSeconds, VerifiedClaims, VerifyingKeySet,
    };

    /// Every check [`verify`](super::verify) makes after the signature, by
    /// the same code. Call it only after the platform verified
    /// `parts.signature()` over `parts.signing_input()` with the key named
    /// `parts.kid()`, imported from the same bytes `keys` was built from.
    pub fn check_signed_payload(
        parts: &SignatureParts,
        keys: &VerifyingKeySet,
        expected_audience: &MotifId,
        now: UnixSeconds,
    ) -> Result<VerifiedClaims, CounterpointError> {
        super::check_payload(parts, keys, expected_audience, now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_refuses_padding_the_standard_alphabet_and_trailing_bits() {
        assert_eq!(B64.decode("QQ").unwrap(), b"A");
        for bad in ["QQ==", "QR", "+/8", "QQ=", "Q", "Q Q"] {
            assert!(B64.decode(bad).is_err(), "{bad}");
        }
        assert_eq!(B64.encode([0xfb, 0xff]), "-_8");
    }

    #[test]
    fn the_wire_length_bound_matches_real_encodings() {
        for n in 0..50 {
            let encoded = B64.encode(vec![0u8; n]).len();
            assert_eq!(
                wire_len_for_payload(n),
                TAG.len() + 1 + 32 + 1 + encoded + 1 + 86,
                "{n}"
            );
        }
        assert_eq!(B64.encode([0u8; 64]).len(), SIGNATURE_CHARS);
    }
}
