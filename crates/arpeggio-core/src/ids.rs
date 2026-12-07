//! Ids: Criterion, Must-have, Option and number names, and Board ids.
//! Stub: nothing is accepted yet.
//!
//! Every id is checked byte by byte against an ASCII charset, so case
//! variants, look-alikes and anything non-ASCII are refused before any
//! comparison, and nothing is ever normalised.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::{RankingError, Rule};

macro_rules! string_id {
    (
        $(#[$meta:meta])*
        $name:ident, $pattern:literal, $min:literal, $max:literal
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

        impl TryFrom<&str> for $name {
            type Error = RankingError;
            fn try_from(_: &str) -> Result<Self, Self::Error> {
                Err(RankingError::new("$", Rule::InvalidId))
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
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32
);

string_id!(
    /// A Must-have's id, with the same rule as a [`CriterionId`].
    MustHaveId,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32
);

string_id!(
    /// An Option's id, with the same rule as a [`CriterionId`].
    OptionId,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32
);

string_id!(
    /// The name of one of an Option's whole numbers (a Number), e.g.
    /// `price_cents` or `battery_hours`, with the same rule as a
    /// [`CriterionId`].
    NumberName,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32
);

string_id!(
    /// A Board's id: 32 lower-case hex characters, from 16 random bytes the
    /// shell passes to [`new_board_id`](crate::new_board_id). Refusals echo
    /// none of the input.
    BoardId,
    "^[0-9a-f]{32}$",
    32,
    32
);

/// A new Board id from 16 random bytes, which the shell draws (D-03).
pub fn new_board_id(_random: [u8; 16]) -> BoardId {
    BoardId(String::new())
}
