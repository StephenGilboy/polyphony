//! Ids: Category, Tag, Field and option ids, Message references, chat
//! sessions and form revisions.
//!
//! Every id is checked byte by byte against an ASCII charset, so case
//! variants, look-alikes and anything non-ASCII are refused before any
//! comparison, and nothing is ever normalised.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::{ContactError, Rule};
use crate::limits::MAX_ID_CHARS;

/// Ids that would reach a JavaScript prototype if used as an object key.
const RESERVED_IDS: [&str; 2] = ["constructor", "prototype"];

/// Field ids that would collide with the Message's own fields in a sent
/// Message or an elicitation form.
pub(crate) const MESSAGE_KEYS: [&str; 6] = [
    "category",
    "request",
    "name",
    "organisation",
    "role",
    "reply_to",
];

/// `^[a-z][a-z0-9_]{0,31}$`, minus `constructor` and `prototype`.
pub(crate) fn is_id(s: &str) -> bool {
    let b = s.as_bytes();
    let shaped = match b.split_first() {
        Some((first, rest)) => {
            b.len() <= MAX_ID_CHARS
                && first.is_ascii_lowercase()
                && rest
                    .iter()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
        }
        None => false,
    };
    shaped && !RESERVED_IDS.contains(&s)
}

/// An id that is also not one of the Message's own field names.
fn is_field_id(s: &str) -> bool {
    is_id(s) && !MESSAGE_KEYS.contains(&s)
}

fn is_base64url(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'-' || c == b'_'
}

/// 32 bytes in unpadded base64url: 43 characters, the last carrying 4 data
/// bits and 2 zero bits (the same shape as a SubjectId).
fn is_hash43(s: &str) -> bool {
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

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn is_form_revision(s: &str) -> bool {
    is_hex(s, 16)
}

/// Crockford base32, upper case.
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// `AN-` and 13 Crockford base32 characters, the first at most `F` (64 bits).
fn is_message_ref(s: &str) -> bool {
    match s.strip_prefix("AN-") {
        Some(rest) => {
            let b = rest.as_bytes();
            b.len() == 13
                && b.iter().all(|c| CROCKFORD.contains(c))
                && b.first()
                    .and_then(|c| CROCKFORD.iter().position(|x| x == c))
                    .is_some_and(|v| v < 16)
        }
        None => false,
    }
}

macro_rules! string_id {
    (
        $(#[$meta:meta])*
        $name:ident, $valid:path, $pattern:literal, $min:literal, $max:literal, $echo:literal,
        $show:literal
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

            pub(crate) fn parse(s: &str) -> Option<Self> {
                $valid(s).then(|| Self(s.to_owned()))
            }
        }

        impl TryFrom<&str> for $name {
            type Error = ContactError;
            fn try_from(s: &str) -> Result<Self, Self::Error> {
                Self::parse(s).ok_or_else(|| {
                    if $echo {
                        ContactError::with_sample("$", Rule::InvalidId, s)
                    } else {
                        ContactError::new("$", Rule::InvalidId)
                    }
                })
            }
        }

        impl TryFrom<String> for $name {
            type Error = ContactError;
            fn try_from(s: String) -> Result<Self, Self::Error> {
                Self::try_from(s.as_str())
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
                if $show {
                    write!(f, "{}({:?})", stringify!($name), self.0)
                } else {
                    write!(f, "{}(..)", stringify!($name))
                }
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
                    "minLength": $min,
                    "maxLength": $max,
                })
            }
        }
    };
}

string_id!(
    /// A Category's id: 1 to 32 characters, lower-case ASCII letters, digits
    /// and `_`, starting with a letter; never `constructor` or `prototype`.
    CategoryId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Tag's id, with the same rule as a [`CategoryId`].
    TagId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Field's id, with the same rule as a [`CategoryId`], and never one of
    /// the Message's own fields (`category`, `request`, `name`,
    /// `organisation`, `role`, `reply_to`).
    FieldId,
    is_field_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A choice option's id, with the same rule as a [`CategoryId`].
    OptionId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Message's reference: `AN-` and 13 Crockford base32 characters, from
    /// 8 random bytes the shell passes to [`MessageRef::from_random`].
    MessageRef,
    is_message_ref,
    "^AN-[0-9A-F][0-9A-HJKMNP-TV-Z]{12}$",
    16,
    16,
    false,
    true
);

string_id!(
    /// A chat session as Antiphon sees it: Overture's hashed chat session id,
    /// 32 bytes in unpadded base64url (43 characters). Opaque: refusals echo
    /// none of it.
    ChatSession,
    is_hash43,
    "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
    43,
    43,
    false,
    false
);

string_id!(
    /// An Intake form's revision: the first 16 lower-case hex characters of
    /// the SHA-256 of the form's canonical bytes.
    FormRevision,
    is_form_revision,
    "^[0-9a-f]{16}$",
    16,
    16,
    true,
    true
);

impl MessageRef {
    /// A new reference from 8 random bytes, which the shell draws (D-03).
    pub fn from_random(random: [u8; 8]) -> Self {
        let mut n = u64::from_be_bytes(random);
        let mut chars = [b'0'; 13];
        for slot in chars.iter_mut().rev() {
            let digit = usize::try_from(n & 31).unwrap_or_default();
            *slot = CROCKFORD.get(digit).copied().unwrap_or(b'0');
            n >>= 5;
        }
        let mut s = String::from("AN-");
        s.extend(chars.iter().map(|c| char::from(*c)));
        Self(s)
    }
}

impl FormRevision {
    /// The revision of these canonical bytes.
    pub(crate) fn of(bytes: &[u8]) -> Self {
        Self(crate::digest::hex(&crate::digest::sha256(bytes)[..8]))
    }
}
