//! Intake: the two-step answer to a partial Message, the elicitation form,
//! and the Acknowledgement (D-92, D-100).

use schemars::JsonSchema;
use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::error::{ContactError, Problems, Rule, key};
use crate::form::{AnswerValue, Currency, FieldKind, MONEY_PARTS, walk_answers};
use crate::ids::MessageRef;
use crate::json;
use crate::limits::{MAX_LINK_BYTES, MAX_MESSAGE_BYTES, MAX_REQUEST_CHARS, MAX_SHORT_CHARS};
use crate::message::{Message, answer_pairs, read_pairs, walk_base, walk_category};
use crate::text::ClosingLine;
use crate::vocabulary::{
    Category, PublicCategory, PublicForm, Vocabulary, public_categories, public_form,
};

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
    let root = json::read(json, MAX_MESSAGE_BYTES)?;
    let mut p = Problems::new();
    let Some(pairs) = read_pairs(&mut p, &root) else {
        return Err(p.into_vec());
    };
    let base = walk_base(&mut p, &pairs, true);
    let answers = answer_pairs(&pairs);
    let category = walk_category(&mut p, vocabulary, &pairs, None);
    let has_category = pairs.iter().any(|(k, _)| *k == "category");
    let result = match category {
        None => {
            if !has_category {
                for (k, _) in &answers {
                    p.push(ContactError::new(key("$", k), Rule::UnknownField));
                }
            }
            Intake::ChooseCategory {
                categories: public_categories(vocabulary),
            }
        }
        Some(c) => {
            let checked = walk_answers(&mut p, c.form(), &answers, "$");
            let mut gaps = Vec::new();
            let missing = |field: &str| Gap {
                field: field.to_owned(),
                kind: GapKind::Missing,
            };
            if base.request.is_none() && !pairs.iter().any(|(k, _)| *k == "request") {
                gaps.push(missing("request"));
            }
            if base.name.is_none() && !pairs.iter().any(|(k, _)| *k == "name") {
                gaps.push(missing("name"));
            }
            if base.bad_reply_to {
                gaps.push(Gap {
                    field: "reply_to".to_owned(),
                    kind: GapKind::NotAReplyContact,
                });
            }
            gaps.extend(checked.missing.iter().map(|id| missing(id.as_str())));
            Intake::Form {
                form: public_form(c),
                gaps,
                closing: c.closing().clone(),
            }
        }
    };
    if p.is_empty() {
        Ok(result)
    } else {
        Err(p.into_vec())
    }
}

/// The fixed sentence of every Acknowledgement. It names no one: whoever
/// deploys Antiphon is the Owner, and the code carries no Owner's name
/// (D-104).
pub const DELIVERED: &str =
    "Your Message was delivered. A person reads every Message; no reply time is promised.";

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
        delivered: DELIVERED.to_owned(),
        closing: category.closing().clone(),
    }
}

/// The flat elicitation form for a Category (MCP form mode, spec
/// 2026-07-28): primitive properties only, a money range as two integers and
/// a currency enum, Link Fields and the reply contact as plain strings, no
/// URL in any title or description, no Category property. With `prefill`,
/// each property's `default` is the visitor's own value.
pub fn elicitation_schema(category: &Category, prefill: Option<&Message>) -> Value {
    let prefill = prefill.filter(|m| m.category() == category.id());
    let mut props = Map::new();
    let mut required = vec![json!("request"), json!("name")];
    let mut put = |name: &str, mut schema: Value, default: Option<Value>| {
        if let (Some(d), Some(obj)) = (default, schema.as_object_mut()) {
            obj.insert("default".to_owned(), d);
        }
        props.insert(name.to_owned(), schema);
    };
    put(
        "request",
        json!({"type": "string", "title": "What would you like to say?", "maxLength": MAX_REQUEST_CHARS}),
        prefill.map(|m| json!(m.request().as_str())),
    );
    put(
        "name",
        json!({"type": "string", "title": "Your name", "maxLength": MAX_SHORT_CHARS}),
        prefill.map(|m| json!(m.name().stated().as_str())),
    );
    put(
        "organisation",
        json!({"type": "string", "title": "Your organisation", "maxLength": MAX_SHORT_CHARS}),
        prefill
            .and_then(|m| m.organisation())
            .map(|o| json!(o.stated().as_str())),
    );
    put(
        "role",
        json!({"type": "string", "title": "Your role", "maxLength": MAX_SHORT_CHARS}),
        prefill
            .and_then(|m| m.role())
            .map(|r| json!(r.stated().as_str())),
    );
    put(
        "reply_to",
        json!({"type": "string",
               "title": "Where should a reply go? An email address or an https link",
               "maxLength": MAX_LINK_BYTES}),
        prefill
            .and_then(|m| m.reply_to())
            .map(|r| json!(r.as_str())),
    );
    for f in category.form().fields() {
        let answer = prefill.and_then(|m| m.answers().get(&f.id));
        let mut base = Map::new();
        base.insert("title".to_owned(), json!(f.label.as_str()));
        if let Some(help) = &f.help {
            base.insert("description".to_owned(), json!(help.as_str()));
        }
        let with = |extra: Value| -> Value {
            let mut obj = base.clone();
            if let Value::Object(e) = extra {
                obj.extend(e);
            }
            Value::Object(obj)
        };
        let id = f.id.as_str();
        match &f.kind {
            FieldKind::ShortText { max } | FieldKind::LongText { max } => {
                let default = match answer {
                    Some(AnswerValue::ShortText { value }) => Some(json!(value.as_str())),
                    Some(AnswerValue::LongText { value }) => Some(json!(value.as_str())),
                    _ => None,
                };
                put(
                    id,
                    with(json!({"type": "string", "maxLength": max})),
                    default,
                );
            }
            FieldKind::WholeNumber { min, max } => {
                let default = match answer {
                    Some(AnswerValue::WholeNumber { value }) => Some(json!(value)),
                    _ => None,
                };
                put(
                    id,
                    with(json!({"type": "integer", "minimum": min, "maximum": max})),
                    default,
                );
            }
            FieldKind::MoneyRange { min, max } => {
                let parts = match answer {
                    Some(AnswerValue::MoneyRange { from, to, currency }) => [
                        Some(json!(from)),
                        Some(json!(to)),
                        Some(json!(currency.code())),
                    ],
                    _ => [None, None, None],
                };
                let label = f.label.as_str();
                let codes: Vec<&str> = Currency::ALL.iter().map(|c| c.code()).collect();
                for (part, default) in MONEY_PARTS.iter().zip(parts) {
                    let schema = if *part == "currency" {
                        json!({"type": "string", "title": format!("{label}: currency"), "enum": codes})
                    } else {
                        json!({"type": "integer", "title": format!("{label}: {part}"),
                               "minimum": min, "maximum": max})
                    };
                    put(&format!("{id}.{part}"), schema, default);
                }
            }
            FieldKind::Date => {
                let default = match answer {
                    Some(AnswerValue::Date { value, .. }) => Some(json!(value)),
                    _ => None,
                };
                put(
                    id,
                    with(json!({"type": "string", "format": "date"})),
                    default,
                );
            }
            FieldKind::Choice { options } => {
                let one_of: Vec<Value> = options
                    .iter()
                    .map(|o| json!({"const": o.id.as_str(), "title": o.label.as_str()}))
                    .collect();
                let default = match answer {
                    Some(AnswerValue::Choice { value }) => Some(json!(value.as_str())),
                    _ => None,
                };
                put(
                    id,
                    with(json!({"type": "string", "oneOf": one_of})),
                    default,
                );
            }
            FieldKind::Choices { options, max_picks } => {
                let any_of: Vec<Value> = options
                    .iter()
                    .map(|o| json!({"const": o.id.as_str(), "title": o.label.as_str()}))
                    .collect();
                let default = match answer {
                    Some(AnswerValue::Choices { value }) => {
                        Some(json!(value.iter().map(|v| v.as_str()).collect::<Vec<_>>()))
                    }
                    _ => None,
                };
                put(
                    id,
                    with(
                        json!({"type": "array", "items": {"anyOf": any_of}, "maxItems": max_picks}),
                    ),
                    default,
                );
            }
            FieldKind::Link => {
                let default = match answer {
                    Some(AnswerValue::Link { value }) => Some(json!(value.as_str())),
                    _ => None,
                };
                put(
                    id,
                    with(json!({"type": "string", "maxLength": MAX_LINK_BYTES})),
                    default,
                );
            }
            FieldKind::YesNo => {
                let default = match answer {
                    Some(AnswerValue::YesNo { value }) => Some(json!(value)),
                    _ => None,
                };
                put(id, with(json!({"type": "boolean"})), default);
            }
        }
        if f.required {
            if matches!(f.kind, FieldKind::MoneyRange { .. }) {
                required.extend(MONEY_PARTS.iter().map(|part| json!(format!("{id}.{part}"))));
            } else {
                required.push(json!(id));
            }
        }
    }
    json!({"type": "object", "properties": props, "required": required})
}
