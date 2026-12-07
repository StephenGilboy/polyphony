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
/// structure problems.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, thiserror::Error)]
#[error("{rule} at {path}{}", display_sample(sample.as_deref()))]
pub struct FugueError {
    /// Where the problem is, as a JSON path from `$`, e.g.
    /// `$.blocks[2].choices[0].label`. Keys that aren't ids are written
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

impl FugueError {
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
    /// The input is not valid UTF-8.
    InvalidUtf8,
    /// The input is nested deeper than `MAX_DEPTH`, or a Text's inline nesting is deeper than `MAX_INLINE_DEPTH`.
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
    /// A list longer than its limit; its items aren't checked.
    TooMany,
    /// A list shorter than its minimum.
    TooFew,
    /// A text longer than its limit.
    TooLong,
    /// An empty text, heading, link text or code span.
    Empty,
    /// A text holding a refused character (Counterpoint's table), or a line break or tab where none is allowed.
    RefusedCharacter,
    /// An id, slug or code language that is not in its one canonical form.
    InvalidId,
    /// A time that is not a real UTC `YYYY-MM-DDTHH:MM:SSZ` from 1970 on.
    InvalidTimestamp,
    /// A content hash that is not 64 lower-case hex characters.
    InvalidHash,
    /// A link that is not an allowed `https` URL.
    InvalidLink,
    /// The same id twice where ids must be unique.
    DuplicateId,
    /// Two Poll choices whose labels are equal after the fold.
    DuplicateLabel,
    /// Text holding an email address (D-51).
    EmailAddress,
    /// Text holding a phone number (D-51).
    PhoneNumber,
    /// Text holding an HTML tag, comment, declaration or character reference outside Code. Refused, never escaped and kept (B16).
    RawHtml,
    /// Text or a link holding a `javascript:`, `vbscript:` or `data:` scheme outside Code.
    ScriptLink,
    /// A line starting with `>`: block quotes are not in the subset.
    BlockQuote,
    /// A line starting with a code fence: use a Code Block.
    CodeFence,
    /// A line indented by four or more spaces outside a list item: use a Code Block.
    IndentedCode,
    /// A line of `-`, `*` or `_` only: thematic breaks are not in the subset.
    ThematicBreak,
    /// A line of `=` or one or two `-` only: write headings with `##`.
    SetextHeading,
    /// A `[label]: …` line: reference links are not in the subset.
    ReferenceDefinition,
    /// A `[^label]` footnote: footnotes are not in the subset.
    Footnote,
    /// A heading of level 1, 5 or more: only `##`, `###` and `####`.
    HeadingLevel,
    /// An indented list marker: lists have one level.
    NestedList,
    /// A run of three or more `*` or `_`, two runs of different marks touching, or emphasis inside emphasis (strong inside strong).
    AmbiguousEmphasis,
    /// An emphasis mark with no closer in the same block, or two emphases crossing.
    UnclosedEmphasis,
    /// A link destination with no closing `)`.
    UnclosedLink,
    /// A link with a title after its URL.
    LinkTitle,
    /// An image (`![…](…)`): images are not in v1 (FU-175).
    ImageNotSupported,
    /// A code span whose content starts or ends with a backtick.
    CodeSpanBacktick,
    /// A Post's `updated` time is before its `published` time.
    UpdatedBeforePublished,
    /// A Note with anything but exactly one Text Block.
    NoteOneTextBlock,
    /// A Post index signed for another environment.
    WrongEnvironment,
    /// A Post the Post index doesn't list.
    NotListed,
    /// A Post version whose SHA-256 is not the one the Post index lists.
    HashMismatch,
    /// A Post version whose slug is not the one the Post index lists.
    SlugMismatch,
    /// A Post version whose revision is not the one the Post index lists.
    RevisionMismatch,
    /// A heading more than one level deeper than the one before it; a Post's
    /// or Note's first heading is level 2, under the page's title (D-121).
    HeadingSkipped,
    /// Link text that is a bare URL or says only "here", "link", "read more"
    /// or the like, which tells a screen-reader user nothing (D-121).
    VagueLinkText,
    /// There were more problems than `MAX_PROBLEMS`.
    TooManyProblems,
}

impl Rule {
    /// The rule's name, as it is serialised.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TooLarge => "too_large",
            Self::InvalidUtf8 => "invalid_utf8",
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
            Self::TooFew => "too_few",
            Self::TooLong => "too_long",
            Self::Empty => "empty",
            Self::RefusedCharacter => "refused_character",
            Self::InvalidId => "invalid_id",
            Self::InvalidTimestamp => "invalid_timestamp",
            Self::InvalidHash => "invalid_hash",
            Self::InvalidLink => "invalid_link",
            Self::DuplicateId => "duplicate_id",
            Self::DuplicateLabel => "duplicate_label",
            Self::EmailAddress => "email_address",
            Self::PhoneNumber => "phone_number",
            Self::RawHtml => "raw_html",
            Self::ScriptLink => "script_link",
            Self::BlockQuote => "block_quote",
            Self::CodeFence => "code_fence",
            Self::IndentedCode => "indented_code",
            Self::ThematicBreak => "thematic_break",
            Self::SetextHeading => "setext_heading",
            Self::ReferenceDefinition => "reference_definition",
            Self::Footnote => "footnote",
            Self::HeadingLevel => "heading_level",
            Self::NestedList => "nested_list",
            Self::AmbiguousEmphasis => "ambiguous_emphasis",
            Self::UnclosedEmphasis => "unclosed_emphasis",
            Self::UnclosedLink => "unclosed_link",
            Self::LinkTitle => "link_title",
            Self::ImageNotSupported => "image_not_supported",
            Self::CodeSpanBacktick => "code_span_backtick",
            Self::UpdatedBeforePublished => "updated_before_published",
            Self::NoteOneTextBlock => "note_one_text_block",
            Self::WrongEnvironment => "wrong_environment",
            Self::NotListed => "not_listed",
            Self::HashMismatch => "hash_mismatch",
            Self::SlugMismatch => "slug_mismatch",
            Self::RevisionMismatch => "revision_mismatch",
            Self::HeadingSkipped => "heading_skipped",
            Self::VagueLinkText => "vague_link_text",
            Self::TooManyProblems => "too_many_problems",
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
    list: Vec<FugueError>,
    seen: usize,
}

impl Problems {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn push(&mut self, e: FugueError) {
        use crate::limits::MAX_PROBLEMS;
        self.seen += 1;
        if self.list.len() + 1 < MAX_PROBLEMS {
            self.list.push(e);
        } else if self.list.len() + 1 == MAX_PROBLEMS {
            self.list.push(FugueError::new("$", Rule::TooManyProblems));
        }
    }

    /// How many problems were pushed, including dropped ones.
    pub(crate) fn seen(&self) -> usize {
        self.seen
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.seen == 0
    }

    pub(crate) fn into_vec(self) -> Vec<FugueError> {
        self.list
    }
}
