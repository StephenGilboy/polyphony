//! Why an input was refused: a path, a rule and maybe a short sample.

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::limits::MAX_SAMPLE_CHARS;

/// One problem with an input: where it is (`path`), which rule it breaks
/// (`rule`) and, for most scalar values, the first [`MAX_SAMPLE_CHARS`]
/// characters of the offending value (`sample`).
///
/// A sample is escaped to printable ASCII (`\"`, `\\` and `\uXXXX` for
/// everything else), so a newline, a bidi override or a terminal escape in the
/// input can't reach a log or a model as itself. There is no sample for
/// structure problems, for the opaque ids (a Board's `owner`, a SubjectId, and
/// its `id`), or for anything `publish_check` finds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, thiserror::Error)]
#[error("{rule} at {path}{}", display_sample(sample.as_deref()))]
pub struct RankingError {
    /// Where the problem is, as a JSON path from `$`, e.g.
    /// `$.criteria[2].weight`. Keys that are data or aren't ids are written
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

impl RankingError {
    /// A problem with no sample.
    pub(crate) fn new(path: impl Into<String>, rule: Rule) -> Self {
        Self {
            path: path.into(),
            rule,
            sample: None,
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
    /// A field this object doesn't have.
    UnknownField,
    /// A field this object needs is absent.
    MissingField,
    /// A value of the wrong JSON type, or a word outside its fixed set.
    WrongType,
    /// A number with a fraction or exponent, or past the integer range.
    NotAnInteger,
    /// A whole number outside its range.
    OutOfRange,
    /// A list or map longer than its limit; its items aren't checked.
    TooMany,
    /// A text longer than its limit.
    TooLong,
    /// An empty text.
    Empty,
    /// A text holding a refused character (Counterpoint's table).
    RefusedCharacter,
    /// An id that is not in its one canonical form.
    InvalidId,
    /// A link that is not an allowed `https` link.
    InvalidLink,
    /// The same id twice in one list.
    DuplicateId,
    /// Two scores for the same Option, Criterion and setter.
    DuplicateScore,
    /// A Criterion the Rubric doesn't have.
    UnknownCriterion,
    /// A score for a Numeric criterion, which is never judged.
    ScoreForNumericCriterion,
    /// Every weight is 0.
    AllWeightsZero,
    /// A Numeric criterion whose `zero_at` equals its `five_at`.
    ZeroAtEqualsFiveAt,
    /// An Option that isn't in the list.
    UnknownOption,
    /// Public text holding an email address.
    EmailAddress,
    /// Public text holding a phone number.
    PhoneNumber,
    /// There were more problems than `MAX_PROBLEMS`.
    TooManyProblems,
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
            Self::InvalidLink => "invalid_link",
            Self::DuplicateId => "duplicate_id",
            Self::DuplicateScore => "duplicate_score",
            Self::UnknownCriterion => "unknown_criterion",
            Self::ScoreForNumericCriterion => "score_for_numeric_criterion",
            Self::AllWeightsZero => "all_weights_zero",
            Self::ZeroAtEqualsFiveAt => "zero_at_equals_five_at",
            Self::UnknownOption => "unknown_option",
            Self::EmailAddress => "email_address",
            Self::PhoneNumber => "phone_number",
            Self::TooManyProblems => "too_many_problems",
        }
    }
}

impl fmt::Display for Rule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}
