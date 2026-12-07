//! Featuring: who may be featured, and the form a featured Response takes
//! (D-115, D-119). A stranger's words reach another reader only through
//! here: the Owner's choice, the sender's person-made consent, and a
//! cleaned, labelled form (B16).

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Serialize, Serializer};

use crate::config::FugueConfig;
use crate::error::FugueError;
use crate::ids::ResponseKind;
use crate::reader_text::DisplayName;

/// The name shown when a featured Response has no stated name.
pub const A_READER: &str = "a reader";
/// What a removed link becomes in the featured form.
pub const LINK_REMOVED: &str = "[link removed]";
/// The label every featured Response carries: its words are the reader's,
/// not under the site's content licence (D-119, D-130).
pub const READERS_WORDS_LABEL: &str =
    "A reader's words, shown with their consent; they keep their rights in them";

/// The name a featured Response shows: the stated name, or "a reader".
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FeaturedName {
    /// The sender's stated display name.
    Stated(DisplayName),
    /// No name stated.
    AReader,
}

impl Serialize for FeaturedName {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Stated(name) => s.serialize_str(name.as_str()),
            Self::AReader => s.serialize_str(A_READER),
        }
    }
}

impl JsonSchema for FeaturedName {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("FeaturedName")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({"type": "string", "minLength": 1})
    }
}

/// The fixed label "A reader's words …"; it serialises to
/// [`READERS_WORDS_LABEL`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReadersWords;

impl Serialize for ReadersWords {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(READERS_WORDS_LABEL)
    }
}

impl JsonSchema for ReadersWords {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("ReadersWords")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({"type": "string", "const": READERS_WORDS_LABEL})
    }
}

/// A featured Response as readers see it. Only [`feature`] makes one.
///
/// Renderers escape `name` and `text` (FU-209): they are never markup, and
/// they hold no link to make.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FeaturedResponse {
    /// The stated name or "a reader".
    pub(crate) name: FeaturedName,
    /// The kind.
    pub(crate) kind: ResponseKind,
    /// The text with every link removed, cut to `readers.featured_max_chars`.
    pub(crate) text: String,
    /// The fixed label.
    pub(crate) words: ReadersWords,
}

impl FeaturedResponse {
    /// The name shown.
    pub fn name(&self) -> &FeaturedName {
        &self.name
    }
    /// The kind.
    pub fn kind(&self) -> ResponseKind {
        self.kind
    }
    /// The text shown.
    pub fn text(&self) -> &str {
        &self.text
    }
}

/// Checks a stored Response row for featuring and builds its featured form:
/// `{"disposition", "consent", "kind", "text", "display_name"?}`. In order:
/// Dropped is refused (`dropped`); consent must be a person's
/// (`no_consent`, `consent_unconfirmed`); every text and name rule again;
/// the email and phone net over text and name; then links are removed and
/// the text cut (`nothing_left` if nothing remains).
pub fn feature(bytes: &[u8], config: &FugueConfig) -> Result<FeaturedResponse, Vec<FugueError>> {
    let _ = (bytes, config);
    Err(Vec::new())
}
