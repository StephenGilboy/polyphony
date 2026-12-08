//! The two HMAC keys Fugue's rules take: the duplicate-key key and the Feed
//! cursor keys, from two separate secrets (FU-218). A set that reuses bytes
//! is refused. The handle has no getter.

use base64::Engine;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use counterpoint::KeyId;
use fugue_core::{DuplicateKeyKey, FeedCursorKey, FeedCursorKeys};
use schemars::JsonSchema;
use serde::Deserialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, shape, wire};
use crate::wire_limits::fit;

/// Unpadded base64url that refuses padding and non-zero trailing bits, so a
/// secret has one spelling.
const STRICT: GeneralPurpose = GeneralPurpose::new(
    &URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(false),
);

/// One Feed cursor key: its id and its secret (unpadded base64url of 32
/// bytes).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CursorKeyWire {
    /// The key id the cursor names.
    pub kid: String,
    /// The secret: 32 bytes in unpadded base64url.
    pub secret: String,
}

/// The Feed cursor keys: the one that signs and the earlier ones still
/// accepted.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CursorKeysWire {
    /// The current key, which signs.
    pub current: CursorKeyWire,
    /// Earlier keys still accepted.
    pub accepted: Vec<CursorKeyWire>,
}

pub(crate) fn secret(s: &str, path: &str) -> Result<[u8; 32], BindingError> {
    STRICT
        .decode(s)
        .ok()
        .and_then(|b| <[u8; 32]>::try_from(b).ok())
        .ok_or_else(|| shape(path))
}

pub(crate) struct KeySet {
    pub(crate) duplicate: DuplicateKeyKey,
    pub(crate) cursor: FeedCursorKeys,
}

/// Fugue's keys, or why they were refused.
#[wasm_bindgen]
pub struct Keys(Result<KeySet, BindingError>);

#[wasm_bindgen]
impl Keys {
    /// The duplicate-key key from `duplicate_key_secret` and the Feed cursor
    /// keys from `cursor_keys`: two separate secrets. Refused
    /// (`SameKeyBytes`) when any cursor key's bytes equal the duplicate-key
    /// key's, or two cursor keys' bytes are equal.
    #[wasm_bindgen(constructor)]
    pub fn new(duplicate_key_secret: &str, cursor_keys: &str) -> Keys {
        Keys(make(duplicate_key_secret, cursor_keys))
    }

    /// `null` if the keys were accepted, or why not. Never the keys.
    pub fn status(&self) -> String {
        answer(self.get().map(|_| ()))
    }
}

impl Keys {
    pub(crate) fn get(&self) -> Result<&KeySet, BindingError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

fn make(duplicate_key_secret: &str, cursor_keys: &str) -> Result<KeySet, BindingError> {
    fit("Keys", "duplicate_key_secret", duplicate_key_secret)?;
    fit("Keys", "cursor_keys", cursor_keys)?;
    let duplicate = secret(duplicate_key_secret, "duplicate_key_secret")?;
    let w: CursorKeysWire = wire(cursor_keys, "cursor_keys")?;
    let mut seen: Vec<[u8; 32]> = vec![duplicate];
    let mut pair =
        |k: &CursorKeyWire, path: &str| -> Result<(KeyId, FeedCursorKey), BindingError> {
            let id = KeyId::try_from(k.kid.as_str()).map_err(|_| shape(format!("{path}.kid")))?;
            let bytes = secret(&k.secret, &format!("{path}.secret"))?;
            if seen.contains(&bytes) {
                return Err(BindingError::SameKeyBytes);
            }
            seen.push(bytes);
            Ok((id, FeedCursorKey::from(bytes)))
        };
    let current = pair(&w.current, "cursor_keys.current")?;
    let accepted = w
        .accepted
        .iter()
        .enumerate()
        .map(|(i, k)| pair(k, &format!("cursor_keys.accepted[{i}]")))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(KeySet {
        duplicate: DuplicateKeyKey::from(duplicate),
        cursor: FeedCursorKeys::new(current, accepted)?,
    })
}
