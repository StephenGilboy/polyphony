//! Why an input was refused: a path, a rule and maybe a short sample.

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::limits::{MAX_ID_CHARS, MAX_SAMPLE_CHARS};

/// One problem with an input: where it is (`path`), which rule it breaks
/// (`rule`) and, for most scalar values, the first [`MAX_SAMPLE_CHARS`]
/// characters of the offending value (`sample`).
///
/// A sample is escaped to printable ASCII (`\"`, `\\` and `\uXXXX` for
/// everything else), so a newline, a bidi override or a terminal escape in the
/// input can't reach a log or a model as itself. There is no sample for
/// structure problems, for the opaque ids (a SubjectId,
/// a chat session, a requestState's nonce) or for a reply contact.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, thiserror::Error)]
#[error("{rule} at {path}{}", display_sample(sample.as_deref()))]
pub struct ContactError {
    /// Where the problem is, as a JSON path from `$`, e.g.
    /// `$.categories[2].form[0].max`. Keys that aren't ids are written
    /// `["…"]`, escaped and cut to 64 characters.
    pub path: String,
    /// The rule that was broken.
    pub rule: Rule,
    /// The first characters of the offending value, escaped.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample: Option<String>,
}

fn display_sample(sample: Option<&str>) -> String {
    sample.map(|s| format!(": \"{s}\"")).unwrap_or_default()
}

impl ContactError {
    /// A problem with no sample.
    pub(crate) fn new(path: impl Into<String>, rule: Rule) -> Self {
        Self {
            path: path.into(),
            rule,
            sample: None,
        }
    }

    /// A problem echoing the first characters of `value`, escaped.
    pub(crate) fn with_sample(path: impl Into<String>, rule: Rule, value: &str) -> Self {
        Self {
            path: path.into(),
            rule,
            sample: Some(escape(value)),
        }
    }
}

/// Which rule an input broke.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum Rule {
    /// The input is longer than its byte cap.
    TooLarge,
    /// The input is nested deeper than `MAX_DEPTH`.
    TooDeep,
    /// The input is not JSON. The sample gives the line and column only.
    MalformedJson,
    /// An object has the same key twice.
    DuplicateKey,
    /// A `__proto__`, `constructor` or `prototype` key.
    ReservedKey,
    /// A field this object doesn't have, or an answer to a Field the chosen form doesn't define.
    UnknownField,
    /// A field this object needs is absent.
    MissingField,
    /// A value of the wrong JSON type, or a word outside its fixed set.
    WrongType,
    /// A number with a fraction or exponent, or past the integer range.
    NotAnInteger,
    /// A whole number outside its range.
    OutOfRange,
    /// A list longer than its limit; its items aren't checked.
    TooMany,
    /// A text longer than its limit.
    TooLong,
    /// An empty text.
    Empty,
    /// A text holding a refused character (Counterpoint's table), or a line break where only one line is allowed.
    RefusedCharacter,
    /// An id that is not in its one canonical form.
    InvalidId,
    /// A Field id that names one of the Message's own fields.
    ReservedId,
    /// A link that is not an allowed `https` link.
    InvalidLink,
    /// A reply contact that is neither an email address nor an `https` link.
    InvalidReplyContact,
    /// A date that is not a real `YYYY-MM-DD` day from 1970 on.
    InvalidDate,
    /// The same id twice in one list.
    DuplicateId,
    /// Owner text holding a link.
    ContainsLink,
    /// Owner text holding an email address.
    EmailAddress,
    /// A Category the Vocabulary doesn't have.
    UnknownCategory,
    /// A Tag the Vocabulary doesn't have.
    UnknownTag,
    /// An option the Field doesn't offer.
    UnknownOption,
    /// A Fit hint whose condition doesn't fit its Field's kind.
    HintKindMismatch,
    /// A lower bound above its upper bound.
    MinAboveMax,
    /// A flood release threshold above the flood threshold.
    ReleaseAboveFlood,
    /// A Triage suggestion naming Spam as its Priority; Spam comes only from the spam flag.
    SpamIsNotASuggestedPriority,
    /// A checked value that could not be written as canonical JSON. Not
    /// expected for any input; refused rather than given empty bytes.
    Unwritable,
    /// There were more problems than `MAX_PROBLEMS`.
    TooManyProblems,
    /// Stored bytes that aren't exactly what the writer makes.
    NotCanonical,
    /// A Stored triage record or Stored correction for another Message.
    OtherMessage,
    /// Sender facts that don't match the Stored Message's sender.
    OtherSender,
    /// A Correction that sets nothing.
    NothingToChange,
}

impl Rule {
    /// The rule's name, as it is serialised.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TooLarge => "too_large",
            Self::TooDeep => "too_deep",
            Self::MalformedJson => "malformed_json",
            Self::DuplicateKey => "duplicate_key",
            Self::ReservedKey => "reserved_key",
            Self::UnknownField => "unknown_field",
            Self::MissingField => "missing_field",
            Self::WrongType => "wrong_type",
            Self::NotAnInteger => "not_an_integer",
            Self::OutOfRange => "out_of_range",
            Self::TooMany => "too_many",
            Self::TooLong => "too_long",
            Self::Empty => "empty",
            Self::RefusedCharacter => "refused_character",
            Self::InvalidId => "invalid_id",
            Self::ReservedId => "reserved_id",
            Self::InvalidLink => "invalid_link",
            Self::InvalidReplyContact => "invalid_reply_contact",
            Self::InvalidDate => "invalid_date",
            Self::DuplicateId => "duplicate_id",
            Self::ContainsLink => "contains_link",
            Self::EmailAddress => "email_address",
            Self::UnknownCategory => "unknown_category",
            Self::UnknownTag => "unknown_tag",
            Self::UnknownOption => "unknown_option",
            Self::HintKindMismatch => "hint_kind_mismatch",
            Self::MinAboveMax => "min_above_max",
            Self::ReleaseAboveFlood => "release_above_flood",
            Self::SpamIsNotASuggestedPriority => "spam_is_not_a_suggested_priority",
            Self::Unwritable => "unwritable",
            Self::TooManyProblems => "too_many_problems",
            Self::NotCanonical => "not_canonical",
            Self::OtherMessage => "other_message",
            Self::OtherSender => "other_sender",
            Self::NothingToChange => "nothing_to_change",
        }
    }
}

impl fmt::Display for Rule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The first [`MAX_SAMPLE_CHARS`] characters of `s`, escaped to printable
/// ASCII: `"` and `\` with a backslash, every other character outside
/// U+0020..U+007E as `\uXXXX` (UTF-16, so the result reads back as a JSON
/// string body).
pub(crate) fn escape(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars().take(MAX_SAMPLE_CHARS) {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            ' '..='~' => out.push(c),
            _ => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
            }
        }
    }
    out
}

/// Whether `key` may be written in a path as `.key`: an id-shaped name.
fn is_plain_key(key: &str) -> bool {
    let b = key.as_bytes();
    match b.split_first() {
        Some((first, rest)) => {
            b.len() <= MAX_ID_CHARS
                && first.is_ascii_lowercase()
                && rest
                    .iter()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
        }
        None => false,
    }
}

/// The path of a field we name: `parent.name`.
pub(crate) fn field(parent: &str, name: &str) -> String {
    format!("{parent}.{name}")
}

/// The path of a list item: `parent[index]`.
pub(crate) fn index(parent: &str, i: usize) -> String {
    format!("{parent}[{i}]")
}

/// The path of a key that may be anything: `.key` when it is id-shaped,
/// otherwise `["…"]`, escaped and cut to 64 characters.
pub(crate) fn key(parent: &str, key: &str) -> String {
    if is_plain_key(key) {
        field(parent, key)
    } else {
        format!("{parent}[\"{}\"]", escape(key))
    }
}

/// Problems found so far, at most [`MAX_PROBLEMS`](crate::limits::MAX_PROBLEMS):
/// once full, the last is `too_many_problems` and later ones are dropped.
#[derive(Debug, Default)]
pub(crate) struct Problems {
    list: Vec<ContactError>,
    seen: usize,
}

impl Problems {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn push(&mut self, e: ContactError) {
        use crate::limits::MAX_PROBLEMS;
        self.seen += 1;
        if self.list.len() + 1 < MAX_PROBLEMS {
            self.list.push(e);
        } else if self.list.len() + 1 == MAX_PROBLEMS {
            self.list
                .push(ContactError::new("$", Rule::TooManyProblems));
        }
    }

    /// How many problems were pushed, including dropped ones.
    pub(crate) fn seen(&self) -> usize {
        self.seen
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.seen == 0
    }

    pub(crate) fn into_vec(self) -> Vec<ContactError> {
        self.list
    }
}
