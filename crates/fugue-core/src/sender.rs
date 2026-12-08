//! Who sent a Response, Reaction or Vote, and the one key every stored row
//! about them uses.

use std::borrow::Cow;
use std::fmt;

use counterpoint::SubjectId;
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::config::ReadersConfig;
use crate::error::{FugueError, Rule};
use crate::ids::{ChatSession, IpHash};

/// Publishing's sender: a verified Subject, or a chat session with its hashed
/// IP when the call came through the chat Subject. Only
/// [`Sender::from_call`] makes one, so the chat Subject itself is never a
/// `Verified` sender. Its `Debug` hides every id.
#[derive(Clone, PartialEq, Eq, Hash)]
pub enum Sender {
    /// A Subject that signed in.
    Verified(SubjectId),
    /// A chat or web visitor, through the chat Subject.
    Chat {
        /// The hashed chat session.
        session: ChatSession,
        /// The hashed IP.
        ip: IpHash,
    },
}

impl fmt::Debug for Sender {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Verified(_) => f.write_str("Sender::Verified(..)"),
            Self::Chat { .. } => f.write_str("Sender::Chat { .. }"),
        }
    }
}

impl Sender {
    /// The sender of a call: the chat Subject with a chat session and IP hash
    /// is `Chat`; any other Subject, with neither, is `Verified`. The chat
    /// Subject without both, or either with another Subject, is
    /// `sender_mismatch`.
    pub fn from_call(
        subject: &SubjectId,
        session: Option<ChatSession>,
        ip: Option<IpHash>,
        readers: &ReadersConfig,
    ) -> Result<Self, FugueError> {
        let is_chat = subject == readers.chat_subject();
        match (is_chat, session, ip) {
            (true, Some(session), Some(ip)) => Ok(Self::Chat { session, ip }),
            (false, None, None) => Ok(Self::Verified(subject.clone())),
            _ => Err(FugueError::new("$", Rule::SenderMismatch)),
        }
    }

    /// Which kind of sender.
    pub fn kind(&self) -> SenderKind {
        match self {
            Self::Verified(_) => SenderKind::Verified,
            Self::Chat { .. } => SenderKind::Chat,
        }
    }
}

/// The kind of a sender, and the side of a tally it counts on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SenderKind {
    /// A verified Subject.
    Verified,
    /// A chat or web visitor.
    Chat,
}

/// How a Response's sending was confirmed, as the shell knows it. Never read
/// from the Response's JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Confirmation {
    /// The person accepted their client's confirmation form (elicitation).
    PersonConfirmed,
    /// The person pressed send on the chat send card.
    ChatSendCard,
    /// No person confirmed it.
    Unconfirmed,
}

/// Whether `confirmation` fits `sender`: a chat sender's is the chat send
/// card; a verified sender's is a confirmed form or nothing.
pub(crate) fn confirmation_fits(sender: &Sender, confirmation: Confirmation) -> bool {
    match sender {
        Sender::Chat { .. } => confirmation == Confirmation::ChatSendCard,
        Sender::Verified(_) => confirmation != Confirmation::ChatSendCard,
    }
}

const VERIFIED_TAG: &str = "v1:verified:";
const CHAT_TAG: &str = "v1:chat:";
const IP_TAG: &str = "v1:ip:";

/// The one key for every stored row about a sender: `v1:verified:<subject>`
/// or `v1:chat:<session>`. The kind tag keeps a Subject and a chat session
/// with the same characters apart.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct SenderKey(String);

impl SenderKey {
    /// The key as stored.
    pub fn as_str(&self) -> &str {
        &self.0
    }
    /// Which side of a tally it counts on, from its tag.
    pub fn kind(&self) -> SenderKind {
        if self.0.starts_with(CHAT_TAG) {
            SenderKind::Chat
        } else {
            SenderKind::Verified
        }
    }
}

impl TryFrom<&str> for SenderKey {
    type Error = FugueError;
    /// Reads a stored key back; anything but the two tagged forms is
    /// `invalid_id`.
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        let id = s
            .strip_prefix(VERIFIED_TAG)
            .and_then(|id| SubjectId::try_from(id).ok().map(|_| ()))
            .or_else(|| {
                s.strip_prefix(CHAT_TAG)
                    .and_then(|id| ChatSession::try_from(id).ok().map(|_| ()))
            });
        match id {
            Some(()) => Ok(Self(s.to_owned())),
            None => Err(FugueError::new("$", Rule::InvalidId)),
        }
    }
}

impl fmt::Debug for SenderKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SenderKey({:?}, ..)", self.kind())
    }
}

impl JsonSchema for SenderKey {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("SenderKey")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^v1:(verified|chat):[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
        })
    }
}

/// The key of a hashed IP's rows (`v1:ip:<hash>`), for chat senders' IP
/// limits. Its tag differs from both sender keys'.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct IpKey(String);

impl IpKey {
    /// The key as stored.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for IpKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("IpKey(..)")
    }
}

/// The sender's key.
pub fn sender_key(sender: &Sender) -> SenderKey {
    match sender {
        Sender::Verified(subject) => SenderKey(format!("{VERIFIED_TAG}{}", subject.as_str())),
        Sender::Chat { session, .. } => SenderKey(format!("{CHAT_TAG}{}", session.as_str())),
    }
}

/// A hashed IP's key.
pub fn ip_key(ip: &IpHash) -> IpKey {
    IpKey(format!("{IP_TAG}{}", ip.as_str()))
}
