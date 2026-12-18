//! After the send: the confirmation claim and its reply (D-92), the
//! sender's own view of a Stored Message (D-96), and retention (D-99).
//! Stored values come back only through the core's strict readers.

use antiphon_core::limits::MAX_CLAIM_LIFETIME;
use antiphon_core::{
    ConfirmClaim, Confirmation, Day, Expected, Message, Minute, Minutes, Nonce, Priority,
    Retention, StoredMessage, check_claim, check_elicited_reply, check_message, elicitation_schema,
    read_stored_message, read_stored_triage,
};
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::Value;

use crate::caps::fit;
use crate::envelope::{BindingError, stored_invalid, whole};
use crate::send::{Accepted, accepted, vocabulary};
use crate::wire;

/// The largest day or minute the binding takes: far past any real clock,
/// and within what a JavaScript number holds exactly.
const MAX_TIME: u64 = 1 << 40;

/// What `confirm_request` answers: the claim bytes to sign and the form to
/// show.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct ConfirmRequest {
    /// The claim's canonical bytes (UTF-8 JSON text). The Worker signs
    /// them (HMAC) into the `requestState`, verifies the signature on the
    /// retry and hands back only verified bytes.
    pub claim: String,
    /// The elicitation form (MCP form mode), prefilled with the Message.
    pub schema: Value,
}

/// What `my_message` answers: the sender's own Message and whether they
/// confirmed it. Never a SubjectId or chat session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MyMessage {
    /// Whether they confirmed it.
    pub confirmation: Confirmation,
    /// The Message as sent.
    pub message: Message,
}

fn minute(n: f64, argument: &str) -> Result<Minute, BindingError> {
    whole(n, MAX_TIME, argument).map(Minute)
}

fn day(n: f64, argument: &str) -> Result<Day, BindingError> {
    whole(n, MAX_TIME.min(u64::from(u32::MAX)), argument)
        .and_then(|d| {
            u32::try_from(d).map_err(|_| BindingError::InvalidNumber {
                argument: argument.to_owned(),
            })
        })
        .map(Day)
}

fn lifetime(n: f64, argument: &str) -> Result<Minutes, BindingError> {
    whole(n, MAX_CLAIM_LIFETIME.0, argument).map(Minutes)
}

/// 32 lower-case hex characters, or `InvalidNonce`.
fn nonce(text: &str) -> Result<Nonce, BindingError> {
    let b = text.as_bytes();
    if b.len() != 32 {
        return Err(BindingError::InvalidNonce);
    }
    let digit = |c: u8| match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    };
    let mut out = [0u8; 16];
    let (pairs, _) = b.as_chunks::<2>();
    for (slot, pair) in out.iter_mut().zip(pairs) {
        let (Some(hi), Some(lo)) = (digit(pair[0]), digit(pair[1])) else {
            return Err(BindingError::InvalidNonce);
        };
        *slot = (hi << 4) | lo;
    }
    Ok(Nonce(out))
}

fn stored(text: &str) -> Result<StoredMessage, BindingError> {
    read_stored_message(text.as_bytes()).map_err(|_| stored_invalid("stored"))
}

pub(crate) fn confirm_request(
    v: &str,
    message: &str,
    sender: &str,
    nonce_hex: &str,
    now: f64,
    life: f64,
) -> Result<ConfirmRequest, BindingError> {
    fit(
        "confirm_request",
        &[
            ("vocabulary", v),
            ("message", message),
            ("sender", sender),
            ("nonce", nonce_hex),
        ],
    )?;
    let sender = wire::sender(sender)?;
    let nonce = nonce(nonce_hex)?;
    let issued = minute(now, "now")?;
    let life = lifetime(life, "lifetime")?;
    let vocabulary = vocabulary(v)?;
    let m = check_message(&vocabulary, message).map_err(|p| BindingError::refused("message", p))?;
    let claim = ConfirmClaim {
        sender,
        category: m.category().clone(),
        form_revision: m.answers().form_revision().clone(),
        message_hash: m.hash(),
        nonce,
        issued,
        expires: Minute(issued.0 + life.0),
    };
    // A Message is checked, so its Category is in the Vocabulary.
    let schema = vocabulary
        .category(m.category().as_str())
        .map(|c| elicitation_schema(c, Some(&m)))
        .unwrap_or(Value::Null);
    Ok(ConfirmRequest {
        // The core writes JSON text, so the bytes are UTF-8.
        claim: String::from_utf8(claim.to_bytes()).unwrap_or_default(),
        schema,
    })
}

pub(crate) fn accept_confirmed(
    v: &str,
    verified_claim: &str,
    message: &str,
    reply: &str,
    sender: &str,
    now: f64,
    nonce_used: bool,
) -> Result<Accepted, BindingError> {
    fit(
        "accept_confirmed",
        &[
            ("vocabulary", v),
            ("verified_claim", verified_claim),
            ("message", message),
            ("reply", reply),
            ("sender", sender),
        ],
    )?;
    let sender = wire::sender(sender)?;
    let now = minute(now, "now")?;
    let vocabulary = vocabulary(v)?;
    // The retried call's own Message: what the claim must have been made for.
    let original =
        check_message(&vocabulary, message).map_err(|p| BindingError::refused("message", p))?;
    let current_revision = vocabulary
        .category(original.category().as_str())
        .map(|c| c.form().revision())
        .unwrap_or_else(|| original.answers().form_revision().clone());
    let expected = Expected {
        sender: sender.clone(),
        category: original.category().clone(),
        form_revision: current_revision,
        message_hash: original.hash(),
    };
    // A verified claim is one this Worker issued with its configured
    // lifetime, so the core's own maximum is the bound here.
    let claim = check_claim(
        verified_claim.as_bytes(),
        &expected,
        now,
        MAX_CLAIM_LIFETIME,
        nonce_used,
    )
    .map_err(|why| BindingError::ClaimRefused { why })?;
    let edited = check_elicited_reply(&vocabulary, &claim.category, reply)
        .map_err(|p| BindingError::refused("reply", p))?;
    Ok(accepted(&sender, Confirmation::Confirmed, &edited))
}

pub(crate) fn my_message(text: &str, caller: &str) -> Result<MyMessage, BindingError> {
    fit("my_message", &[("stored", text), ("caller", caller)])?;
    let caller = wire::sender(caller)?;
    let s = stored(text)?;
    if s.sender() != &caller {
        return Err(BindingError::NotYours);
    }
    Ok(MyMessage {
        confirmation: s.confirmation(),
        message: s.message().clone(),
    })
}

pub(crate) fn retention(
    text: &str,
    triage: &str,
    arrived: f64,
    handled: Option<f64>,
    today: f64,
) -> Result<Retention, BindingError> {
    fit("retention", &[("stored", text), ("triage", triage)])?;
    let arrived = day(arrived, "arrived")?;
    let handled = handled.map(|h| day(h, "handled")).transpose()?;
    let today = day(today, "today")?;
    let s = stored(text)?;
    let record = read_stored_triage(triage.as_bytes(), &s).map_err(|_| stored_invalid("triage"))?;
    // Spam from the record's Decision; an Untriaged Message is not Spam.
    let spam = record.decision().priority() == Priority::Spam;
    Ok(antiphon_core::retention(spam, arrived, handled, today))
}
