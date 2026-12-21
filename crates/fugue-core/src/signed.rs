//! The signed Post index (FUG-0003; D-25, D-112): its envelope, the key set
//! that verifies it, and the floor below which no index is accepted.
//!
//! Wire form: `fugue-post-index-v1.<kid>.<payload>.<sig>`, where `payload`
//! is the index JSON's bytes and `sig` the 64-byte Ed25519 signature, both in
//! unpadded base64url. The signature covers `fugue-post-index-v1.<kid>.<payload>`
//! as ASCII bytes. The tag differs from Counterpoint's `scope-claims-v1`, so
//! no signed Scope claims ever read as a Post index, even under a key both
//! sets hold.
//!
//! At the edge, the shell splits with [`split_signed_index`], Web Crypto
//! verifies the signature over [`SignedIndexParts::signing_input`], and only
//! then [`accept_signed_post_index`] runs the rest. Natively,
//! [`verify_signed_index`] does the same with `ed25519-dalek`'s
//! `verify_strict`, then the very same rest. Post versions need no signature
//! of their own: [`accept_post_version`](crate::accept_post_version) binds
//! each one to the hash this index lists.
//!
//! The signed Page index (FUG-0014) has the same envelope under its own tag,
//! `fugue-page-index-v1`, signed with the same key pair: the tag keeps a
//! Post index and a Page index from ever reading as each other.

use std::collections::BTreeMap;
use std::fmt;

use base64::Engine;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use counterpoint::KeyId;

use crate::error::{FugueError, Rule, field, index};
use crate::ids::{Environment, Generation};
use crate::index::{PostIndex, accept_post_index};
use crate::limits::{MAX_INDEX_BYTES, MAX_KEY_ID_BYTES, MAX_PAGE_INDEX_BYTES};
use crate::page_index::{PageIndex, accept_page_index};

/// The type tag that starts every signed Post index.
pub const INDEX_ENVELOPE_TAG: &str = "fugue-post-index-v1";
/// The type tag that starts every signed Page index (FUG-0014).
pub const PAGE_INDEX_ENVELOPE_TAG: &str = "fugue-page-index-v1";
/// An Ed25519 signature in unpadded base64url.
const SIGNATURE_CHARS: usize = 86;

/// The most bytes in a signed Post index: the tag, the longest key id, the
/// largest index in unpadded base64url, the signature and three dots.
pub const MAX_SIGNED_INDEX_BYTES: usize = INDEX_ENVELOPE_TAG.len()
    + 1
    + MAX_KEY_ID_BYTES
    + 1
    + (4 * MAX_INDEX_BYTES).div_ceil(3)
    + 1
    + SIGNATURE_CHARS;

/// The most bytes in a signed Page index, counted as for
/// [`MAX_SIGNED_INDEX_BYTES`].
pub const MAX_SIGNED_PAGE_INDEX_BYTES: usize = PAGE_INDEX_ENVELOPE_TAG.len()
    + 1
    + MAX_KEY_ID_BYTES
    + 1
    + (4 * MAX_PAGE_INDEX_BYTES).div_ceil(3)
    + 1
    + SIGNATURE_CHARS;

/// Unpadded base64url that refuses padding and non-zero trailing bits, so
/// every byte string has one encoding.
const STRICT: GeneralPurpose = GeneralPurpose::new(
    &URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(false),
);

/// The keys whose signatures make a Post index for this environment, by key
/// id. Every key is canonically encoded, not of small order and
/// torsion-free, so a lax verifier (Web Crypto) and a strict one agree.
#[derive(Clone, PartialEq, Eq)]
pub struct IndexVerifyingKeys {
    keys: BTreeMap<KeyId, ed25519_dalek::VerifyingKey>,
}

impl IndexVerifyingKeys {
    /// The set of these `(key id, public key)` pairs. Refuses an empty list
    /// (`too_few`), a repeated key id or one key under two ids
    /// (`duplicate_id`), and any key that isn't a point, isn't canonically
    /// encoded, is of small order or isn't torsion-free (`weak_key`).
    pub fn from_pairs(pairs: &[(KeyId, [u8; 32])]) -> Result<Self, FugueError> {
        if pairs.is_empty() {
            return Err(FugueError::new("$", Rule::TooFew));
        }
        let mut keys = BTreeMap::new();
        for (i, (id, bytes)) in pairs.iter().enumerate() {
            let at = index("$", i);
            if keys.contains_key(id) {
                return Err(FugueError::with_sample(
                    field(&at, "kid"),
                    Rule::DuplicateId,
                    id.as_str(),
                ));
            }
            let Some(key) = vetted_key(bytes) else {
                return Err(FugueError::new(field(&at, "key"), Rule::WeakKey));
            };
            if keys
                .values()
                .any(|k: &ed25519_dalek::VerifyingKey| k == &key)
            {
                return Err(FugueError::new(field(&at, "key"), Rule::DuplicateId));
            }
            keys.insert(id.clone(), key);
        }
        Ok(Self { keys })
    }

    /// The key ids, in order.
    pub fn key_ids(&self) -> impl Iterator<Item = &KeyId> {
        self.keys.keys()
    }

    fn get(&self, id: &KeyId) -> Result<&ed25519_dalek::VerifyingKey, FugueError> {
        self.keys
            .get(id)
            .ok_or_else(|| FugueError::with_sample("$.kid", Rule::UnknownKey, id.as_str()))
    }
}

impl fmt::Debug for IndexVerifyingKeys {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IndexVerifyingKeys")
            .field("key_ids", &self.keys.keys().collect::<Vec<_>>())
            .finish()
    }
}

/// The key, if it decodes from exactly these bytes, isn't of small order
/// and is torsion-free. A copy of Counterpoint's private check (FU-365); a
/// test feeds both the same vectors.
fn vetted_key(bytes: &[u8; 32]) -> Option<ed25519_dalek::VerifyingKey> {
    let key = ed25519_dalek::VerifyingKey::from_bytes(bytes).ok()?;
    let point = key.to_edwards();
    let canonical = point.compress().to_bytes() == *bytes;
    (canonical && !key.is_weak() && point.is_torsion_free()).then_some(key)
}

/// A signed Post index taken apart by [`split_signed_index`]: the key id,
/// the bytes the signature covers, the signature and the payload. Only
/// `split_signed_index` makes one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedIndexParts {
    kid: KeyId,
    input_len: usize,
    signature: [u8; 64],
    payload: Vec<u8>,
}

impl SignedIndexParts {
    /// The key id the index names.
    pub fn kid(&self) -> &KeyId {
        &self.kid
    }
    /// How many leading bytes of the signed text the signature covers: the
    /// tag, the key id and the payload, with their dots.
    pub fn input_len(&self) -> usize {
        self.input_len
    }
    /// The 64-byte Ed25519 signature.
    pub fn signature(&self) -> &[u8; 64] {
        &self.signature
    }
}

/// Checks a signed Post index's shape without reading its JSON, in this
/// order: at most [`MAX_SIGNED_INDEX_BYTES`] (`too_large`); then ASCII,
/// exactly four `.`-separated segments, the `fugue-post-index-v1` tag, a key
/// id, a non-empty canonical base64url payload and an 86-character canonical
/// base64url signature (`malformed_envelope`).
pub fn split_signed_index(text: &str) -> Result<SignedIndexParts, FugueError> {
    split_tagged(text, INDEX_ENVELOPE_TAG, MAX_SIGNED_INDEX_BYTES)
}

/// Checks a signed Page index's shape as [`split_signed_index`] does a Post
/// index's, with the `fugue-page-index-v1` tag and
/// [`MAX_SIGNED_PAGE_INDEX_BYTES`]. A signed Post index is
/// `malformed_envelope` here, and a signed Page index there.
pub fn split_signed_page_index(text: &str) -> Result<SignedIndexParts, FugueError> {
    split_tagged(text, PAGE_INDEX_ENVELOPE_TAG, MAX_SIGNED_PAGE_INDEX_BYTES)
}

fn split_tagged(
    text: &str,
    expected_tag: &str,
    max_bytes: usize,
) -> Result<SignedIndexParts, FugueError> {
    if text.len() > max_bytes {
        return Err(FugueError::new("$", Rule::TooLarge));
    }
    let malformed = || FugueError::new("$", Rule::MalformedEnvelope);
    if !text.is_ascii() {
        return Err(malformed());
    }
    let segments: Vec<&str> = text.split('.').collect();
    let [tag, kid, payload, signature] = segments.as_slice() else {
        return Err(malformed());
    };
    if *tag != expected_tag {
        return Err(malformed());
    }
    let kid = KeyId::try_from(*kid).map_err(|_| malformed())?;
    let payload = match STRICT.decode(payload) {
        Ok(bytes) if !bytes.is_empty() => bytes,
        _ => return Err(malformed()),
    };
    let signature_bytes: [u8; 64] = if signature.len() == SIGNATURE_CHARS {
        STRICT
            .decode(signature)
            .ok()
            .and_then(|b| b.try_into().ok())
    } else {
        None
    }
    .ok_or_else(malformed)?;
    Ok(SignedIndexParts {
        kid,
        input_len: text.len() - signature.len() - 1,
        signature: signature_bytes,
        payload,
    })
}

/// The floor rule on its own: an index whose generation is below `floor`,
/// the highest generation Fugue has accepted, is `index_went_back`. For an
/// index already accepted and held, checked again on every call.
pub fn index_at_least(index: &PostIndex, floor: Option<Generation>) -> Result<(), FugueError> {
    match floor {
        Some(f) if index.generation() < f => Err(FugueError::with_sample(
            "$.generation",
            Rule::IndexWentBack,
            &index.generation().get().to_string(),
        )),
        _ => Ok(()),
    }
}

/// Every check after the signature, shared by [`accept_signed_post_index`]
/// and [`verify_signed_index`]: the key id is in `keys` (`unknown_key`), the
/// payload is a Post index for `expected` ([`accept_post_index`]), and its
/// generation is at least `floor` (`index_went_back`).
fn check_payload(
    parts: &SignedIndexParts,
    keys: &IndexVerifyingKeys,
    expected: Environment,
    floor: Option<Generation>,
) -> Result<PostIndex, Vec<FugueError>> {
    keys.get(&parts.kid).map_err(|e| vec![e])?;
    let index = accept_post_index(&parts.payload, expected)?;
    index_at_least(&index, floor).map_err(|e| vec![e])?;
    Ok(index)
}

/// Accepts a signed Post index **after** the shell has verified its
/// signature (Web Crypto, over the first [`SignedIndexParts::input_len`]
/// bytes, with the key its kid names): splits it again, then runs every
/// check after the signature.
pub fn accept_signed_post_index(
    keys: &IndexVerifyingKeys,
    text: &str,
    expected: Environment,
    floor: Option<Generation>,
) -> Result<PostIndex, Vec<FugueError>> {
    let parts = split_signed_index(text).map_err(|e| vec![e])?;
    check_payload(&parts, keys, expected, floor)
}

/// Verifies and accepts a signed Post index natively: split, a known key id
/// (`unknown_key`), the strict Ed25519 signature (`bad_signature`), then the
/// same checks as [`accept_signed_post_index`].
pub fn verify_signed_index(
    keys: &IndexVerifyingKeys,
    text: &str,
    expected: Environment,
    floor: Option<Generation>,
) -> Result<PostIndex, Vec<FugueError>> {
    let parts = split_signed_index(text).map_err(|e| vec![e])?;
    verify_parts(keys, text, &parts)?;
    check_payload(&parts, keys, expected, floor)
}

/// The strict Ed25519 signature check over a split envelope's signed text.
fn verify_parts(
    keys: &IndexVerifyingKeys,
    text: &str,
    parts: &SignedIndexParts,
) -> Result<(), Vec<FugueError>> {
    let key = keys.get(&parts.kid).map_err(|e| vec![e])?;
    let signature = ed25519_dalek::Signature::from_bytes(&parts.signature);
    let input = text.as_bytes().get(..parts.input_len).unwrap_or_default();
    key.verify_strict(input, &signature)
        .map_err(|_| vec![FugueError::new("$", Rule::BadSignature)])
}

/// The bytes a Post index's signature covers, for `index_bytes` under key id
/// `kid`: `fugue-post-index-v1.<kid>.<payload>`.
pub fn signing_input(kid: &KeyId, index_bytes: &[u8]) -> String {
    format!(
        "{INDEX_ENVELOPE_TAG}.{}.{}",
        kid.as_str(),
        STRICT.encode(index_bytes)
    )
}

/// The floor rule for a Page index, as [`index_at_least`] for a Post index;
/// the Page index keeps a floor of its own.
pub fn page_index_at_least(index: &PageIndex, floor: Option<Generation>) -> Result<(), FugueError> {
    match floor {
        Some(f) if index.generation() < f => Err(FugueError::with_sample(
            "$.generation",
            Rule::IndexWentBack,
            &index.generation().get().to_string(),
        )),
        _ => Ok(()),
    }
}

fn check_page_payload(
    parts: &SignedIndexParts,
    keys: &IndexVerifyingKeys,
    expected: Environment,
    floor: Option<Generation>,
) -> Result<PageIndex, Vec<FugueError>> {
    keys.get(&parts.kid).map_err(|e| vec![e])?;
    let index = accept_page_index(&parts.payload, expected)?;
    page_index_at_least(&index, floor).map_err(|e| vec![e])?;
    Ok(index)
}

/// Accepts a signed Page index **after** the shell has verified its
/// signature, as [`accept_signed_post_index`] does a Post index: the tag,
/// a known key id, a Page index for `expected` ([`accept_page_index`]) and
/// the Page index's own floor.
pub fn accept_signed_page_index(
    keys: &IndexVerifyingKeys,
    text: &str,
    expected: Environment,
    floor: Option<Generation>,
) -> Result<PageIndex, Vec<FugueError>> {
    let parts = split_signed_page_index(text).map_err(|e| vec![e])?;
    check_page_payload(&parts, keys, expected, floor)
}

/// Verifies and accepts a signed Page index natively, as
/// [`verify_signed_index`] does a Post index.
pub fn verify_signed_page_index(
    keys: &IndexVerifyingKeys,
    text: &str,
    expected: Environment,
    floor: Option<Generation>,
) -> Result<PageIndex, Vec<FugueError>> {
    let parts = split_signed_page_index(text).map_err(|e| vec![e])?;
    verify_parts(keys, text, &parts)?;
    check_page_payload(&parts, keys, expected, floor)
}

/// The bytes a Page index's signature covers:
/// `fugue-page-index-v1.<kid>.<payload>`.
pub fn page_signing_input(kid: &KeyId, index_bytes: &[u8]) -> String {
    format!(
        "{PAGE_INDEX_ENVELOPE_TAG}.{}.{}",
        kid.as_str(),
        STRICT.encode(index_bytes)
    )
}

/// The signed index (Post or Page) from a signing input and a signature
/// over it.
pub fn assemble(signing_input: &str, signature: &[u8; 64]) -> String {
    format!("{signing_input}.{}", STRICT.encode(signature))
}
