//! What the Owner sees of a Message (ANT-0006): a row of the inbox, and the
//! whole Message.
//!
//! A row has no field for the request, the Answers or the Reply contact, so
//! listing the inbox can't put those in front of the model that reads the
//! list (D-96). Two things a stranger influences do reach it: the name,
//! organisation and role they typed, under `stated`, and Triage's line about
//! their Message, `machine_summary`, defanged in both views. In the whole
//! Message everything they typed or answered sits under `sender_words`. Neither view holds a SubjectId or a chat session.

use schemars::JsonSchema;
use serde::Serialize;

use crate::correction::{InEffect, SetBy, StoredCorrection, in_effect};
use crate::form::{AnswerValue, Field};
use crate::hints::HintResult;
use crate::ids::{FieldId, OptionId};
use crate::limits::MAX_SUMMARY_CHARS;
use crate::message::{Confirmation, Message, Sender};
use crate::stored::StoredMessage;
use crate::stored_triage::StoredTriage;
use crate::text::{Label, ReplyContact, RequestText, ShortText, defang};
use crate::triage::{Decision, Reason, Triage};
use crate::vocabulary::{Category, Vocabulary};

/// Who the sender says they are. Typed by a stranger, never checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct StatedSender {
    /// The name they gave.
    pub name: ShortText,
    /// The organisation they gave.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub organisation: Option<ShortText>,
    /// The role they gave.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<ShortText>,
}

/// One row of the inbox.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct InboxEntry {
    /// Who the sender says they are.
    pub stated: StatedSender,
    /// Whether the sender signed in; a chat visitor didn't.
    pub verified: bool,
    /// Whether they confirmed the Message in their own client.
    pub confirmation: Confirmation,
    /// The Priority, Category and Tags now, and who set each.
    pub in_effect: InEffect,
    /// Why Triage gave the Priority. Empty when Triage didn't set it, or set
    /// it exactly as suggested.
    pub why: Vec<Reason>,
    /// Triage's one line, defanged. A model wrote it from a stranger's text
    /// and may repeat their words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine_summary: Option<String>,
}

/// One Answer with the words it was asked in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct LabelledAnswer {
    /// The Field's id.
    pub field: FieldId,
    /// The Field's label. Absent when the Vocabulary given doesn't have the
    /// form this was answered on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<Label>,
    /// What the sender answered.
    pub answer: AnswerValue,
    /// The labels of the options they picked.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub picked: Vec<Label>,
}

/// Everything the sender typed or answered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SenderWords {
    /// Who they say they are.
    pub stated: StatedSender,
    /// How they'd like a reply. Unverified.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<ReplyContact>,
    /// What they want, as written.
    pub request: RequestText,
    /// Their Answers, in the form's order.
    pub answers: Vec<LabelledAnswer>,
}

/// What Triage recorded for a Message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct TriageView {
    /// The Decision: Priority, cap, Tags and reasons, before any Correction.
    pub decision: Decision,
    /// What the met Fit hints added.
    pub fit_hints: HintResult,
    /// The one line, defanged. A model wrote it from a stranger's text and
    /// may repeat their words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine_summary: Option<String>,
}

/// One Message in full, for the Owner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct OwnerView {
    /// Everything the sender typed or answered.
    pub sender_words: SenderWords,
    /// Whether the sender signed in; a chat visitor didn't.
    pub verified: bool,
    /// Whether they confirmed the Message in their own client.
    pub confirmation: Confirmation,
    /// The Priority, Category and Tags now, and who set each.
    pub in_effect: InEffect,
    /// What Triage recorded, when it has run.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triage: Option<TriageView>,
}

/// A Message's row in the inbox. Pass the records read for this `stored`.
pub fn inbox_entry(
    stored: &StoredMessage,
    triage: Option<&StoredTriage>,
    correction: Option<&StoredCorrection>,
) -> InboxEntry {
    let now = in_effect(stored, triage, correction);
    let why = triage
        .filter(|_| now.priority.by == SetBy::Triage)
        .map(|t| t.decision().reasons().to_vec())
        .unwrap_or_default();
    InboxEntry {
        stated: stated(stored.message()),
        verified: verified(stored),
        confirmation: stored.confirmation(),
        in_effect: now,
        why,
        machine_summary: triage.and_then(machine_summary),
    }
}

/// A Message in full. `vocabulary` should be the version whose form the
/// Message was answered on; with any other the Answers keep their values and
/// have no labels, because another form's labels could say something the
/// sender was never asked.
pub fn owner_view(
    vocabulary: &Vocabulary,
    stored: &StoredMessage,
    triage: Option<&StoredTriage>,
    correction: Option<&StoredCorrection>,
) -> OwnerView {
    let m = stored.message();
    OwnerView {
        sender_words: SenderWords {
            stated: stated(m),
            reply_to: m.reply_to().cloned(),
            request: m.request().clone(),
            answers: labelled_answers(vocabulary, m),
        },
        verified: verified(stored),
        confirmation: stored.confirmation(),
        in_effect: in_effect(stored, triage, correction),
        triage: triage.map(|t| TriageView {
            decision: t.decision().clone(),
            fit_hints: t.hints().clone(),
            machine_summary: machine_summary(t),
        }),
    }
}

fn stated(m: &Message) -> StatedSender {
    StatedSender {
        name: m.name().stated().clone(),
        organisation: m.organisation().map(|s| s.stated().clone()),
        role: m.role().map(|s| s.stated().clone()),
    }
}

fn verified(stored: &StoredMessage) -> bool {
    matches!(stored.sender(), Sender::Verified(_))
}

/// Triage's line as either view shows it: links and addresses defanged (D-93),
/// one line, within the length a summary may have.
fn machine_summary(triage: &StoredTriage) -> Option<String> {
    match triage.triage() {
        Triage::Suggested { suggestion } => Some(defang(
            suggestion.summary().as_str(),
            MAX_SUMMARY_CHARS,
            false,
        )),
        Triage::Untriaged { .. } => None,
    }
}

fn labelled_answers(vocabulary: &Vocabulary, m: &Message) -> Vec<LabelledAnswer> {
    let answers = m.answers();
    let form = vocabulary
        .category(m.category().as_str())
        .map(Category::form)
        .filter(|f| f.revision() == *answers.form_revision());
    match form {
        Some(form) => form
            .fields()
            .iter()
            .filter_map(|f| answers.get(&f.id).map(|a| labelled(f, a)))
            .collect(),
        None => answers
            .values()
            .iter()
            .map(|(id, answer)| LabelledAnswer {
                field: id.clone(),
                label: None,
                answer: answer.clone(),
                picked: Vec::new(),
            })
            .collect(),
    }
}

fn labelled(field: &Field, answer: &AnswerValue) -> LabelledAnswer {
    let picked: &[OptionId] = match answer {
        AnswerValue::Choice { value } => std::slice::from_ref(value),
        AnswerValue::Choices { value } => value,
        _ => &[],
    };
    LabelledAnswer {
        field: field.id.clone(),
        label: Some(field.label.clone()),
        answer: answer.clone(),
        picked: field
            .kind
            .options()
            .iter()
            .filter(|o| picked.contains(&o.id))
            .map(|o| o.label.clone())
            .collect(),
    }
}
