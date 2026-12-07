//! Plain text and Code text, and the nets every published string passes.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::error::{FugueError, Rule};
use crate::limits::{
    MAX_ATTRIBUTION_CHARS, MAX_BLOCK_CHARS, MAX_CHOICE_LABEL_CHARS, MAX_FRAME_TEXT_CHARS,
    MAX_LICENCE_NAME_CHARS, MAX_QUESTION_CHARS, MAX_SUMMARY_CHARS, MAX_TITLE_CHARS,
};
use crate::net::{
    contains_email_address, contains_markup, contains_phone_number, contains_script_scheme,
};

/// The email address and phone number net (D-51), as a rule.
pub(crate) fn net(s: &str) -> Result<(), Rule> {
    if contains_email_address(s) {
        Err(Rule::EmailAddress)
    } else if contains_phone_number(s) {
        Err(Rule::PhoneNumber)
    } else {
        Ok(())
    }
}

/// The markup and script-scheme checks (B16), as a rule.
pub(crate) fn no_markup(s: &str) -> Result<(), Rule> {
    if contains_markup(s) {
        Err(Rule::RawHtml)
    } else if contains_script_scheme(s) {
        Err(Rule::ScriptLink)
    } else {
        Ok(())
    }
}

/// Not empty or only whitespace, at most `max` characters, and no refused character except the
/// ones `allowed` lets through.
pub(crate) fn shape(s: &str, max: usize, allowed: impl Fn(char) -> bool) -> Result<(), Rule> {
    if s.trim().is_empty() {
        return Err(Rule::Empty);
    }
    if s.chars().count() > max {
        return Err(Rule::TooLong);
    }
    if s.chars()
        .any(|c| !allowed(c) && counterpoint::refused::is_refused(c))
    {
        return Err(Rule::RefusedCharacter);
    }
    Ok(())
}

/// One line of the Owner's text that a reader sees as it is: at most `MAX`
/// characters, non-empty, no refused character (so no line break or tab), no
/// markup or script scheme, and no email address or phone number. Titles,
/// summaries, questions, choice labels, attributions and every text of the
/// public frame are plain text.
///
/// Renderers escape it. It is never markup, and a bare URL in it is never
/// made a link.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct PlainText<const MAX: usize>(String);

/// A Post's title.
pub type Title = PlainText<MAX_TITLE_CHARS>;
/// A Post's summary.
pub type Summary = PlainText<MAX_SUMMARY_CHARS>;
/// A Prompt's or Poll's question.
pub type Question = PlainText<MAX_QUESTION_CHARS>;
/// A Poll choice's label.
pub type ChoiceLabel = PlainText<MAX_CHOICE_LABEL_CHARS>;
/// A Quote's attribution.
pub type Attribution = PlainText<MAX_ATTRIBUTION_CHARS>;
/// The licence's name, in the public frame.
pub type LicenceName = PlainText<MAX_LICENCE_NAME_CHARS>;
/// A sentence of the public frame: the licence notice, the licence-request
/// pointer or `about`.
pub type FrameText = PlainText<MAX_FRAME_TEXT_CHARS>;

impl<const MAX: usize> PlainText<MAX> {
    /// The text as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks `s`, naming the rule it breaks.
    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        shape(s, MAX, |_| false)?;
        no_markup(s)?;
        net(s)?;
        Ok(Self(s.to_owned()))
    }
}

impl<const MAX: usize> TryFrom<&str> for PlainText<MAX> {
    type Error = FugueError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::check(s).map_err(|rule| FugueError::with_sample("$", rule, s))
    }
}

impl<const MAX: usize> fmt::Debug for PlainText<MAX> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0)
    }
}

impl<const MAX: usize> fmt::Display for PlainText<MAX> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl<const MAX: usize> JsonSchema for PlainText<MAX> {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        Cow::Owned(format!("PlainText{MAX}"))
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "minLength": 1,
            "maxLength": MAX,
        })
    }
}

/// A Code Block's text: at most [`MAX_BLOCK_CHARS`] characters, non-empty,
/// no refused character except `\n` and `\t`, and no email address or phone
/// number. Markup is allowed: a Post about HTML may show `<script>` here.
///
/// Renderers escape this text and put it only in a code element. It is never
/// markup, and a bare URL in it is never made a link.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct CodeText(String);

impl CodeText {
    /// The text as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        shape(s, MAX_BLOCK_CHARS, |c| c == '\n' || c == '\t')?;
        net(s)?;
        Ok(Self(s.to_owned()))
    }
}

impl fmt::Debug for CodeText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0)
    }
}

impl JsonSchema for CodeText {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("CodeText")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "minLength": 1,
            "maxLength": MAX_BLOCK_CHARS,
        })
    }
}
