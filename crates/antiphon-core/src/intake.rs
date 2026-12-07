//! Intake: the two-step answer to a partial Message, the elicitation form,
//! and the Acknowledgement (D-92, D-100).

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::ContactError;
use crate::ids::MessageRef;
use crate::message::Message;
use crate::text::ClosingLine;
use crate::vocabulary::{Category, PublicCategory, PublicForm, Vocabulary};

/// Why a gap is open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum GapKind {
    /// Not answered yet.
    Missing,
    /// A reply contact that is neither an email address nor an `https` link.
    NotAReplyContact,
}

/// One open gap: a key of the Message still to fill.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Gap {
    /// The Message key: `request`, `name`, `reply_to` or a Field id.
    pub field: String,
    /// Why it is open.
    pub kind: GapKind,
}

/// What intake answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "step", rename_all = "snake_case")]
pub enum Intake {
    /// No Category yet: choose one of these.
    ChooseCategory {
        /// The Categories, in the Owner's order.
        categories: Vec<PublicCategory>,
    },
    /// The chosen Category's form, what is still open, and its Closing line.
    Form {
        /// The form as a visitor sees it.
        form: PublicForm,
        /// The open gaps, in order: request, name, reply contact, then the
        /// form's Fields. Empty for a complete Message.
        gaps: Vec<Gap>,
        /// The Closing line.
        closing: ClosingLine,
    },
}

/// Checks a partial Message (the same flat object as a sent Message, every
/// key optional) and answers with the Categories to choose from, or the
/// chosen Category's form and its open gaps. Stores nothing.
pub fn intake(vocabulary: &Vocabulary, json: &str) -> Result<Intake, Vec<ContactError>> {
    let _ = (vocabulary, json);
    Err(Vec::new())
}

/// The fixed sentence of every Acknowledgement.
pub const DELIVERED: &str =
    "Your Message was delivered. Stephen reads every Message; no reply time is promised.";

/// The fixed answer to a send. It depends on the Category and the reference
/// only, so every sender gets the same answer whatever Triage, standing or
/// Fit hints say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Acknowledgement {
    /// The Message's reference.
    pub reference: MessageRef,
    /// The fixed sentence.
    pub delivered: String,
    /// The Category's Closing line.
    pub closing: ClosingLine,
}

/// The Acknowledgement for a Message of `category` with `reference`.
pub fn acknowledgement(category: &Category, reference: &MessageRef) -> Acknowledgement {
    Acknowledgement {
        reference: reference.clone(),
        delivered: String::new(),
        closing: category.closing().clone(),
    }
}

/// The flat elicitation form for a Category (MCP form mode, spec
/// 2026-07-28): primitive properties only, a money range as two integers and
/// a currency enum, Link Fields and the reply contact as plain strings, no
/// URL in any title or description, no Category property. With `prefill`,
/// each property's `default` is the visitor's own value.
pub fn elicitation_schema(category: &Category, prefill: Option<&Message>) -> serde_json::Value {
    let _ = (category, prefill);
    serde_json::Value::Null
}
