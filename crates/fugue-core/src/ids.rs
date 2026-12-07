//! Ids: Post slugs, Prompt, Poll, choice and Tag ids, code languages,
//! environments, content hashes, revisions and timestamps.
//!
//! Every id is checked byte by byte against an ASCII charset, so case
//! variants, look-alikes and anything non-ASCII are refused before any
//! comparison, and nothing is ever normalised.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::{FugueError, Rule};
use crate::limits::{MAX_ID_CHARS, MAX_LANGUAGE_CHARS, MAX_SLUG_CHARS};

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

/// `^[a-z0-9]+(-[a-z0-9]+)*$`, at most 64 characters.
fn is_slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_SLUG_CHARS
        && s.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

/// `^[a-z0-9][a-z0-9+#.-]{0,31}$`: a value a renderer may put in a class
/// attribute, so no quote, angle bracket, space or anything non-ASCII.
fn is_language(s: &str) -> bool {
    let b = s.as_bytes();
    match b.split_first() {
        Some((first, rest)) => {
            b.len() <= MAX_LANGUAGE_CHARS
                && (first.is_ascii_lowercase() || first.is_ascii_digit())
                && rest
                    .iter()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"+#.-".contains(c))
        }
        None => false,
    }
}

fn is_hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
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
            type Error = FugueError;
            fn try_from(s: &str) -> Result<Self, Self::Error> {
                Self::parse(s).ok_or_else(|| {
                    if $echo {
                        FugueError::with_sample("$", Rule::InvalidId, s)
                    } else {
                        FugueError::new("$", Rule::InvalidId)
                    }
                })
            }
        }

        impl TryFrom<String> for $name {
            type Error = FugueError;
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
    /// A Post's slug: 1 to 64 characters, lower-case ASCII letters and digits
    /// in words joined by single `-`.
    PostSlug,
    is_slug,
    "^[a-z0-9]+(-[a-z0-9]+)*$",
    1,
    64,
    true,
    true
);

string_id!(
    /// A Prompt's id, written by the author so it stays stable across
    /// revisions: 1 to 32 characters, lower-case ASCII letters, digits and
    /// `_`, starting with a letter; never `constructor` or `prototype`.
    PromptId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Poll's id, with the same rule as a [`PromptId`].
    PollId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Poll choice's id, with the same rule as a [`PromptId`].
    ChoiceId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Tag's id, with the same rule as a [`PromptId`].
    TagId,
    is_id,
    "^[a-z][a-z0-9_]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Code Block's language tag: 1 to 32 characters, lower-case ASCII
    /// letters, digits and `+ # . -`, starting with a letter or digit.
    /// Renderers may put it in an attribute, so it can hold nothing else.
    CodeLanguage,
    is_language,
    "^[a-z0-9][a-z0-9+#.-]{0,31}$",
    1,
    32,
    true,
    true
);

string_id!(
    /// A Post version's content hash: the SHA-256 of its exact bytes, as 64
    /// lower-case hex characters.
    ContentHash,
    is_hash,
    "^[0-9a-f]{64}$",
    64,
    64,
    true,
    true
);

impl ContentHash {
    /// The content hash of `bytes`.
    pub fn of(bytes: &[u8]) -> Self {
        Self(crate::digest::hex(&crate::digest::sha256(bytes)))
    }
}

/// Where a Post index is served: its signature covers this, so an index for
/// staging can't be served in production (D-112).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Environment {
    /// A developer's machine.
    Local,
    /// Staging.
    Staging,
    /// Production.
    Production,
}

impl Environment {
    /// The environment's name, as it is serialised.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Staging => "staging",
            Self::Production => "production",
        }
    }

    pub(crate) const WORDS: [&'static str; 3] = ["local", "staging", "production"];

    pub(crate) fn from_word(s: &str) -> Option<Self> {
        match s {
            "local" => Some(Self::Local),
            "staging" => Some(Self::Staging),
            "production" => Some(Self::Production),
            _ => None,
        }
    }
}

/// A Post's revision: a whole number from 1 to 2^53 − 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Revision(#[schemars(range(min = 1, max = 9_007_199_254_740_991_i64))] u64);

impl Revision {
    /// The revision as a number.
    pub fn get(self) -> u64 {
        self.0
    }

    pub(crate) fn new(n: u64) -> Self {
        Self(n)
    }
}

/// A UTC time to the second, written `YYYY-MM-DDTHH:MM:SSZ`, from 1970 on.
/// The fixed form means two timestamps compare as their text does.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Timestamp(String);

fn digits(s: &str) -> Option<u32> {
    if s.bytes().all(|c| c.is_ascii_digit()) {
        s.parse().ok()
    } else {
        None
    }
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        2 if (year.is_multiple_of(4) && !year.is_multiple_of(100)) || year.is_multiple_of(400) => {
            29
        }
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

impl Timestamp {
    /// The timestamp as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn parse(s: &str) -> Option<Self> {
        let b = s.as_bytes();
        if b.len() != 20
            || b.get(4) != Some(&b'-')
            || b.get(7) != Some(&b'-')
            || b.get(10) != Some(&b'T')
            || b.get(13) != Some(&b':')
            || b.get(16) != Some(&b':')
            || b.get(19) != Some(&b'Z')
        {
            return None;
        }
        let year = digits(s.get(0..4)?)?;
        let month = digits(s.get(5..7)?)?;
        let day = digits(s.get(8..10)?)?;
        let hour = digits(s.get(11..13)?)?;
        let minute = digits(s.get(14..16)?)?;
        let second = digits(s.get(17..19)?)?;
        let ok = year >= 1970
            && (1..=12).contains(&month)
            && (1..=days_in_month(year, month)).contains(&day)
            && hour < 24
            && minute < 60
            && second < 60;
        ok.then(|| Self(s.to_owned()))
    }
}

impl TryFrom<&str> for Timestamp {
    type Error = FugueError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::parse(s).ok_or_else(|| FugueError::with_sample("$", Rule::InvalidTimestamp, s))
    }
}

impl fmt::Debug for Timestamp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Timestamp({:?})", self.0)
    }
}

impl JsonSchema for Timestamp {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Timestamp")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$",
            "minLength": 20,
            "maxLength": 20,
        })
    }
}
