//! SHA-256 digests as 64 lower-case hex characters (CTR-0007): the Manifest
//! digest is built on this, and CTR-0008's view digest reuses it.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::CounterpointError;

/// Hex characters in a digest.
const HEX_LEN: usize = 64;

/// A SHA-256 digest: exactly 64 lower-case hex characters. Parsing refuses
/// upper case, any other length and any other character, never normalising
/// (`InvalidOpaqueId`, keeping only the length). Digests are public to the
/// Owner and are not secrets, so equality is plain equality.
///
/// ```
/// use counterpoint::Sha256Digest;
///
/// assert_eq!(
///     Sha256Digest::of(b"abc").as_str(),
///     "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
/// );
/// assert!(Sha256Digest::try_from("BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD").is_err());
/// ```
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Sha256Digest(String);

impl Sha256Digest {
    /// The SHA-256 digest of `bytes`.
    pub fn of(bytes: &[u8]) -> Self {
        Self::from_hash(Sha256::digest(bytes).into())
    }

    /// A finished SHA-256, as its digest.
    pub(crate) fn from_hash(hash: [u8; 32]) -> Self {
        let mut hex = String::with_capacity(HEX_LEN);
        for b in hash {
            hex.push(char::from(HEX[usize::from(b >> 4)]));
            hex.push(char::from(HEX[usize::from(b & 0x0f)]));
        }
        Self(hex)
    }

    /// The digest as 64 lower-case hex characters.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

const HEX: &[u8; 16] = b"0123456789abcdef";

impl TryFrom<&str> for Sha256Digest {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        if s.len() == HEX_LEN
            && s.bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            Ok(Self(s.to_owned()))
        } else {
            Err(CounterpointError::invalid_opaque_id("Sha256Digest", s))
        }
    }
}

impl TryFrom<String> for Sha256Digest {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Self::try_from(s.as_str())
    }
}

impl From<Sha256Digest> for String {
    fn from(d: Sha256Digest) -> String {
        d.0
    }
}

impl fmt::Display for Sha256Digest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for Sha256Digest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Sha256Digest({})", self.0)
    }
}

impl JsonSchema for Sha256Digest {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Sha256Digest")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "A SHA-256 digest: 64 lower-case hex characters.",
            "type": "string",
            "pattern": "^[0-9a-f]{64}$",
            "minLength": 64,
            "maxLength": 64,
        })
    }
}
