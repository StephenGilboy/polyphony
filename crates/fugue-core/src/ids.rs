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

/// An HMAC-SHA256 (32 bytes) in unpadded base64url: 43 characters, the last
/// carrying 4 data bits and 2 spare bits that must be zero, so one value has
/// exactly one spelling. The same shape check as Counterpoint's `SubjectId`.
fn is_keyed_hash(s: &str) -> bool {
    let b = s.as_bytes();
    match b.split_last() {
        Some((last, rest)) => {
            b.len() == 43
                && rest
                    .iter()
                    .all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
                && b"AEIMQUYcgkosw048".contains(last)
        }
        None => false,
    }
}

string_id!(
    /// A chat session, as the chat's keyed hash of its session id (FU-171):
    /// 43 characters of unpadded base64url. Its `Debug` hides it.
    ChatSession,
    is_keyed_hash,
    "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
    43,
    43,
    false,
    false
);

string_id!(
    /// A chat visitor's IP address, as Overture's keyed hash (IPv6 grouped by
    /// /64, D-83): 43 characters of unpadded base64url. Fugue never sees the
    /// address itself. Its `Debug` hides it.
    IpHash,
    is_keyed_hash,
    "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$",
    43,
    43,
    false,
    false
);

/// What kind of Response a reader sends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ResponseKind {
    /// A thought about the Post.
    Thought,
    /// A question.
    Question,
    /// A correction.
    Correction,
    /// Their own experience.
    Experience,
}

impl ResponseKind {
    pub(crate) const WORDS: [&'static str; 4] = ["thought", "question", "correction", "experience"];

    pub(crate) fn from_word(s: &str) -> Option<Self> {
        match s {
            "thought" => Some(Self::Thought),
            "question" => Some(Self::Question),
            "correction" => Some(Self::Correction),
            "experience" => Some(Self::Experience),
            _ => None,
        }
    }
}

/// A UTC day: whole days since 1970-01-01.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Day(pub u32);

/// A time in whole seconds since 1970-01-01T00:00:00Z (UTC, no leap
/// seconds), at most [`MAX_UNIX_SECONDS`](crate::limits::MAX_UNIX_SECONDS),
/// the last second a [`Timestamp`] can write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct UnixSeconds(u64);

impl UnixSeconds {
    /// `secs`, if at most [`MAX_UNIX_SECONDS`](crate::limits::MAX_UNIX_SECONDS).
    pub fn new(secs: u64) -> Option<Self> {
        (secs <= crate::limits::MAX_UNIX_SECONDS).then_some(Self(secs))
    }
    /// The number of seconds.
    pub fn get(self) -> u64 {
        self.0
    }
    /// The day it falls on.
    pub fn day(self) -> Day {
        Day(u32::try_from(self.0 / 86_400).unwrap_or(u32::MAX))
    }
    /// The same time as a [`Timestamp`]: proleptic Gregorian, UTC.
    pub fn to_timestamp(self) -> Timestamp {
        let days = i64::try_from(self.0 / 86_400).unwrap_or(0);
        let rem = self.0 % 86_400;
        let (year, month, day) = civil_from_days(days);
        Timestamp(format!(
            "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
            rem / 3_600,
            (rem % 3_600) / 60,
            rem % 60
        ))
    }
}

impl Timestamp {
    /// The same time in seconds since 1970 (UTC, no leap seconds).
    pub fn to_unix_seconds(&self) -> UnixSeconds {
        let n = |range: std::ops::Range<usize>| -> u64 {
            self.0
                .get(range)
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0)
        };
        let days = days_from_civil(n(0..4), n(5..7), n(8..10));
        UnixSeconds(days * 86_400 + n(11..13) * 3_600 + n(14..16) * 60 + n(17..19))
    }
}

/// Days since 1970-01-01 of a civil date from 1970 on (Howard Hinnant's
/// `days_from_civil`, for non-negative eras).
fn days_from_civil(year: u64, month: u64, day: u64) -> u64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe).saturating_sub(719_468)
}

/// The civil date of a day count from 1970 on (Howard Hinnant's
/// `civil_from_days`).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// A Post index's generation: one more than the last signed index's, from 1
/// to [`MAX_GENERATION`](crate::limits::MAX_GENERATION).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Generation(#[schemars(range(min = 1, max = 9_007_199_254_740_991_i64))] u64);

impl Generation {
    /// The first generation.
    pub const FIRST: Generation = Generation(1);

    /// `n`, if from 1 to the ceiling.
    pub fn new(n: u64) -> Option<Self> {
        let max = u64::try_from(crate::limits::MAX_GENERATION).unwrap_or(0);
        (1..=max).contains(&n).then_some(Self(n))
    }
    /// The generation as a number.
    pub fn get(self) -> u64 {
        self.0
    }
}

impl Revision {
    /// `n`, if from 1 to 2^53 − 1.
    pub fn from_number(n: u64) -> Option<Self> {
        let max = u64::try_from(crate::limits::MAX_REVISION).unwrap_or(0);
        (1..=max).contains(&n).then_some(Self(n))
    }
}
