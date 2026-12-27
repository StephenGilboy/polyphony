//! Ids: Motif ids, Tool names, and the opaque Subject, Grant, request and
//! key ids.
//!
//! Every id is checked byte by byte against an ASCII charset, so anything
//! non-ASCII (look-alikes, zero-width characters, the Kelvin sign) is
//! refused before any comparison, and nothing is ever normalised.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::fmt;
use std::hash::{Hash, Hasher};
use std::str::FromStr;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::CounterpointError;

/// The most characters in a Motif id, a Verb or the tool part of a Tool name.
pub(crate) const MAX_NAME_CHARS: usize = 32;

/// `^[a-z][a-z0-9_]{0,31}$`: Motif ids, Verbs and the tool part of a Tool name.
pub(crate) fn is_name(s: &str) -> bool {
    let b = s.as_bytes();
    match b.split_first() {
        Some((first, rest)) => {
            b.len() <= MAX_NAME_CHARS
                && first.is_ascii_lowercase()
                && rest
                    .iter()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
        }
        None => false,
    }
}

/// `[A-Za-z0-9_-]`: the base64url alphabet, also used by Grant and request ids.
fn is_base64url(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_' || c == b'-'
}

fn is_opaque(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(is_base64url)
}

/// A SubjectId is an HMAC-SHA256 (32 bytes) in unpadded base64url: 43
/// characters, the last carrying 4 data bits and 2 spare bits that must be
/// zero, so its index in the alphabet is a multiple of 4.
fn is_subject(s: &str) -> bool {
    let b = s.as_bytes();
    match b.split_last() {
        Some((last, rest)) => {
            b.len() == 43
                && rest.iter().all(|c| is_base64url(*c))
                && b"AEIMQUYcgkosw048".contains(last)
        }
        None => false,
    }
}

fn is_key_id(s: &str) -> bool {
    (1..=32).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

/// Implements the string traits, serde and a hand-written JSON Schema for a
/// newtype over `String` whose validator is `$valid` and whose refusal is
/// `$error(kind, input)`.
macro_rules! string_id {
    (
        $(#[$meta:meta])*
        $name:ident, $kind:literal, $valid:path, $error:path, $pattern:literal, $max:literal
    ) => {
        $(#[$meta])*
        #[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
        #[serde(try_from = "String", into = "String")]
        pub struct $name(String);

        impl $name {
            /// The id as a string.
            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl TryFrom<String> for $name {
            type Error = CounterpointError;
            fn try_from(s: String) -> Result<Self, Self::Error> {
                if $valid(&s) { Ok(Self(s)) } else { Err($error($kind, &s)) }
            }
        }

        impl TryFrom<&str> for $name {
            type Error = CounterpointError;
            fn try_from(s: &str) -> Result<Self, Self::Error> {
                if $valid(s) { Ok(Self(s.to_owned())) } else { Err($error($kind, s)) }
            }
        }

        impl FromStr for $name {
            type Err = CounterpointError;
            fn from_str(s: &str) -> Result<Self, Self::Err> {
                Self::try_from(s)
            }
        }

        impl From<$name> for String {
            fn from(id: $name) -> String {
                id.0
            }
        }

        impl AsRef<str> for $name {
            fn as_ref(&self) -> &str {
                &self.0
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }

        impl fmt::Debug for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{}({:?})", stringify!($name), self.0)
            }
        }

        impl JsonSchema for $name {
            fn schema_name() -> Cow<'static, str> {
                Cow::Borrowed(stringify!($name))
            }
            fn json_schema(_: &mut SchemaGenerator) -> Schema {
                json_schema!({
                    "type": "string",
                    "pattern": $pattern,
                    "minLength": 1,
                    "maxLength": $max,
                })
            }
        }
    };
}

string_id!(
    /// A Motif's id: 1 to 32 characters, lower-case ASCII letters, digits and
    /// `_`, starting with a letter (`^[a-z][a-z0-9_]{0,31}$`).
    MotifId,
    "MotifId",
    is_name,
    CounterpointError::invalid_name,
    "^[a-z][a-z0-9_]{0,31}$",
    32
);

string_id!(
    /// Who a token acts for (a Subject): an HMAC-SHA256 in unpadded base64url,
    /// 43 characters, with the spare bits of the last character zero, so one
    /// Subject has exactly one spelling. Refusals echo none of the input.
    SubjectId,
    "SubjectId",
    is_subject,
    CounterpointError::invalid_opaque_id,
    "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
    43
);

impl SubjectId {
    /// The SubjectId of an HMAC-SHA256 digest: its unpadded base64url form,
    /// which is always canonical (the spare bits of the last character are
    /// zero).
    pub(crate) fn from_digest(digest: [u8; 32]) -> Self {
        use base64::Engine;
        Self(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest))
    }
}

/// The chat Subject's one spelling (D-198). No SubjectId can equal it: a
/// SubjectId is 43 characters.
const CHAT: &str = "chat";

/// Who a call or claims are for (D-198): a verified Subject, whose
/// [`SubjectId`] Fermata derived from a person's normalised email, or the
/// chat Subject, which acts for the public chat and is no person.
///
/// On the wire it is one string: a SubjectId, or exactly `chat`; any other
/// spelling is refused (`InvalidOpaqueId` of kind `Subject`, length only).
/// Code that needs a person asks [`Subject::verified`] and gets nothing for
/// the chat Subject, so a chat call can't be mistaken for anyone's.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Subject {
    /// A verified Subject.
    Verified(SubjectId),
    /// The chat Subject: never the Owner, Public Scopes at most, but for a
    /// page call's one Scope (D-463).
    Chat,
}

impl Subject {
    /// The chat Subject.
    pub fn chat() -> Self {
        Self::Chat
    }

    /// The verified SubjectId, or `None` for the chat Subject.
    pub fn verified(&self) -> Option<&SubjectId> {
        match self {
            Self::Verified(id) => Some(id),
            Self::Chat => None,
        }
    }

    /// Whether this is the chat Subject.
    pub fn is_chat(&self) -> bool {
        matches!(self, Self::Chat)
    }

    /// The Subject as a string: the SubjectId, or `chat`.
    pub fn as_str(&self) -> &str {
        match self {
            Self::Verified(id) => id.as_str(),
            Self::Chat => CHAT,
        }
    }
}

impl From<SubjectId> for Subject {
    fn from(id: SubjectId) -> Self {
        Self::Verified(id)
    }
}

impl TryFrom<&str> for Subject {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        if s == CHAT {
            return Ok(Self::Chat);
        }
        SubjectId::try_from(s)
            .map(Self::Verified)
            .map_err(|_| CounterpointError::invalid_opaque_id("Subject", s))
    }
}

impl TryFrom<String> for Subject {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Self::try_from(s.as_str())
    }
}

impl FromStr for Subject {
    type Err = CounterpointError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::try_from(s)
    }
}

impl From<Subject> for String {
    fn from(subject: Subject) -> String {
        match subject {
            Subject::Verified(id) => id.into(),
            Subject::Chat => CHAT.to_owned(),
        }
    }
}

impl fmt::Display for Subject {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl fmt::Debug for Subject {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Verified(id) => write!(f, "Subject::Verified({id:?})"),
            Self::Chat => f.write_str("Subject::Chat"),
        }
    }
}

impl JsonSchema for Subject {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Subject")
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "A verified SubjectId, or exactly `chat` for the chat Subject.",
            "oneOf": [
                generator.subschema_for::<SubjectId>(),
                { "type": "string", "const": "chat" },
            ],
        })
    }
}

string_id!(
    /// A Grant's id: 1 to 64 characters of `[A-Za-z0-9_-]`. Refusals echo none
    /// of the input.
    GrantId,
    "GrantId",
    is_opaque,
    CounterpointError::invalid_opaque_id,
    "^[A-Za-z0-9_-]{1,64}$",
    64
);

string_id!(
    /// A request's id: 1 to 64 characters of `[A-Za-z0-9_-]`. Refusals echo
    /// none of the input.
    RequestId,
    "RequestId",
    is_opaque,
    CounterpointError::invalid_opaque_id,
    "^[A-Za-z0-9_-]{1,64}$",
    64
);

string_id!(
    /// A signing key's id: 1 to 32 characters of `[a-z0-9-]`.
    KeyId,
    "KeyId",
    is_key_id,
    CounterpointError::invalid_name,
    "^[a-z0-9-]{1,32}$",
    32
);

/// A Tool's name, `<motif>.<tool>` (D-17): a Motif id, one `.`, and a tool
/// part with the Motif id's charset. At most 65 characters, a strict subset
/// of MCP's tool-name rule.
///
/// Equality, order and hashing come from the string, so Tool names sort the
/// same way as their strings.
#[derive(Clone, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ToolName {
    full: String,
    motif: MotifId,
}

impl ToolName {
    /// The Motif this Tool belongs to.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// The part after the `.`.
    pub fn tool(&self) -> &str {
        self.full
            .get(self.motif.as_str().len() + 1..)
            .unwrap_or_default()
    }

    /// The Tool name as a string.
    pub fn as_str(&self) -> &str {
        &self.full
    }

    fn parse(s: &str) -> Option<MotifId> {
        let (motif, tool) = s.split_once('.')?;
        if is_name(tool) {
            MotifId::try_from(motif).ok()
        } else {
            None
        }
    }
}

impl TryFrom<&str> for ToolName {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        match Self::parse(s) {
            Some(motif) => Ok(Self {
                full: s.to_owned(),
                motif,
            }),
            None => Err(CounterpointError::invalid_name("ToolName", s)),
        }
    }
}

impl TryFrom<String> for ToolName {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        match Self::parse(&s) {
            Some(motif) => Ok(Self { full: s, motif }),
            None => Err(CounterpointError::invalid_name("ToolName", &s)),
        }
    }
}

impl FromStr for ToolName {
    type Err = CounterpointError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::try_from(s)
    }
}

impl From<ToolName> for String {
    fn from(name: ToolName) -> String {
        name.full
    }
}

impl AsRef<str> for ToolName {
    fn as_ref(&self) -> &str {
        &self.full
    }
}

impl PartialEq for ToolName {
    fn eq(&self, other: &Self) -> bool {
        self.full == other.full
    }
}

impl Eq for ToolName {}

impl PartialOrd for ToolName {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for ToolName {
    fn cmp(&self, other: &Self) -> Ordering {
        self.full.cmp(&other.full)
    }
}

impl Hash for ToolName {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.full.hash(state);
    }
}

impl fmt::Display for ToolName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.full)
    }
}

impl fmt::Debug for ToolName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ToolName({:?})", self.full)
    }
}

impl JsonSchema for ToolName {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("ToolName")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^[a-z][a-z0-9_]{0,31}\\.[a-z][a-z0-9_]{0,31}$",
            "minLength": 3,
            "maxLength": 65,
        })
    }
}
