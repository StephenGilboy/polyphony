//! Ids: Criterion, Must-have, Option and number names, and Board ids.
//!
//! Every id is checked byte by byte against an ASCII charset, so case
//! variants, look-alikes and anything non-ASCII are refused before any
//! comparison, and nothing is ever normalised.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::{RankingError, Rule};
use crate::limits::MAX_ID_CHARS;

/// Ids that would reach a JavaScript prototype if used as an object key.
const RESERVED_IDS: [&str; 2] = ["constructor", "prototype"];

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

/// Exactly 32 characters of `[0-9a-f]`.
fn is_board_id(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

macro_rules! string_id {
    (
        $(#[$meta:meta])*
        $name:ident, $valid:path, $pattern:literal, $min:literal, $max:literal, $echo:literal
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
            type Error = RankingError;
            fn try_from(s: &str) -> Result<Self, Self::Error> {
                Self::parse(s).ok_or_else(|| {
                    if $echo {
                        RankingError::with_sample("$", Rule::InvalidId, s)
                    } else {
                        RankingError::new("$", Rule::InvalidId)
                    }
                })
            }
        }

        impl TryFrom<String> for $name {
            type Error = RankingError;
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
                    "minLength": $min,
                    "maxLength": $max,
                })
            }
        }
    };
}

string_id!(
    /// A Criterion's id: 1 to 32 characters, lower-case ASCII letters, digits
    /// and `_`, starting with a letter; never `constructor` or `prototype`.
    CriterionId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true
);

string_id!(
    /// A Must-have's id, with the same rule as a [`CriterionId`].
    MustHaveId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true
);

string_id!(
    /// An Option's id, with the same rule as a [`CriterionId`].
    OptionId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true
);

string_id!(
    /// The name of one of an Option's whole numbers (a Number), e.g.
    /// `price_cents` or `battery_hours`, with the same rule as a
    /// [`CriterionId`].
    NumberName,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true
);

string_id!(
    /// A Board's id: 32 lower-case hex characters, from 16 random bytes the
    /// shell passes to [`new_board_id`](crate::new_board_id). Refusals echo
    /// none of the input.
    BoardId,
    is_board_id,
    "^[0-9a-f]{32}$",
    32,
    32,
    false
);

/// A new Board id from 16 random bytes, which the shell draws (D-03).
pub fn new_board_id(random: [u8; 16]) -> BoardId {
    let mut s = String::with_capacity(32);
    for b in random {
        s.push_str(&format!("{b:02x}"));
    }
    BoardId(s)
}
