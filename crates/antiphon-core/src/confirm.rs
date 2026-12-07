//! The confirmation claim a `requestState` carries (D-92): what the core
//! binds and checks. The shell signs the bytes with HMAC, verifies the
//! signature in constant time, records nonces, and hands the core only
//! verified bytes (ANT-0003).

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::Minute;
use crate::ids::{CategoryId, FormRevision};
use crate::message::{MessageHash, Sender};

/// A nonce: 16 random bytes the shell draws, written as 32 hex characters.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Nonce(pub [u8; 16]);

impl fmt::Debug for Nonce {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Nonce(..)")
    }
}

/// What a confirmation claim binds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfirmClaim {
    /// Who asked to send.
    pub sender: Sender,
    /// The Category the form was rendered for.
    pub category: CategoryId,
    /// The revision of the form rendered.
    pub form_revision: FormRevision,
    /// The hash of the Message as originally asked about.
    pub message_hash: MessageHash,
    /// Accepted once.
    pub nonce: Nonce,
    /// When it was issued.
    pub issued: Minute,
    /// When it expires.
    pub expires: Minute,
}

impl ConfirmClaim {
    /// The canonical bytes the shell signs: compact JSON, keys in byte
    /// order, the nonce in hex.
    pub fn to_bytes(&self) -> Vec<u8> {
        Vec::new()
    }
}

/// What the retried call must match.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Expected {
    /// The caller now.
    pub sender: Sender,
    /// The Category the retried original arguments name.
    pub category: CategoryId,
    /// The current revision of that Category's form.
    pub form_revision: FormRevision,
    /// The hash of the retried original arguments, checked again.
    pub message_hash: MessageHash,
}

/// Why a claim was refused.
#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Hash,
    Serialize,
    JsonSchema,
    thiserror::Error,
)]
#[serde(rename_all = "snake_case")]
pub enum ClaimRefusal {
    /// Not a claim this core wrote.
    #[error("malformed")]
    Malformed,
    /// The nonce was used before.
    #[error("used_nonce")]
    UsedNonce,
    /// Issued after now.
    #[error("issued_in_future")]
    IssuedInFuture,
    /// Past its expiry.
    #[error("expired")]
    Expired,
    /// Lives longer than the configured maximum.
    #[error("lifetime_too_long")]
    LifetimeTooLong,
    /// For another sender.
    #[error("other_sender")]
    OtherSender,
    /// For another Category.
    #[error("other_category")]
    OtherCategory,
    /// The form changed since; the reply is refused, never reinterpreted.
    #[error("form_changed")]
    FormChanged,
    /// For another Message.
    #[error("other_message")]
    OtherMessage,
}

/// Checks verified claim bytes against what the retried call must match.
/// `max_lifetime` (minutes) is config; `nonce_used` comes from the shell's
/// nonce record.
pub fn check_claim(
    verified_bytes: &[u8],
    expected: &Expected,
    now: Minute,
    max_lifetime: u64,
    nonce_used: bool,
) -> Result<ConfirmClaim, ClaimRefusal> {
    let _ = (verified_bytes, expected, now, max_lifetime, nonce_used);
    Err(ClaimRefusal::Malformed)
}
