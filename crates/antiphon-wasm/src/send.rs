//! The Vocabulary, intake and the send (ANT-0003's Tools).

use antiphon_core::{
    Acknowledgement, CategoryId, Confirmation, FormRevision, Intake, Message, MessageRef,
    PublicCategory, Rule, Sender, Vocabulary, check_message, duplicate_key, store_message,
};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::envelope::BindingError;
use crate::wire;

/// What a send answers: the Stored Message to keep, exactly as written, and
/// the keys the Worker stores beside it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Accepted {
    /// The Stored Message's canonical bytes (UTF-8 JSON text). Stored as
    /// given and handed back as given; never parsed or built in TypeScript.
    pub stored: String,
    /// The Message's hash (SHA-256 of its canonical bytes, lower-case hex).
    pub hash: String,
    /// The Duplicate key (the sender and the normalised request, hashed).
    pub duplicate_key: String,
    /// The Category the visitor chose.
    pub category: CategoryId,
    /// The revision of the form the Answers were checked against.
    pub form_revision: FormRevision,
}

pub(crate) fn vocabulary(text: &str) -> Result<Vocabulary, BindingError> {
    antiphon_core::check_vocabulary(text).map_err(|p| BindingError::refused("vocabulary", p))
}

pub(crate) fn check_vocabulary(text: &str) -> Result<Vocabulary, BindingError> {
    fit("check_vocabulary", &[("vocabulary", text)])?;
    vocabulary(text)
}

pub(crate) fn public_categories(text: &str) -> Result<Vec<PublicCategory>, BindingError> {
    fit("public_categories", &[("vocabulary", text)])?;
    Ok(antiphon_core::public_categories(&vocabulary(text)?))
}

pub(crate) fn intake(v: &str, partial: &str) -> Result<Intake, BindingError> {
    fit("intake", &[("vocabulary", v), ("partial", partial)])?;
    antiphon_core::intake(&vocabulary(v)?, partial).map_err(|p| BindingError::refused("partial", p))
}

pub(crate) fn accept_message(
    v: &str,
    message: &str,
    sender: &str,
) -> Result<Accepted, BindingError> {
    fit(
        "accept_message",
        &[("vocabulary", v), ("message", message), ("sender", sender)],
    )?;
    // The sender first: a bad sender never gets the Message's problems.
    let sender = wire::sender(sender)?;
    let vocabulary = vocabulary(v)?;
    let m = check_message(&vocabulary, message).map_err(|p| BindingError::refused("message", p))?;
    Ok(accepted(&sender, Confirmation::Unconfirmed, &m))
}

/// The Stored Message for `m` and the keys stored beside it.
pub(crate) fn accepted(sender: &Sender, confirmation: Confirmation, m: &Message) -> Accepted {
    let stored = store_message(sender, confirmation, m);
    Accepted {
        // The core writes JSON text, so the bytes are UTF-8.
        stored: String::from_utf8(stored).unwrap_or_default(),
        hash: m.hash().as_str().to_owned(),
        duplicate_key: duplicate_key(sender, m).as_str().to_owned(),
        category: m.category().clone(),
        form_revision: m.answers().form_revision().clone(),
    }
}

pub(crate) fn acknowledgement(
    v: &str,
    category: &str,
    reference: &str,
) -> Result<Acknowledgement, BindingError> {
    fit(
        "acknowledgement",
        &[
            ("vocabulary", v),
            ("category", category),
            ("reference", reference),
        ],
    )?;
    let reference = MessageRef::try_from(reference).map_err(|_| BindingError::InvalidReference)?;
    let vocabulary = vocabulary(v)?;
    let category = vocabulary
        .category(category)
        .ok_or_else(|| BindingError::rule("category", Rule::UnknownCategory))?;
    Ok(antiphon_core::acknowledgement(category, &reference))
}
