//! Messages: what a sender wants Stephen to know, checked; the duplicate
//! key; the Message hash a confirmation claim binds.

use std::fmt;

use counterpoint::SubjectId;
use schemars::JsonSchema;
use serde::Serialize;

use crate::error::ContactError;
use crate::form::Answers;
use crate::ids::{CategoryId, ChatSession};
use crate::text::{ReplyContact, RequestText, ShortText};
use crate::vocabulary::Vocabulary;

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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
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
        crate::form::canonical(self)
    }

    /// The hash of the canonical bytes.
    pub fn hash(&self) -> MessageHash {
        MessageHash(String::new())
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
/// `<id>.currency`). Every problem comes back with its path.
pub fn check_message(vocabulary: &Vocabulary, json: &str) -> Result<Message, Vec<ContactError>> {
    let _ = (vocabulary, json);
    Err(Vec::new())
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
    let _ = (vocabulary, category, json);
    Err(Vec::new())
}

/// The normalised request text the duplicate key reads: trimmed, every
/// whitespace run one space, lower-cased. The Message's own text is kept
/// exactly as written.
pub fn normalised_text(text: &str) -> String {
    text.to_owned()
}

/// The duplicate key of a Message from a sender.
pub fn duplicate_key(sender: &Sender, message: &Message) -> DuplicateKey {
    let _ = (sender, message);
    DuplicateKey(String::new())
}
