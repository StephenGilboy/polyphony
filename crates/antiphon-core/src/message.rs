//! Messages: what a sender wants the Owner to know, checked; the duplicate
//! key; the Message hash a confirmation claim binds.

use std::fmt;

use counterpoint::SubjectId;
use schemars::JsonSchema;
use serde::Serialize;

use crate::digest::{hex, sha256};
use crate::error::{ContactError, Problems, Rule, key};
use crate::form::{Answers, walk_answers};
use crate::ids::{CategoryId, ChatSession, MESSAGE_KEYS};
use crate::json::{self, J};
use crate::limits::MAX_MESSAGE_BYTES;
use crate::text::{ReplyContact, RequestText, ShortText};
use crate::vocabulary::{Category, Vocabulary};

/// A value the sender typed about themselves (name, organisation, role).
/// Always shown labelled as stated, never as fact: there is no accessor that
/// returns it as anything but stated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Stated<T> {
    stated: T,
}

impl<T> Stated<T> {
    pub(crate) fn new(value: T) -> Self {
        Self { stated: value }
    }

    /// The value as the sender stated it.
    pub fn stated(&self) -> &T {
        &self.stated
    }
}

/// Whether the sender accepted the Message in their own client's
/// elicitation form before it was stored. Shown to the Owner; never an input
/// to the Priority.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Confirmation {
    /// Accepted (and maybe edited) through elicitation.
    Confirmed,
    /// Sent directly.
    Unconfirmed,
}

/// Who sent a Message: a verified Visitor's Subject, or a chat session
/// (Overture's hashed chat session id, in place of the shared chat Subject).
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Sender {
    /// A verified Visitor.
    Verified(SubjectId),
    /// A chat visitor, keyed by their chat session.
    Chat(ChatSession),
}

impl fmt::Debug for Sender {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Verified(_) => f.write_str("Sender::Verified(..)"),
            Self::Chat(_) => f.write_str("Sender::Chat(..)"),
        }
    }
}

/// A checked Message. Obtained only from [`check_message`] or
/// [`check_elicited_reply`].
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Message {
    /// The Category the visitor chose.
    pub(crate) category: CategoryId,
    /// What the sender wants, kept exactly as written.
    pub(crate) request: RequestText,
    /// Who they say they are.
    pub(crate) name: Stated<ShortText>,
    /// Their stated organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) organisation: Option<Stated<ShortText>>,
    /// Their stated role.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) role: Option<Stated<ShortText>>,
    /// How they'd like a reply. Unverified.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reply_to: Option<ReplyContact>,
    /// The Answers to the Category's Intake form.
    pub(crate) answers: Answers,
    /// The canonical bytes, computed once when the Message is checked. Not
    /// part of the Message as written; a function of the fields above, so it
    /// never makes two otherwise equal Messages unequal.
    #[serde(skip)]
    pub(crate) canonical: Vec<u8>,
}

/// Shows the Category and how many Answers, never the sender's words
/// (request, stated values, reply contact or answers).
impl fmt::Debug for Message {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Message")
            .field("category", &self.category)
            .field("answers", &self.answers.values().len())
            .finish_non_exhaustive()
    }
}

impl Message {
    /// The Category the visitor chose.
    pub fn category(&self) -> &CategoryId {
        &self.category
    }
    /// The request text.
    pub fn request(&self) -> &RequestText {
        &self.request
    }
    /// The stated name.
    pub fn name(&self) -> &Stated<ShortText> {
        &self.name
    }
    /// The stated organisation.
    pub fn organisation(&self) -> Option<&Stated<ShortText>> {
        self.organisation.as_ref()
    }
    /// The stated role.
    pub fn role(&self) -> Option<&Stated<ShortText>> {
        self.role.as_ref()
    }
    /// The reply contact.
    pub fn reply_to(&self) -> Option<&ReplyContact> {
        self.reply_to.as_ref()
    }
    /// The Answers.
    pub fn answers(&self) -> &Answers {
        &self.answers
    }

    /// The canonical bytes: compact JSON, keys in byte order. What is
    /// stored, and what [`MessageHash`] covers.
    pub fn canonical_bytes(&self) -> Vec<u8> {
        self.canonical.clone()
    }

    /// The hash of the canonical bytes.
    pub fn hash(&self) -> MessageHash {
        MessageHash(hex(&sha256(&self.canonical)))
    }
}

/// The SHA-256 of a Message's canonical bytes, in lower-case hex.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct MessageHash(pub(crate) String);

impl MessageHash {
    /// The hash as hex.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The key duplicates are collapsed by: the SHA-256, in hex, of the sender
/// and the normalised request text (trimmed, whitespace runs collapsed to
/// one space, lower-cased).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct DuplicateKey(String);

impl DuplicateKey {
    /// The key as hex.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Checks a complete Message as sent: one flat JSON object with `category`,
/// `request`, `name`, optional `organisation`, `role` and `reply_to`, and the
/// answers keyed by Field id (a money range as `<id>.from`, `<id>.to` and
/// `<id>.currency`). Text fields are trimmed and otherwise kept exactly as
/// written. Every problem comes back with its path.
pub fn check_message(vocabulary: &Vocabulary, json: &str) -> Result<Message, Vec<ContactError>> {
    let root = json::read(json, MAX_MESSAGE_BYTES)?;
    let mut p = Problems::new();
    let message =
        read_pairs(&mut p, &root).and_then(|pairs| walk_message(&mut p, vocabulary, &pairs, None));
    match message {
        Some(m) if p.is_empty() => Ok(m),
        _ => Err(p.into_vec()),
    }
}

/// Checks the content a person accepted (and may have edited) in an
/// elicitation form for `category`: the same flat object without
/// `category`, which the claim fixes. It then goes through exactly the same
/// checks as [`check_message`].
pub fn check_elicited_reply(
    vocabulary: &Vocabulary,
    category: &CategoryId,
    json: &str,
) -> Result<Message, Vec<ContactError>> {
    let root = json::read(json, MAX_MESSAGE_BYTES)?;
    let mut p = Problems::new();
    let message = read_pairs(&mut p, &root)
        .and_then(|pairs| walk_message(&mut p, vocabulary, &pairs, Some(category)));
    match message {
        Some(m) if p.is_empty() => Ok(m),
        _ => Err(p.into_vec()),
    }
}

/// The root object's pairs.
pub(crate) fn read_pairs<'a>(p: &mut Problems, root: &'a J) -> Option<Vec<(&'a str, &'a J)>> {
    match root {
        J::Obj(pairs) => Some(pairs.iter().map(|(k, v)| (k.as_str(), v)).collect()),
        _ => {
            p.push(json::wrong_type(root, "$"));
            None
        }
    }
}

/// The Message's own fields, read; gaps instead of problems when `partial`.
pub(crate) struct Base {
    pub(crate) request: Option<RequestText>,
    pub(crate) name: Option<ShortText>,
    pub(crate) organisation: Option<ShortText>,
    pub(crate) role: Option<ShortText>,
    pub(crate) reply_to: Option<ReplyContact>,
    /// A reply contact was given that is neither an email address nor an
    /// `https` link (reported as a problem unless `partial`).
    pub(crate) bad_reply_to: bool,
}

fn get<'a>(pairs: &[(&str, &'a J)], name: &str) -> Option<&'a J> {
    pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| *v)
}

pub(crate) fn walk_base(p: &mut Problems, pairs: &[(&str, &J)], partial: bool) -> Base {
    let text = |p: &mut Problems, name: &str, required: bool| -> Option<ShortText> {
        match get(pairs, name) {
            Some(v) => json::parsed(p, v, &key("$", name), |s| ShortText::check(s.trim())),
            None => {
                if required && !partial {
                    p.push(ContactError::new(key("$", name), Rule::MissingField));
                }
                None
            }
        }
    };
    let request = match get(pairs, "request") {
        Some(v) => json::parsed(p, v, "$.request", |s| RequestText::check(s.trim())),
        None => {
            if !partial {
                p.push(ContactError::new("$.request", Rule::MissingField));
            }
            None
        }
    };
    let name = text(p, "name", true);
    let organisation = text(p, "organisation", false);
    let role = text(p, "role", false);
    let mut bad_reply_to = false;
    // A reply contact is never echoed in an error.
    let reply_to = match get(pairs, "reply_to") {
        Some(J::Str(s)) => {
            let contact = ReplyContact::check(s.trim());
            if contact.is_none() {
                bad_reply_to = true;
                if !partial {
                    p.push(ContactError::new("$.reply_to", Rule::InvalidReplyContact));
                }
            }
            contact
        }
        Some(_) => {
            p.push(ContactError::new("$.reply_to", Rule::WrongType));
            None
        }
        None => None,
    };
    Base {
        request,
        name,
        organisation,
        role,
        reply_to,
        bad_reply_to,
    }
}

/// The chosen Category, read from `category` or fixed by a claim.
pub(crate) fn walk_category<'v>(
    p: &mut Problems,
    vocabulary: &'v Vocabulary,
    pairs: &[(&str, &J)],
    fixed: Option<&CategoryId>,
) -> Option<&'v Category> {
    match fixed {
        Some(id) => {
            if get(pairs, "category").is_some() {
                p.push(ContactError::new("$.category", Rule::UnknownField));
            }
            let c = vocabulary.category(id.as_str());
            if c.is_none() {
                p.push(ContactError::with_sample(
                    "$.category",
                    Rule::UnknownCategory,
                    id.as_str(),
                ));
            }
            c
        }
        None => {
            let v = get(pairs, "category")?;
            let id = json::parsed(p, v, "$.category", |s| {
                CategoryId::parse(s).ok_or(Rule::InvalidId)
            })?;
            let c = vocabulary.category(id.as_str());
            if c.is_none() {
                p.push(ContactError::with_sample(
                    "$.category",
                    Rule::UnknownCategory,
                    id.as_str(),
                ));
            }
            c
        }
    }
}

/// The answer keys: every key that is not one of the Message's own.
pub(crate) fn answer_pairs<'a>(pairs: &[(&'a str, &'a J)]) -> Vec<(&'a str, &'a J)> {
    pairs
        .iter()
        .filter(|(k, _)| !MESSAGE_KEYS.contains(k))
        .copied()
        .collect()
}

fn walk_message(
    p: &mut Problems,
    vocabulary: &Vocabulary,
    pairs: &[(&str, &J)],
    fixed: Option<&CategoryId>,
) -> Option<Message> {
    let before = p.seen();
    if fixed.is_none() && get(pairs, "category").is_none() {
        p.push(ContactError::new("$.category", Rule::MissingField));
    }
    let category = walk_category(p, vocabulary, pairs, fixed);
    let base = walk_base(p, pairs, false);
    let answers = category.map(|c| {
        let checked = walk_answers(p, c.form(), &answer_pairs(pairs), "$");
        for id in &checked.missing {
            p.push(ContactError::new(key("$", id.as_str()), Rule::MissingField));
        }
        Answers::new(c.form(), checked.values)
    });
    if p.seen() != before {
        return None;
    }
    let mut message = Message {
        category: category?.id().clone(),
        request: base.request?,
        name: Stated::new(base.name?),
        organisation: base.organisation.map(Stated::new),
        role: base.role.map(Stated::new),
        reply_to: base.reply_to,
        answers: answers?,
        canonical: Vec::new(),
    };
    // `canonical` is skipped when serialising, so the empty placeholder is
    // not part of the bytes it is set to.
    let Ok(bytes) = crate::form::canonical(&message) else {
        p.push(ContactError::new("$", Rule::Unwritable));
        return None;
    };
    message.canonical = bytes;
    Some(message)
}

/// The normalised request text the duplicate key reads: trimmed, every
/// whitespace run one space, lower-cased. The Message's own text is kept
/// exactly as written.
pub fn normalised_text(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// The duplicate key of a Message from a sender.
pub fn duplicate_key(sender: &Sender, message: &Message) -> DuplicateKey {
    let (kind, id) = match sender {
        Sender::Verified(s) => ("verified", s.as_str()),
        Sender::Chat(c) => ("chat", c.as_str()),
    };
    let input = format!(
        "antiphon.duplicate.v1\n{kind}\n{id}\n{}",
        normalised_text(message.request.as_str())
    );
    DuplicateKey(hex(&sha256(input.as_bytes())))
}
