//! The confirmation claim a `requestState` carries (D-92): what the core
//! binds and checks. The shell signs the bytes with HMAC, verifies the
//! signature in constant time, records nonces, and hands the core only
//! verified bytes (ANT-0003).

use std::fmt;

use counterpoint::SubjectId;
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::json;

use crate::calendar::{Minute, Minutes};
use crate::digest::hex;
use crate::error::Problems;
use crate::ids::{CategoryId, ChatSession, FormRevision};
use crate::json::{self, J};
use crate::limits::{MAX_CLAIM_BYTES, MAX_CLAIM_LIFETIME};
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
        let sender = match &self.sender {
            Sender::Verified(s) => json!({"verified": s.as_str()}),
            Sender::Chat(c) => json!({"chat": c.as_str()}),
        };
        let value = json!({
            "category": self.category.as_str(),
            "expires": self.expires.0,
            "form_revision": self.form_revision.as_str(),
            "issued": self.issued.0,
            "message_hash": self.message_hash.as_str(),
            "nonce": hex(&self.nonce.0),
            "sender": sender,
        });
        // `Value`'s Display is compact JSON and cannot fail; without
        // `preserve_order` its objects are BTreeMaps, so keys are in byte order.
        value.to_string().into_bytes()
    }

    /// Reads claim bytes this core wrote; `None` for anything else.
    fn read(bytes: &[u8]) -> Option<Self> {
        let text = std::str::from_utf8(bytes).ok()?;
        let root = json::read(text, MAX_CLAIM_BYTES).ok()?;
        let mut p = Problems::new();
        let obj = json::object(
            &mut p,
            &root,
            "$",
            &[
                "category",
                "expires",
                "form_revision",
                "issued",
                "message_hash",
                "nonce",
                "sender",
            ],
            &[],
        )?;
        let string = |name: &str| match obj.get(name) {
            Some(J::Str(s)) => Some(s.as_str()),
            _ => None,
        };
        let minute = |name: &str| match obj.get(name) {
            Some(J::Int(i)) => u64::try_from(*i).ok().map(Minute),
            _ => None,
        };
        let sender = match obj.get("sender") {
            Some(J::Obj(pairs)) => match pairs.as_slice() {
                [(k, J::Str(id))] if k == "verified" => {
                    SubjectId::try_from(id.as_str()).ok().map(Sender::Verified)
                }
                [(k, J::Str(id))] if k == "chat" => ChatSession::parse(id).map(Sender::Chat),
                _ => None,
            },
            _ => None,
        }?;
        let hash = string("message_hash")?;
        let hash_ok = hash.len() == 64
            && hash
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c));
        let nonce = parse_nonce(string("nonce")?)?;
        let claim = Self {
            sender,
            category: CategoryId::parse(string("category")?)?,
            form_revision: FormRevision::parse(string("form_revision")?)?,
            message_hash: hash_ok.then(|| MessageHash(hash.to_owned()))?,
            nonce,
            issued: minute("issued")?,
            expires: minute("expires")?,
        };
        // Only the one byte form this core writes is accepted.
        (p.is_empty() && claim.to_bytes() == bytes).then_some(claim)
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
/// `max_lifetime` is config, clamped to [`MAX_CLAIM_LIFETIME`]; `nonce_used` comes from the shell's nonce
/// record. Refusals are checked in this order: malformed, used nonce, issued
/// after now, lifetime, expiry, sender, Category, form revision, Message.
pub fn check_claim(
    verified_bytes: &[u8],
    expected: &Expected,
    now: Minute,
    max_lifetime: Minutes,
    nonce_used: bool,
) -> Result<ConfirmClaim, ClaimRefusal> {
    let claim = ConfirmClaim::read(verified_bytes).ok_or(ClaimRefusal::Malformed)?;
    let max_lifetime = max_lifetime.min(MAX_CLAIM_LIFETIME);
    let refusal = if nonce_used {
        Some(ClaimRefusal::UsedNonce)
    } else if claim.issued > now {
        Some(ClaimRefusal::IssuedInFuture)
    } else if claim
        .expires
        .since(claim.issued)
        .is_none_or(|lifetime| lifetime > max_lifetime)
    {
        Some(ClaimRefusal::LifetimeTooLong)
    } else if now > claim.expires {
        Some(ClaimRefusal::Expired)
    } else if claim.sender != expected.sender {
        Some(ClaimRefusal::OtherSender)
    } else if claim.category != expected.category {
        Some(ClaimRefusal::OtherCategory)
    } else if claim.form_revision != expected.form_revision {
        Some(ClaimRefusal::FormChanged)
    } else if claim.message_hash != expected.message_hash {
        Some(ClaimRefusal::OtherMessage)
    } else {
        None
    };
    match refusal {
        Some(r) => Err(r),
        None => Ok(claim),
    }
}

fn parse_nonce(s: &str) -> Option<Nonce> {
    let b = s.as_bytes();
    if b.len() != 32 {
        return None;
    }
    let digit = |c: u8| match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    };
    let mut out = [0u8; 16];
    for (i, slot) in out.iter_mut().enumerate() {
        let hi = digit(*b.get(2 * i)?)?;
        let lo = digit(*b.get(2 * i + 1)?)?;
        *slot = (hi << 4) | lo;
    }
    Some(Nonce(out))
}
