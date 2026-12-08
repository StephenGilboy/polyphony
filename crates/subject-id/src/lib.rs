//! The one SubjectId derivation (D-11, D-197, D-207), for the bootstrap.
//!
//! `SubjectId = subject_from_digest(HMAC-SHA256(key = pepper, message =
//! UTF-8 of normalise_email(address)))`. Counterpoint owns normalisation and
//! the SubjectId's encoding; this crate only adds the HMAC under the Subject
//! pepper, so it holds no rules of its own. Fermata computes the same with
//! Web Crypto and a non-extractable key (FU-367), and the deploy's Owner
//! check with `node:crypto`; all three run `vectors/subject-id.json`.
//!
//! Native only (`wasm32 = false`): the pepper reaches a Worker only as a
//! non-extractable Web Crypto key (D-25), never through this crate.

use std::fmt;

use base64::Engine;
use base64::alphabet;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use counterpoint::{
    CounterpointError, NormalisedEmail, SubjectId, normalise_email, subject_from_digest,
};
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

/// The Subject pepper's length in bytes (RFC 2104: no shorter than the hash).
pub const PEPPER_BYTES: usize = 32;
/// Its length as unpadded base64url.
pub const PEPPER_CHARS: usize = 43;

/// URL-safe alphabet, no padding written, padding refused on read, non-zero
/// trailing bits refused: every pepper has exactly one spelling.
const B64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(false),
);

/// Why a derivation was refused. Reason codes only: never the pepper, never
/// the address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The pepper is not exactly 32 bytes in canonical unpadded base64url.
    Pepper,
    /// Counterpoint refused the address (D-197); its error holds a reason
    /// code or a length, never the address.
    Email(CounterpointError),
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Refusal::Pepper => f.write_str("pepper: not 32 bytes of unpadded base64url"),
            Refusal::Email(e) => write!(f, "{e}"),
        }
    }
}

/// An environment's Subject pepper: 32 bytes. `Debug` never shows it, and
/// there is no `Display`, `Serialize` or accessor: it is only ever an HMAC
/// key.
pub struct SubjectPepper([u8; PEPPER_BYTES]);

impl SubjectPepper {
    /// Reads a pepper from its one spelling: 43 characters of unpadded
    /// base64url. Anything else (padding, whitespace, the standard alphabet,
    /// non-zero trailing bits, another length) is refused, never trimmed,
    /// padded or repaired.
    pub fn parse(text: &str) -> Result<Self, Refusal> {
        if text.len() != PEPPER_CHARS {
            return Err(Refusal::Pepper);
        }
        let bytes = B64.decode(text).map_err(|_| Refusal::Pepper)?;
        let key: [u8; PEPPER_BYTES] = bytes.try_into().map_err(|_| Refusal::Pepper)?;
        Ok(Self(key))
    }

    fn mac(&self) -> Hmac<Sha256> {
        // A key shorter than SHA-256's 64-byte block is zero-padded (RFC
        // 2104), so the key is written into a zeroed block and the
        // infallible constructor is used.
        let mut block = [0u8; 64];
        for (slot, byte) in block.iter_mut().zip(self.0.iter()) {
            *slot = *byte;
        }
        <Hmac<Sha256> as KeyInit>::new(&block.into())
    }
}

impl fmt::Debug for SubjectPepper {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SubjectPepper(<redacted>)")
    }
}

/// The SubjectId of a normalised address under a pepper.
pub fn derive_subject_id(pepper: &SubjectPepper, email: &NormalisedEmail) -> SubjectId {
    let mut m = pepper.mac();
    m.update(email.as_str().as_bytes());
    subject_from_digest(m.finalize().into_bytes().into())
}

/// Normalises the Owner's address as typed (D-197) and derives its
/// SubjectId: the normalised address is what gets stored.
pub fn derive_owner(
    pepper: &SubjectPepper,
    raw: &str,
) -> Result<(NormalisedEmail, SubjectId), Refusal> {
    let email = normalise_email(raw).map_err(Refusal::Email)?;
    let id = derive_subject_id(pepper, &email);
    Ok((email, id))
}
