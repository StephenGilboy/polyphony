//! Text and links. Stub: nothing is checked yet.

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::limits::{
    MAX_EVIDENCE_CHARS, MAX_FIVE_MEANS_CHARS, MAX_LABEL_CHARS, MAX_NOTES_CHARS, MAX_SUMMARY_CHARS,
};

/// Non-empty text of at most `MAX` characters.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Text<const MAX: usize, const LINES: bool>(String);

/// A label or title.
pub type Label = Text<MAX_LABEL_CHARS, false>;
/// What a 5 means.
pub type FiveMeans = Text<MAX_FIVE_MEANS_CHARS, false>;
/// Evidence.
pub type Evidence = Text<MAX_EVIDENCE_CHARS, false>;
/// A Board's summary.
pub type Summary = Text<MAX_SUMMARY_CHARS, true>;
/// The Owner's notes.
pub type Notes = Text<MAX_NOTES_CHARS, true>;

impl<const MAX: usize, const LINES: bool> Text<MAX, LINES> {
    /// The text as a string.
    pub fn as_str(&self) -> &str {
        &self.0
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
        json_schema!({ "type": "string" })
    }
}

/// An `https` link.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Link(String);

impl Link {
    /// The link as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}
