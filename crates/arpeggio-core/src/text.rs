//! Text and links.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::error::{RankingError, Rule};
use crate::limits::{
    MAX_EVIDENCE_CHARS, MAX_FIVE_MEANS_CHARS, MAX_LABEL_CHARS, MAX_LINK_BYTES, MAX_NOTES_CHARS,
    MAX_SUMMARY_CHARS,
};

/// Non-empty text of at most `MAX` characters with no character from
/// Counterpoint's refused table (`counterpoint::refused`). With `LINES`, `\n`
/// is allowed too; a tab never is. Text is kept exactly as written, never
/// normalised.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Text<const MAX: usize, const LINES: bool>(String);

/// A Criterion's or Option's label, or a Board's title.
pub type Label = Text<MAX_LABEL_CHARS, false>;
/// What a 5 means for a Judged criterion.
pub type FiveMeans = Text<MAX_FIVE_MEANS_CHARS, false>;
/// A short quote from an Option's own text that backs a score.
pub type Evidence = Text<MAX_EVIDENCE_CHARS, false>;
/// A Board's summary; may hold line breaks.
pub type Summary = Text<MAX_SUMMARY_CHARS, true>;
/// The Owner's notes on an Option; may hold line breaks. Never public.
pub type Notes = Text<MAX_NOTES_CHARS, true>;

impl<const MAX: usize, const LINES: bool> Text<MAX, LINES> {
    /// The text as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks `s`, naming the rule it breaks.
    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        if s.is_empty() {
            return Err(Rule::Empty);
        }
        if s.chars().count() > MAX {
            return Err(Rule::TooLong);
        }
        if s.chars()
            .any(|c| !(LINES && c == '\n') && counterpoint::refused::is_refused(c))
        {
            return Err(Rule::RefusedCharacter);
        }
        Ok(Self(s.to_owned()))
    }
}

impl<const MAX: usize, const LINES: bool> TryFrom<&str> for Text<MAX, LINES> {
    type Error = RankingError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::check(s).map_err(|rule| RankingError::with_sample("$", rule, s))
    }
}

impl<const MAX: usize, const LINES: bool> fmt::Debug for Text<MAX, LINES> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0)
    }
}

impl<const MAX: usize, const LINES: bool> JsonSchema for Text<MAX, LINES> {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        Cow::Owned(format!("Text{MAX}"))
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "minLength": 1,
            "maxLength": MAX,
        })
    }
}

/// An `https` link: ASCII, at most [`MAX_LINK_BYTES`] bytes, with a
/// non-empty host and no userinfo (`@` before the path), and only the
/// characters a URL may hold unescaped (no whitespace, quotes, angle
/// brackets, backslash or control character).
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Link(String);

/// RFC 3986 unreserved and reserved characters, and `%`.
fn is_url_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || b"-._~:/?#[]@!$&'()*+,;=%".contains(&c)
}

impl Link {
    /// The link as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        let ok = s.len() <= MAX_LINK_BYTES
            && s.bytes().all(is_url_byte)
            && s.strip_prefix("https://").is_some_and(|rest| {
                let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
                !host.is_empty() && !host.contains('@')
            });
        if ok {
            Ok(Self(s.to_owned()))
        } else {
            Err(Rule::InvalidLink)
        }
    }
}

impl TryFrom<&str> for Link {
    type Error = RankingError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::check(s).map_err(|rule| RankingError::with_sample("$", rule, s))
    }
}

impl fmt::Debug for Link {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Link({:?})", self.0)
    }
}

impl JsonSchema for Link {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Link")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^https://[^@/?#]+([/?#].*)?$",
            "maxLength": MAX_LINK_BYTES,
        })
    }
}
