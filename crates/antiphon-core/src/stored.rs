//! The Stored Message (ANT-0002): a Message with its sender and
//! confirmation, as the canonical bytes Antiphon keeps, and the strict,
//! Vocabulary-free reader that gives them back.
//!
//! The Vocabulary can change between a send and every later step (Triage,
//! the Digest, the Owner's inbox), so a Message is never re-checked against
//! it. Instead the reader takes exactly what [`store_message`] writes: the
//! same text types, caps and id forms the checks produce, a `Date`'s day
//! recomputed from its text, and bytes that re-serialise to themselves. Any
//! other spelling is refused. Errors carry a path and a rule, never a
//! sample: stored bytes are the sender's words.

use std::collections::BTreeMap;
use std::fmt;

use counterpoint::SubjectId;
use serde::Serialize;

use crate::calendar::parse_date;
use crate::error::{ContactError, Problems, Rule, field, index, key};
use crate::form::{AnswerValue, Answers, Currency, canonical};
use crate::ids::{CategoryId, ChatSession, FieldId, FormRevision, OptionId};
use crate::json::{self, J};
use crate::limits::{MAX_FIELDS, MAX_NUMBER, MAX_OPTIONS, MAX_STORED_MESSAGE_BYTES};
use crate::message::{Confirmation, Message, Sender, Stated};
use crate::text::{EmailAddress, Link, LongText, ReplyContact, RequestText, ShortText};

/// A Message as Antiphon keeps it: who sent it, whether they confirmed it,
/// and the Message. Obtained only from [`read_stored_message`]; written only
/// by [`store_message`].
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct StoredMessage {
    confirmation: Confirmation,
    message: Message,
    sender: Sender,
}

impl StoredMessage {
    /// Who sent it.
    pub fn sender(&self) -> &Sender {
        &self.sender
    }
    /// Whether they confirmed it.
    pub fn confirmation(&self) -> Confirmation {
        self.confirmation
    }
    /// The Message.
    pub fn message(&self) -> &Message {
        &self.message
    }
}

/// Shows the sender's kind only (`Sender::Verified(..)` or
/// `Sender::Chat(..)`, never its id), the confirmation and the Message's own
/// redacted `Debug`.
impl fmt::Debug for StoredMessage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StoredMessage")
            .field("sender", &self.sender)
            .field("confirmation", &self.confirmation)
            .field("message", &self.message)
            .finish()
    }
}

/// The canonical bytes of a Stored Message: compact JSON, keys in byte
/// order. The Message's hash and duplicate key still cover the Message alone.
pub fn store_message(sender: &Sender, confirmation: Confirmation, message: &Message) -> Vec<u8> {
    let stored = StoredMessage {
        confirmation,
        message: message.clone(),
        sender: sender.clone(),
    };
    // Every part is a checked value whose serialisation can't fail (strings,
    // whole numbers, enums); an empty result could only be refused on read.
    canonical(&stored).unwrap_or_default()
}

/// Reads the bytes [`store_message`] wrote, without the Vocabulary.
pub fn read_stored_message(bytes: &[u8]) -> Result<StoredMessage, Vec<ContactError>> {
    if bytes.len() > MAX_STORED_MESSAGE_BYTES {
        return Err(vec![ContactError::new("$", Rule::TooLarge)]);
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| vec![ContactError::new("$", Rule::MalformedJson)])?;
    let root = json::read(text, MAX_STORED_MESSAGE_BYTES).map_err(quiet)?;
    let mut p = Problems::new();
    let stored = walk_stored(&mut p, &root);
    match stored {
        Some(s) if p.is_empty() => {
            if canonical(&s).is_ok_and(|b| b == bytes) {
                Ok(s)
            } else {
                Err(vec![ContactError::new("$", Rule::NotCanonical)])
            }
        }
        _ => Err(quiet(p.into_vec())),
    }
}

/// The problems without their samples.
fn quiet(problems: Vec<ContactError>) -> Vec<ContactError> {
    problems
        .into_iter()
        .map(|e| ContactError::new(e.path, e.rule))
        .collect()
}

fn walk_stored(p: &mut Problems, root: &J) -> Option<StoredMessage> {
    let obj = json::object(p, root, "$", &["confirmation", "message", "sender"], &[])?;
    let confirmation = obj.get("confirmation").and_then(|v| {
        json::word(p, v, "$.confirmation", &["confirmed", "unconfirmed"]).map(|w| {
            if w == "confirmed" {
                Confirmation::Confirmed
            } else {
                Confirmation::Unconfirmed
            }
        })
    });
    let sender = obj.get("sender").and_then(|v| walk_sender(p, v));
    let message = obj.get("message").and_then(|v| walk_message(p, v));
    Some(StoredMessage {
        confirmation: confirmation?,
        message: message?,
        sender: sender?,
    })
}

fn walk_sender(p: &mut Problems, v: &J) -> Option<Sender> {
    let path = "$.sender";
    let sender = match v {
        J::Obj(pairs) => match pairs.as_slice() {
            [(k, J::Str(id))] if k == "verified" => {
                SubjectId::try_from(id.as_str()).ok().map(Sender::Verified)
            }
            [(k, J::Str(id))] if k == "chat" => ChatSession::parse(id).map(Sender::Chat),
            _ => None,
        },
        _ => None,
    };
    if sender.is_none() {
        p.push(ContactError::new(path, Rule::InvalidId));
    }
    sender
}

fn walk_message(p: &mut Problems, v: &J) -> Option<Message> {
    let path = "$.message";
    let obj = json::object(
        p,
        v,
        path,
        &["answers", "category", "name", "request"],
        &["organisation", "reply_to", "role"],
    )?;
    let category = obj.get("category").and_then(|v| {
        json::parsed(p, v, &field(path, "category"), |s| {
            CategoryId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let request = obj
        .get("request")
        .and_then(|v| json::parsed(p, v, &field(path, "request"), RequestText::check));
    let name = obj
        .get("name")
        .and_then(|v| stated(p, v, &field(path, "name")));
    let organisation = obj
        .get("organisation")
        .map(|v| stated(p, v, &field(path, "organisation")));
    let role = obj.get("role").map(|v| stated(p, v, &field(path, "role")));
    let reply_to = obj
        .get("reply_to")
        .map(|v| walk_reply(p, v, &field(path, "reply_to")));
    let answers = obj
        .get("answers")
        .and_then(|v| walk_answers(p, v, &field(path, "answers")));
    let mut message = Message {
        category: category?,
        request: request?,
        name: name?,
        organisation: lift(organisation)?,
        role: lift(role)?,
        reply_to: lift(reply_to)?,
        answers: answers?,
        canonical: Vec::new(),
    };
    message.canonical = canonical(&message).ok()?;
    Some(message)
}

/// `None` (absent) stays `Some(None)`; a present value that failed is `None`.
fn lift<T>(v: Option<Option<T>>) -> Option<Option<T>> {
    match v {
        None => Some(None),
        Some(Some(t)) => Some(Some(t)),
        Some(None) => None,
    }
}

fn stated(p: &mut Problems, v: &J, path: &str) -> Option<Stated<ShortText>> {
    let obj = json::object(p, v, path, &["stated"], &[])?;
    let s = obj
        .get("stated")
        .and_then(|v| json::parsed(p, v, &field(path, "stated"), ShortText::check))?;
    Some(Stated::new(s))
}

fn walk_reply(p: &mut Problems, v: &J, path: &str) -> Option<ReplyContact> {
    let contact = match v {
        J::Obj(pairs) => match pairs.as_slice() {
            [(k, J::Str(s))] if k == "email" => EmailAddress::check(s).map(ReplyContact::Email),
            [(k, J::Str(s))] if k == "link" => Link::check(s).ok().map(ReplyContact::Link),
            _ => None,
        },
        _ => None,
    };
    if contact.is_none() {
        p.push(ContactError::new(path, Rule::InvalidReplyContact));
    }
    contact
}

fn walk_answers(p: &mut Problems, v: &J, path: &str) -> Option<Answers> {
    let obj = json::object(p, v, path, &["form_revision", "values"], &[])?;
    let revision = obj.get("form_revision").and_then(|v| {
        json::parsed(p, v, &field(path, "form_revision"), |s| {
            FormRevision::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let values_path = field(path, "values");
    let pairs = match obj.get("values") {
        Some(J::Obj(pairs)) => pairs,
        Some(other) => {
            p.push(json::wrong_type(other, &values_path));
            return None;
        }
        None => return None,
    };
    if pairs.len() > MAX_FIELDS {
        p.push(ContactError::new(values_path, Rule::TooMany));
        return None;
    }
    let before = p.seen();
    let mut values = BTreeMap::new();
    for (k, v) in pairs {
        let at = key(&values_path, k);
        let Some(id) = FieldId::parse(k) else {
            p.push(ContactError::new(at, Rule::InvalidId));
            continue;
        };
        if let Some(value) = walk_value(p, v, &at) {
            values.insert(id, value);
        }
    }
    let revision = revision?;
    (p.seen() == before).then(|| Answers::from_parts(revision, values))
}

fn walk_value(p: &mut Problems, v: &J, path: &str) -> Option<AnswerValue> {
    let kind = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "kind").map(|(_, v)| v),
        _ => None,
    };
    let Some(kind) = kind else {
        p.push(json::wrong_type(v, path));
        return None;
    };
    let kind = json::word(
        p,
        kind,
        &field(path, "kind"),
        &[
            "short_text",
            "long_text",
            "whole_number",
            "money_range",
            "date",
            "choice",
            "choices",
            "link",
            "yes_no",
        ],
    )?;
    let value = field(path, "value");
    let one = |p: &mut Problems| {
        json::object(p, v, path, &["kind", "value"], &[]).and_then(|o| o.get("value"))
    };
    match kind {
        "short_text" => one(p)
            .and_then(|x| json::parsed(p, x, &value, ShortText::check))
            .map(|value| AnswerValue::ShortText { value }),
        "long_text" => one(p)
            .and_then(|x| json::parsed(p, x, &value, LongText::check))
            .map(|value| AnswerValue::LongText { value }),
        "whole_number" => one(p)
            .and_then(|x| json::int(p, x, &value, -MAX_NUMBER, MAX_NUMBER))
            .map(|value| AnswerValue::WholeNumber { value }),
        "date" => one(p).and_then(|x| {
            json::parsed(p, x, &value, |s| {
                parse_date(s)
                    .map(|day| AnswerValue::Date {
                        value: s.to_owned(),
                        day,
                    })
                    .ok_or(Rule::InvalidDate)
            })
        }),
        "choice" => one(p)
            .and_then(|x| json::parsed(p, x, &value, |s| OptionId::parse(s).ok_or(Rule::InvalidId)))
            .map(|value| AnswerValue::Choice { value }),
        "choices" => {
            let items = one(p).and_then(|x| json::array(p, x, &value, MAX_OPTIONS))?;
            let before = p.seen();
            let ids: Vec<OptionId> = items
                .iter()
                .enumerate()
                .filter_map(|(i, x)| {
                    json::parsed(p, x, &index(&value, i), |s| {
                        OptionId::parse(s).ok_or(Rule::InvalidId)
                    })
                })
                .collect();
            let sorted_once = ids.windows(2).all(|w| matches!(w, [a, b] if a < b));
            if !sorted_once {
                p.push(ContactError::new(value.clone(), Rule::DuplicateId));
            }
            (p.seen() == before).then_some(AnswerValue::Choices { value: ids })
        }
        "link" => one(p)
            .and_then(|x| json::parsed(p, x, &value, Link::check))
            .map(|value| AnswerValue::Link { value }),
        "yes_no" => one(p)
            .and_then(|x| json::boolean(p, x, &value))
            .map(|value| AnswerValue::YesNo { value }),
        _ => walk_money(p, v, path),
    }
}

fn walk_money(p: &mut Problems, v: &J, path: &str) -> Option<AnswerValue> {
    let obj = json::object(p, v, path, &["currency", "from", "kind", "to"], &[])?;
    let from = obj
        .get("from")
        .and_then(|x| json::int(p, x, &field(path, "from"), -MAX_NUMBER, MAX_NUMBER));
    let to = obj
        .get("to")
        .and_then(|x| json::int(p, x, &field(path, "to"), -MAX_NUMBER, MAX_NUMBER));
    let currency = obj.get("currency").and_then(|x| {
        json::parsed(p, x, &field(path, "currency"), |s| {
            Currency::parse(s).ok_or(Rule::WrongType)
        })
    });
    let (from, to, currency) = (from?, to?, currency?);
    if from > to {
        p.push(ContactError::new(field(path, "from"), Rule::MinAboveMax));
        return None;
    }
    Some(AnswerValue::MoneyRange { from, to, currency })
}
