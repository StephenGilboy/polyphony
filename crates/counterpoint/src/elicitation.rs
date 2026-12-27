//! A Motif's input-required result (CTR-0010, FU-090): asking the person in
//! front of the client for a short form before a Tool call completes, as
//! MCP 2026-07-28's Multi Round-Trip Requests and form-mode elicitation.
//!
//! A form is a closed, flat shape: booleans, integers, bounded strings with
//! no format, and titled single choices, each with a title. It may have no
//! fields at all: the person then only says yes or no (FUG-0018; MCP: "To ask
//! only for approval, use `properties: {}`"). Nested data is not
//! representable, and every text a client shows (the message, titles,
//! descriptions, option titles, string defaults) is refused if it holds a
//! link (MCP: servers SHOULD NOT include URLs intended to be clickable in
//! any field of a form), a control character or a bidi control. Every
//! refusal is a [`FormRefusal`], a fixed reason that carries none of the
//! form's text.
//!
//! The request state is opaque here. What makes it safe (integrity, the
//! caller it is bound to, a short expiry, the request it belongs to, single
//! use enforced server-side) is each Motif's job: MCP says servers MUST
//! treat it as attacker-controlled.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value, json};

/// The most characters in a form's message. Sized so a Repertoire approval
/// form holds about four full Lessons (REP-0005).
pub const MAX_FORM_MESSAGE_CHARS: usize = 16_000;
/// The most bytes of an input-required Tool result as JSON text.
pub const MAX_INPUT_REQUIRED_BYTES: usize = 32 * 1024;
/// The most bytes of a request state.
pub const MAX_REQUEST_STATE_BYTES: usize = 512;
/// The most fields in one form.
pub const MAX_FORM_FIELDS: usize = 32;
/// The most options in one choice field.
pub const MAX_FORM_OPTIONS: usize = 20;
/// The most forms one input-required result asks for.
pub const MAX_INPUT_REQUESTS: usize = 4;
/// The most characters in a field's or an option's title.
pub const MAX_FORM_TITLE_CHARS: usize = 80;
/// The most characters in a field's description.
pub const MAX_FORM_DESCRIPTION_CHARS: usize = 300;
/// The longest `max_length` a string field may set, in characters.
pub const MAX_FORM_STRING_CHARS: usize = 2_000;
/// The largest integer a form may name (a bound, a default, an answer):
/// 2^53 - 1, so a number means the same in Rust and in JavaScript.
pub const MAX_FORM_INTEGER: i64 = 9_007_199_254_740_991;

/// Why a form or a request state was refused: a fixed reason, never any of
/// the form's text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FormRefusal {
    /// The result asks for no form, or for more than [`MAX_INPUT_REQUESTS`].
    RequestCount,
    /// A form's key, a field's name or an option's value is not 1 to 32
    /// characters of `a-z`, `0-9` and `_`, starting with a letter.
    BadName,
    /// A form's message is empty or only whitespace.
    EmptyMessage,
    /// A form's message is over [`MAX_FORM_MESSAGE_CHARS`] characters.
    MessageTooLong,
    /// A form has more than [`MAX_FORM_FIELDS`] fields.
    FieldCount,
    /// A title is empty, only whitespace or over [`MAX_FORM_TITLE_CHARS`].
    BadTitle,
    /// A description is over [`MAX_FORM_DESCRIPTION_CHARS`] characters.
    DescriptionTooLong,
    /// Text holds a link: `://`, or `www.` or a URL scheme at the start of a
    /// word.
    Link,
    /// Text holds a control character (other than a newline, carriage
    /// return or tab) or a bidi control.
    ControlCharacter,
    /// A string field's lengths are out of order or out of range.
    StringBounds,
    /// An integer field's bounds are out of order or past
    /// [`MAX_FORM_INTEGER`].
    IntegerBounds,
    /// A default is outside its field's bounds or lengths.
    DefaultOutOfRange,
    /// A choice field has no option, or more than [`MAX_FORM_OPTIONS`].
    OptionCount,
    /// A choice field lists the same value twice.
    DuplicateOption,
    /// A choice field's default is not one of its options.
    DefaultNotAnOption,
    /// `required` names a field the form doesn't have.
    UnknownRequired,
    /// The request state is empty, over [`MAX_REQUEST_STATE_BYTES`], or not
    /// printable ASCII.
    BadRequestState,
    /// The result as JSON is over [`MAX_INPUT_REQUIRED_BYTES`].
    TooLarge,
}

impl fmt::Display for FormRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self, f)
    }
}

// ------------------------------------------------------------- names

/// Whether `s` is a form name: 1 to 32 of `a-z`, `0-9`, `_`, starting with
/// a letter.
fn is_name(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 32
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

macro_rules! form_name {
    ($(#[$doc:meta])* $name:ident) => {
        $(#[$doc])*
        #[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
        #[serde(transparent)]
        pub struct $name(String);

        impl $name {
            /// The name as text.
            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl TryFrom<&str> for $name {
            type Error = FormRefusal;
            fn try_from(s: &str) -> Result<Self, FormRefusal> {
                if is_name(s) { Ok(Self(s.to_owned())) } else { Err(FormRefusal::BadName) }
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }
    };
}

form_name!(
    /// The key of one form in an input-required result (MCP's
    /// `inputRequests` key), chosen by the Motif.
    InputKey
);
form_name!(
    /// A field's name in a form, or a choice option's value.
    FieldName
);

/// The opaque text the client returns unchanged on the retried call: 1 to
/// [`MAX_REQUEST_STATE_BYTES`] bytes of printable ASCII (`!` to `~`).
///
/// Counterpoint checks its shape only. MCP: servers MUST treat it as
/// attacker-controlled; if it drives anything, the Motif protects its
/// integrity, binds it to the caller (Subject, Grant), gives it a short
/// expiry and the request it belongs to, and enforces single use on its own
/// side.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct RequestState(String);

impl RequestState {
    /// The request state as text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<&str> for RequestState {
    type Error = FormRefusal;
    fn try_from(s: &str) -> Result<Self, FormRefusal> {
        let ok = !s.is_empty()
            && s.len() <= MAX_REQUEST_STATE_BYTES
            && s.bytes().all(|b| (0x21..=0x7e).contains(&b));
        if ok {
            Ok(Self(s.to_owned()))
        } else {
            Err(FormRefusal::BadRequestState)
        }
    }
}

// -------------------------------------------------------------- text

/// The URL schemes refused at the start of a word when something other than
/// whitespace follows the colon.
const SCHEMES: [&str; 5] = ["mailto:", "javascript:", "data:", "file:", "tel:"];

/// Whether `c` is a bidi control (embeddings, overrides, isolates).
fn is_bidi_control(c: char) -> bool {
    matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// Whether the character before a position ends a word there: the text's
/// start, or anything but ASCII letters, digits, `+`, `.` and `-`.
fn starts_token(prev: Option<char>) -> bool {
    !prev.is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

/// Whether `rest` starts with `prefix`, ASCII case-insensitively.
fn starts_with_ignore_case(rest: &str, prefix: &str) -> bool {
    rest.len() >= prefix.len()
        && rest.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// Checks text a client shows: no control character but `\n`, `\r` and
/// `\t`, no bidi control, and no link: `://` anywhere, or at the start of a
/// word (start of text, or after anything but ASCII letters, digits, `+`,
/// `.`, `-`) either `www.` or one of `mailto:`, `javascript:`, `data:`,
/// `file:`, `tel:` (ASCII case-insensitive) followed by something other
/// than whitespace. So "Check the data: it was stale." passes and
/// `data:text/html` does not.
///
/// ```
/// use counterpoint::{FormRefusal, check_form_text};
///
/// assert_eq!(check_form_text("metadata: x, profile: y"), Ok(()));
/// assert_eq!(check_form_text("see (www.example.com)"), Err(FormRefusal::Link));
/// assert_eq!(check_form_text("x data:text/html"), Err(FormRefusal::Link));
/// ```
pub fn check_form_text(text: &str) -> Result<(), FormRefusal> {
    if text
        .chars()
        .any(|c| (c.is_control() && !matches!(c, '\n' | '\r' | '\t')) || is_bidi_control(c))
    {
        return Err(FormRefusal::ControlCharacter);
    }
    if text.contains("://") {
        return Err(FormRefusal::Link);
    }
    let mut prev = None;
    for (i, c) in text.char_indices() {
        if starts_token(prev) && c.is_ascii_alphabetic() {
            let rest = &text[i..];
            if starts_with_ignore_case(rest, "www.") {
                return Err(FormRefusal::Link);
            }
            for scheme in SCHEMES {
                if starts_with_ignore_case(rest, scheme)
                    && rest[scheme.len()..]
                        .chars()
                        .next()
                        .is_some_and(|n| !n.is_whitespace())
                {
                    return Err(FormRefusal::Link);
                }
            }
        }
        prev = Some(c);
    }
    Ok(())
}

fn check_title(title: &str) -> Result<(), FormRefusal> {
    if title.trim().is_empty() || title.chars().count() > MAX_FORM_TITLE_CHARS {
        return Err(FormRefusal::BadTitle);
    }
    check_form_text(title)
}

fn check_description(description: Option<&str>) -> Result<(), FormRefusal> {
    match description {
        None => Ok(()),
        Some(d) if d.chars().count() > MAX_FORM_DESCRIPTION_CHARS => {
            Err(FormRefusal::DescriptionTooLong)
        }
        Some(d) => check_form_text(d),
    }
}

fn safe(n: i64) -> bool {
    (-MAX_FORM_INTEGER..=MAX_FORM_INTEGER).contains(&n)
}

// ------------------------------------------------------------- types

/// One option of a choice field: the value the answer carries and the title
/// the person sees.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChoiceOption {
    value: FieldName,
    title: String,
}

impl ChoiceOption {
    /// The value an answer carries.
    pub fn value(&self) -> &FieldName {
        &self.value
    }
    /// The title the person sees.
    pub fn title(&self) -> &str {
        &self.title
    }
}

/// One field of a form. Every kind has a title and may have a description
/// and a default; a client pre-fills a default but the person may change
/// it, and an optional field left out has no value (never its default).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FormField {
    /// Yes or no.
    Boolean {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        /// The pre-filled value, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        default: Option<bool>,
    },
    /// A whole number within optional bounds, each within
    /// [`MAX_FORM_INTEGER`].
    Integer {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        /// The smallest value, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        minimum: Option<i64>,
        /// The largest value, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        maximum: Option<i64>,
        /// The pre-filled value, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        default: Option<i64>,
    },
    /// Free text of at most `max_length` characters, with no format.
    String {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        /// The most characters, 1 to [`MAX_FORM_STRING_CHARS`].
        max_length: usize,
        /// The fewest characters, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        min_length: Option<usize>,
        /// The pre-filled text, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        default: Option<String>,
    },
    /// One of a list of titled options.
    Choice {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        description: Option<String>,
        /// The options, 1 to [`MAX_FORM_OPTIONS`], values unique.
        options: Vec<ChoiceOption>,
        /// The pre-selected value, if any: one of the options.
        #[serde(skip_serializing_if = "Option::is_none")]
        default: Option<FieldName>,
    },
}

/// One form: the message the person reads, its fields and which of them
/// the person must fill in. With no fields it asks for a plain yes or no.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FormRequest {
    message: String,
    fields: BTreeMap<FieldName, FormField>,
    required: BTreeSet<FieldName>,
}

impl FormRequest {
    /// Reads one form from its wire shape (a `FormRequest` as in an
    /// input-required result), through every form rule: `InvalidForm` with
    /// a fixed reason, or `MalformedToolResult` (position only) for text
    /// that isn't the shape. For a Motif checking answers against the form
    /// it built from its own state (CTR-0010 PR 2).
    pub fn from_json(text: &str) -> Result<Self, crate::CounterpointError> {
        let raw: RawFormRequest = serde_json::from_str(text)
            .map_err(|e| crate::CounterpointError::malformed_tool_result(&e))?;
        form(raw).map_err(|why| crate::CounterpointError::InvalidForm { why })
    }
    /// The message the person reads.
    pub fn message(&self) -> &str {
        &self.message
    }
    /// The fields, by name.
    pub fn fields(&self) -> &BTreeMap<FieldName, FormField> {
        &self.fields
    }
    /// The fields the person must fill in.
    pub fn required(&self) -> &BTreeSet<FieldName> {
        &self.required
    }
}

/// A checked input-required answer: the forms, by key, and the request
/// state. A value of this type always passed [`check_input_required`]'s
/// rules; it is made only from its wire shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InputRequired {
    requests: BTreeMap<InputKey, FormRequest>,
    request_state: RequestState,
}

impl InputRequired {
    /// The forms, by key.
    pub fn requests(&self) -> &BTreeMap<InputKey, FormRequest> {
        &self.requests
    }
    /// The request state the client returns on the retried call.
    pub fn request_state(&self) -> &RequestState {
        &self.request_state
    }
}

// ---------------------------------------------------------- the wire

// The wire shapes. Their doc comments are the exported schema's text.

/// One option of a choice field.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ChoiceOption")]
pub(crate) struct RawChoiceOption {
    /// The value an answer carries: 1 to 32 of a-z, 0-9, _, starting with a letter.
    value: String,
    /// The title the person sees.
    title: String,
}

/// One field of a form: a boolean, an integer, a string with no format, or a titled single choice.
#[derive(Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
#[schemars(rename = "FormField")]
pub(crate) enum RawFormField {
    /// Yes or no.
    Boolean {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(default)]
        description: Option<String>,
        /// The pre-filled value, if any.
        #[serde(default)]
        default: Option<bool>,
    },
    /// A whole number within optional bounds, each within 2^53 - 1.
    Integer {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(default)]
        description: Option<String>,
        /// The smallest value, if any.
        #[serde(default)]
        minimum: Option<i64>,
        /// The largest value, if any.
        #[serde(default)]
        maximum: Option<i64>,
        /// The pre-filled value, if any.
        #[serde(default)]
        default: Option<i64>,
    },
    /// Free text of at most max_length characters, with no format.
    String {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(default)]
        description: Option<String>,
        /// The most characters.
        max_length: usize,
        /// The fewest characters, if any.
        #[serde(default)]
        min_length: Option<usize>,
        /// The pre-filled text, if any.
        #[serde(default)]
        default: Option<String>,
    },
    /// One of a list of titled options.
    Choice {
        /// What the person sees.
        title: String,
        /// More words, if any.
        #[serde(default)]
        description: Option<String>,
        /// The options.
        options: Vec<RawChoiceOption>,
        /// The pre-selected value, if any.
        #[serde(default)]
        default: Option<String>,
    },
}

/// One form: the message, the fields by name, and the names the person must fill in.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "FormRequest")]
pub(crate) struct RawFormRequest {
    /// What the person reads.
    message: String,
    /// The fields, by name (no name twice). None asks for a plain yes or no.
    #[serde(deserialize_with = "crate::panels::unique::unique_map")]
    fields: BTreeMap<String, RawFormField>,
    /// The fields the person must fill in.
    #[serde(default)]
    required: Vec<String>,
}

/// A Motif's input-required answer: the forms, by key, and the opaque request state.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "InputRequired")]
pub(crate) struct RawInputRequired {
    /// The forms, by key (1 to 4, no key twice).
    #[serde(deserialize_with = "crate::panels::unique::unique_map")]
    requests: BTreeMap<String, RawFormRequest>,
    /// Opaque printable ASCII the client returns unchanged on the retried call.
    request_state: String,
}

fn field(raw: RawFormField) -> Result<FormField, FormRefusal> {
    Ok(match raw {
        RawFormField::Boolean {
            title,
            description,
            default,
        } => {
            check_title(&title)?;
            check_description(description.as_deref())?;
            FormField::Boolean {
                title,
                description,
                default,
            }
        }
        RawFormField::Integer {
            title,
            description,
            minimum,
            maximum,
            default,
        } => {
            check_title(&title)?;
            check_description(description.as_deref())?;
            if !minimum.is_none_or(safe) || !maximum.is_none_or(safe) {
                return Err(FormRefusal::IntegerBounds);
            }
            if let (Some(lo), Some(hi)) = (minimum, maximum)
                && lo > hi
            {
                return Err(FormRefusal::IntegerBounds);
            }
            if let Some(d) = default
                && (!safe(d)
                    || minimum.is_some_and(|lo| d < lo)
                    || maximum.is_some_and(|hi| d > hi))
            {
                return Err(FormRefusal::DefaultOutOfRange);
            }
            FormField::Integer {
                title,
                description,
                minimum,
                maximum,
                default,
            }
        }
        RawFormField::String {
            title,
            description,
            max_length,
            min_length,
            default,
        } => {
            check_title(&title)?;
            check_description(description.as_deref())?;
            if max_length == 0
                || max_length > MAX_FORM_STRING_CHARS
                || min_length.is_some_and(|m| m > max_length)
            {
                return Err(FormRefusal::StringBounds);
            }
            if let Some(d) = &default {
                let n = d.chars().count();
                if n > max_length || min_length.is_some_and(|m| n < m) {
                    return Err(FormRefusal::DefaultOutOfRange);
                }
                check_form_text(d)?;
            }
            FormField::String {
                title,
                description,
                max_length,
                min_length,
                default,
            }
        }
        RawFormField::Choice {
            title,
            description,
            options,
            default,
        } => {
            check_title(&title)?;
            check_description(description.as_deref())?;
            if options.is_empty() || options.len() > MAX_FORM_OPTIONS {
                return Err(FormRefusal::OptionCount);
            }
            let mut seen = BTreeSet::new();
            let mut checked = Vec::with_capacity(options.len());
            for o in options {
                let value = FieldName::try_from(o.value.as_str())?;
                check_title(&o.title)?;
                if !seen.insert(value.clone()) {
                    return Err(FormRefusal::DuplicateOption);
                }
                checked.push(ChoiceOption {
                    value,
                    title: o.title,
                });
            }
            let default = match default {
                None => None,
                Some(d) => {
                    let d = FieldName::try_from(d.as_str())
                        .map_err(|_| FormRefusal::DefaultNotAnOption)?;
                    if !seen.contains(&d) {
                        return Err(FormRefusal::DefaultNotAnOption);
                    }
                    Some(d)
                }
            };
            FormField::Choice {
                title,
                description,
                options: checked,
                default,
            }
        }
    })
}

fn form(raw: RawFormRequest) -> Result<FormRequest, FormRefusal> {
    if raw.message.trim().is_empty() {
        return Err(FormRefusal::EmptyMessage);
    }
    if raw.message.chars().count() > MAX_FORM_MESSAGE_CHARS {
        return Err(FormRefusal::MessageTooLong);
    }
    check_form_text(&raw.message)?;
    if raw.fields.len() > MAX_FORM_FIELDS {
        return Err(FormRefusal::FieldCount);
    }
    let mut fields = BTreeMap::new();
    for (name, f) in raw.fields {
        fields.insert(FieldName::try_from(name.as_str())?, field(f)?);
    }
    let mut required = BTreeSet::new();
    for name in raw.required {
        let name = FieldName::try_from(name.as_str()).map_err(|_| FormRefusal::UnknownRequired)?;
        if !fields.contains_key(&name) {
            return Err(FormRefusal::UnknownRequired);
        }
        required.insert(name);
    }
    Ok(FormRequest {
        message: raw.message,
        fields,
        required,
    })
}

impl TryFrom<RawInputRequired> for InputRequired {
    type Error = FormRefusal;
    fn try_from(raw: RawInputRequired) -> Result<Self, FormRefusal> {
        if raw.requests.is_empty() || raw.requests.len() > MAX_INPUT_REQUESTS {
            return Err(FormRefusal::RequestCount);
        }
        let mut requests = BTreeMap::new();
        for (key, r) in raw.requests {
            requests.insert(InputKey::try_from(key.as_str())?, form(r)?);
        }
        let checked = Self {
            requests,
            request_state: RequestState::try_from(raw.request_state.as_str())?,
        };
        check_input_required(&checked)?;
        Ok(checked)
    }
}

impl JsonSchema for FormRequest {
    fn schema_name() -> Cow<'static, str> {
        RawFormRequest::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawFormRequest::json_schema(generator)
    }
}

impl JsonSchema for InputRequired {
    fn schema_name() -> Cow<'static, str> {
        RawInputRequired::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawInputRequired::json_schema(generator)
    }
}

/// Checks a whole input-required answer's size: as a Tool result's JSON
/// text (`{"kind":"input_required",...}`) it is at most
/// [`MAX_INPUT_REQUIRED_BYTES`]. Every other rule holds by construction: an
/// [`InputRequired`] is made only from its wire shape, through every check
/// in this module.
pub fn check_input_required(input: &InputRequired) -> Result<(), FormRefusal> {
    #[derive(Serialize)]
    struct Tagged<'a> {
        kind: &'static str,
        #[serde(flatten)]
        input: &'a InputRequired,
    }
    let len = serde_json::to_vec(&Tagged {
        kind: "input_required",
        input,
    })
    .map_or(usize::MAX, |v| v.len());
    if len > MAX_INPUT_REQUIRED_BYTES {
        Err(FormRefusal::TooLarge)
    } else {
        Ok(())
    }
}

// --------------------------------------------------------- MCP shape

fn put_text(schema: &mut Map<String, Value>, title: &str, description: Option<&str>) {
    schema.insert("title".into(), title.into());
    if let Some(d) = description {
        schema.insert("description".into(), d.into());
    }
}

fn mcp_field(f: &FormField) -> Value {
    let mut s = Map::new();
    match f {
        FormField::Boolean {
            title,
            description,
            default,
        } => {
            s.insert("type".into(), "boolean".into());
            put_text(&mut s, title, description.as_deref());
            if let Some(d) = default {
                s.insert("default".into(), (*d).into());
            }
        }
        FormField::Integer {
            title,
            description,
            minimum,
            maximum,
            default,
        } => {
            s.insert("type".into(), "integer".into());
            put_text(&mut s, title, description.as_deref());
            for (k, v) in [
                ("minimum", minimum),
                ("maximum", maximum),
                ("default", default),
            ] {
                if let Some(v) = v {
                    s.insert(k.into(), (*v).into());
                }
            }
        }
        FormField::String {
            title,
            description,
            max_length,
            min_length,
            default,
        } => {
            s.insert("type".into(), "string".into());
            put_text(&mut s, title, description.as_deref());
            s.insert("maxLength".into(), (*max_length).into());
            if let Some(m) = min_length {
                s.insert("minLength".into(), (*m).into());
            }
            if let Some(d) = default {
                s.insert("default".into(), d.as_str().into());
            }
        }
        FormField::Choice {
            title,
            description,
            options,
            default,
        } => {
            s.insert("type".into(), "string".into());
            put_text(&mut s, title, description.as_deref());
            let one_of = options
                .iter()
                .map(|o| json!({"const": o.value.as_str(), "title": o.title}))
                .collect::<Vec<_>>();
            s.insert("oneOf".into(), Value::Array(one_of));
            if let Some(d) = default {
                s.insert("default".into(), d.as_str().into());
            }
        }
    }
    Value::Object(s)
}

/// A checked input-required answer as MCP 2026-07-28's `InputRequiredResult`
/// body: `resultType` `input_required`, one form-mode `elicitation/create`
/// per form under `inputRequests`, and the `requestState`. A choice is a
/// string with titled `oneOf` options; a string field carries `maxLength`
/// (and `minLength`); `required` is left out when empty. Cadence (CAD-0012)
/// returns this inside its envelope, so it never assembles a schema itself.
pub fn mcp_input_required(input: &InputRequired) -> Value {
    let requests = input
        .requests
        .iter()
        .map(|(key, f)| {
            let properties = f
                .fields
                .iter()
                .map(|(name, field)| (name.as_str().to_owned(), mcp_field(field)))
                .collect::<Map<_, _>>();
            let mut schema = Map::new();
            schema.insert("type".into(), "object".into());
            schema.insert("properties".into(), Value::Object(properties));
            if !f.required.is_empty() {
                let required = f.required.iter().map(|n| Value::from(n.as_str()));
                schema.insert("required".into(), Value::Array(required.collect()));
            }
            let request = json!({
                "method": "elicitation/create",
                "params": {
                    "mode": "form",
                    "message": f.message,
                    "requestedSchema": Value::Object(schema),
                },
            });
            (key.as_str().to_owned(), request)
        })
        .collect::<Map<_, _>>();
    json!({
        "resultType": "input_required",
        "inputRequests": Value::Object(requests),
        "requestState": input.request_state.as_str(),
    })
}

// ------------------------------------------------- the retried call
//
// The retried call of an input-required result (CTR-0010, PR 2): the
// client's `inputResponses` and `requestState` read into a closed shape,
// an accepted answer checked against the form it answers, and whether a
// request declared form-mode elicitation at all.
//
// What the client sends back is untrusted, in the MCP spec's words too:
// the request state is attacker-controlled, unrecognised response keys are
// ignored, and answers are checked against the form. So a key that isn't
// one of ours, an entry that isn't a form answer (a sampling result, say)
// and a content key that isn't a field name are dropped, never refused;
// and [`check_answers`] returns only the fields the form asked, each of
// its type and within its bounds.

/// The most bytes of a retried call's `inputResponses` as JSON text, and of
/// one response or a request's `_meta` handed to the binding. Read as text
/// so it is refused before any entry is parsed.
pub const MAX_RETRY_BYTES: usize = 8 * 1024;

/// Why a retried call's input was refused: a fixed reason, never its text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RetryRefusal {
    /// The request state is empty, over its limit or not printable ASCII.
    BadRequestState,
    /// The responses aren't JSON.
    NotJson,
    /// The responses (or one response handed to the binding) aren't a JSON
    /// object of the answer shape.
    NotObject,
}

impl std::fmt::Display for RetryRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        std::fmt::Debug::fmt(self, f)
    }
}

/// What the person did with a form.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ElicitAction {
    /// Submitted the form.
    Accept,
    /// Said no.
    Decline,
    /// Closed it without choosing.
    Cancel,
}

/// One answered value as the client sent it. A JSON value of another type
/// (`null`, a number that isn't a whole number in range, such as `3.0`, an
/// array, an object) is kept as `Unusable`, so a field of the form it
/// answers is `Invalid`, never dropped as if unanswered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum AnswerValue {
    /// A boolean.
    Bool(bool),
    /// A whole number.
    Integer(i64),
    /// Text.
    Text(String),
    /// Any other JSON value (written as `null`).
    Unusable,
}

impl AnswerValue {
    fn of(v: &Value) -> Self {
        match v {
            Value::Bool(b) => Self::Bool(*b),
            Value::Number(n) => n.as_i64().map_or(Self::Unusable, Self::Integer),
            Value::String(s) => Self::Text(s.clone()),
            _ => Self::Unusable,
        }
    }
}

impl<'de> Deserialize<'de> for AnswerValue {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Value::deserialize(d).map(|v| Self::of(&v))
    }
}

impl JsonSchema for AnswerValue {
    fn schema_name() -> Cow<'static, str> {
        "AnswerValue".into()
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "One answered value: a boolean, a whole number or text; null stands for any other JSON value, which makes the field Invalid.",
            "type": ["boolean", "integer", "string", "null"]
        })
    }
}

/// The person's answer to one form: what they did and, on accept, the
/// values by field name (absent on decline and cancel, as the spec says it
/// typically is).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ElicitResponse {
    action: ElicitAction,
    content: BTreeMap<FieldName, AnswerValue>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    other_keys: bool,
}

impl ElicitResponse {
    /// What the person did.
    pub fn action(&self) -> ElicitAction {
        self.action
    }
    /// The values sent, by field name (field names only; others dropped).
    pub fn content(&self) -> &BTreeMap<FieldName, AnswerValue> {
        &self.content
    }
    /// Whether the content also held a key that isn't a field name. The key
    /// and its value are dropped; that there was one is kept, because an
    /// accept of a form with no fields may hold nothing at all.
    pub fn other_keys(&self) -> bool {
        self.other_keys
    }

    /// One response from its JSON value: an object with `action` (accept,
    /// decline, cancel) and an optional `content` object; any other shape
    /// is not a form answer (`None`). Content keys that aren't field names
    /// are dropped, and `other_keys` says so. A response read before keeps
    /// it; a client that sends it itself only makes its own answer stricter.
    fn of(v: &Value) -> Option<Self> {
        let o = v.as_object()?;
        let action = match o.get("action")?.as_str()? {
            "accept" => ElicitAction::Accept,
            "decline" => ElicitAction::Decline,
            "cancel" => ElicitAction::Cancel,
            _ => return None,
        };
        let content = match o.get("content") {
            None | Some(Value::Null) => BTreeMap::new(),
            Some(Value::Object(c)) => c
                .iter()
                .filter_map(|(k, v)| {
                    FieldName::try_from(k.as_str())
                        .ok()
                        .map(|k| (k, AnswerValue::of(v)))
                })
                .collect(),
            Some(_) => return None,
        };
        let other_keys = o.get("other_keys") == Some(&Value::Bool(true))
            || o.get("content")
                .and_then(Value::as_object)
                .is_some_and(|c| c.len() > content.len());
        Some(Self {
            action,
            content,
            other_keys,
        })
    }

    /// One response from JSON text (as the binding receives it back): at
    /// most [`MAX_RETRY_BYTES`] (`RetryTooLarge`), else `InvalidRetry`.
    pub fn from_json(text: &str) -> Result<Self, crate::CounterpointError> {
        if text.len() > MAX_RETRY_BYTES {
            return Err(crate::CounterpointError::RetryTooLarge { len: text.len() });
        }
        let v: Value = serde_json::from_str(text).map_err(|_| retry(RetryRefusal::NotJson))?;
        Self::of(&v).ok_or(retry(RetryRefusal::NotObject))
    }
}

/// The wire shape of one response, for the exported schema.
#[derive(JsonSchema)]
#[schemars(rename = "ElicitResponse")]
#[allow(dead_code)]
struct RawElicitResponse {
    /// What the person did.
    action: ElicitAction,
    /// The values sent, by field name.
    content: BTreeMap<String, AnswerValue>,
    /// True when the content also held a key that isn't a field name, dropped here.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    other_keys: bool,
}

impl JsonSchema for ElicitResponse {
    fn schema_name() -> Cow<'static, str> {
        RawElicitResponse::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawElicitResponse::json_schema(generator)
    }
}

/// A retried call's input, read: the request state (shape checked only:
/// the Motif checks what it means) and the form answers by key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RetryInput {
    request_state: RequestState,
    responses: BTreeMap<InputKey, ElicitResponse>,
}

impl RetryInput {
    /// The request state the client sent back. Attacker-controlled: the
    /// Motif finds its own record by it and checks the caller, expiry and
    /// single use there.
    pub fn request_state(&self) -> &RequestState {
        &self.request_state
    }
    /// The form answers, by key (only keys of the input-key shape whose
    /// value is a form answer).
    pub fn responses(&self) -> &BTreeMap<InputKey, ElicitResponse> {
        &self.responses
    }
}

/// The wire shape of a read retry, for the exported schema.
#[derive(JsonSchema)]
#[schemars(rename = "RetryInput")]
#[allow(dead_code)]
struct RawRetryInput {
    /// The request state the client sent back.
    request_state: String,
    /// The form answers, by key.
    responses: BTreeMap<String, RawElicitResponse>,
}

impl JsonSchema for RetryInput {
    fn schema_name() -> Cow<'static, str> {
        RawRetryInput::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawRetryInput::json_schema(generator)
    }
}

fn retry(why: RetryRefusal) -> crate::CounterpointError {
    crate::CounterpointError::InvalidRetry { why }
}

/// Reads a retried call's `requestState` and `inputResponses` (the latter
/// as the JSON text it arrived in). The text is at most
/// [`MAX_RETRY_BYTES`] (`RetryTooLarge`, before any parse), a JSON object
/// (`InvalidRetry`), and the request state of its shape (`InvalidRetry`
/// `bad_request_state`). Entries whose key isn't an input key, or whose
/// value isn't a form answer, are dropped, as the spec asks.
///
/// ```
/// use counterpoint::{ElicitAction, read_retry};
///
/// let r = read_retry("req-1", r#"{"confirm":{"action":"decline"},"llm":{"role":"assistant"}}"#).unwrap();
/// assert_eq!(r.responses().len(), 1);
/// assert_eq!(r.responses().values().next().unwrap().action(), ElicitAction::Decline);
/// ```
pub fn read_retry(
    request_state: &str,
    input_responses: &str,
) -> Result<RetryInput, crate::CounterpointError> {
    if input_responses.len() > MAX_RETRY_BYTES {
        return Err(crate::CounterpointError::RetryTooLarge {
            len: input_responses.len(),
        });
    }
    let request_state =
        RequestState::try_from(request_state).map_err(|_| retry(RetryRefusal::BadRequestState))?;
    let v: Value =
        serde_json::from_str(input_responses).map_err(|_| retry(RetryRefusal::NotJson))?;
    let o: &Map<String, Value> = v.as_object().ok_or(retry(RetryRefusal::NotObject))?;
    let responses = o
        .iter()
        .filter_map(|(k, v)| Some((InputKey::try_from(k.as_str()).ok()?, ElicitResponse::of(v)?)))
        .collect();
    Ok(RetryInput {
        request_state,
        responses,
    })
}

/// An answer checked against its form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum Answers {
    /// Accepted: the form's fields that were answered, each of its type and
    /// within its bounds. Nothing the form didn't ask; an optional field
    /// left out is absent (never its default).
    Accepted {
        /// The values, by field name.
        values: BTreeMap<String, AnswerValue>,
    },
    /// The person declined.
    Declined,
    /// The person closed the form.
    Cancelled,
    /// Accepted, but required fields are absent: ask again.
    Missing {
        /// The absent required fields, in name order.
        fields: Vec<String>,
    },
    /// Accepted, but values are of the wrong type or outside their bounds.
    Invalid {
        /// The fields at fault, in name order.
        fields: Vec<String>,
    },
}

fn text_ok(s: &str, min: usize, max: usize) -> bool {
    let n = s.chars().count();
    n >= min
        && n <= max
        && !s
            .chars()
            .any(|c| (c.is_control() && !matches!(c, '\n' | '\r' | '\t')) || is_bidi_control(c))
}

fn value_ok(field: &FormField, v: &AnswerValue) -> bool {
    match (field, v) {
        (FormField::Boolean { .. }, AnswerValue::Bool(_)) => true,
        (
            FormField::Integer {
                minimum, maximum, ..
            },
            AnswerValue::Integer(n),
        ) => {
            (-MAX_FORM_INTEGER..=MAX_FORM_INTEGER).contains(n)
                && minimum.is_none_or(|m| *n >= m)
                && maximum.is_none_or(|m| *n <= m)
        }
        (
            FormField::String {
                max_length,
                min_length,
                ..
            },
            AnswerValue::Text(s),
        ) => text_ok(s, min_length.unwrap_or(0), *max_length),
        (FormField::Choice { options, .. }, AnswerValue::Text(s)) => {
            options.iter().any(|o| o.value().as_str() == s)
        }
        _ => false,
    }
}

/// Checks one form's answer against that form. Decline and cancel are
/// their own outcomes (any content ignored). On accept: a field the form
/// didn't ask is dropped and never returned; a value of the wrong type
/// (`3.0` for an integer included), a choice outside the options, a string
/// outside its lengths or holding a control or bidi character, or an
/// integer outside its bounds or past +-(2^53 - 1) makes the answer
/// `Invalid`; otherwise an absent required field makes it `Missing` (the
/// Motif asks again); otherwise `Accepted` with exactly the answered
/// fields.
///
/// A form with no fields asked for a plain yes, so an accept is `Accepted`
/// (with no values) only when it holds nothing; any value, under any key,
/// makes it `Invalid`, since it answers something else than what was asked.
/// `fields` names only the keys that a field could have.
///
/// Check against the form the Motif built from its own trusted state (its
/// stored record), never one rebuilt from the retry's data.
pub fn check_answers(form: &FormRequest, response: &ElicitResponse) -> Answers {
    match response.action() {
        ElicitAction::Decline => return Answers::Declined,
        ElicitAction::Cancel => return Answers::Cancelled,
        ElicitAction::Accept => {}
    }
    if form.fields().is_empty() && (!response.content().is_empty() || response.other_keys()) {
        let fields = response.content().keys().map(|n| n.as_str().to_owned());
        return Answers::Invalid {
            fields: fields.collect(),
        };
    }
    let mut values = BTreeMap::new();
    let mut invalid = Vec::new();
    let mut missing = Vec::new();
    for (name, field) in form.fields() {
        match response.content().get(name) {
            Some(v) if value_ok(field, v) => {
                values.insert(name.as_str().to_owned(), v.clone());
            }
            Some(_) => invalid.push(name.as_str().to_owned()),
            None if form.required().contains(name) => missing.push(name.as_str().to_owned()),
            None => {}
        }
    }
    if !invalid.is_empty() {
        Answers::Invalid { fields: invalid }
    } else if !missing.is_empty() {
        Answers::Missing { fields: missing }
    } else {
        Answers::Accepted { values }
    }
}

/// Whether a request's `_meta` declares form-mode elicitation: its
/// `io.modelcontextprotocol/clientCapabilities` object's `elicitation` is
/// an object that is empty (form mode, by the spec) or has a `form` object.
/// `{"url":{}}` alone, absent, or any other type means not.
///
/// ```
/// use counterpoint::form_elicitation_declared;
/// use serde_json::json;
///
/// let caps = |e| json!({"io.modelcontextprotocol/clientCapabilities": {"elicitation": e}});
/// assert!(form_elicitation_declared(&caps(json!({}))));
/// assert!(form_elicitation_declared(&caps(json!({"form": {}, "url": {}}))));
/// assert!(!form_elicitation_declared(&caps(json!({"url": {}}))));
/// assert!(!form_elicitation_declared(&json!({})));
/// ```
pub fn form_elicitation_declared(meta: &Value) -> bool {
    let Some(e) = meta
        .get("io.modelcontextprotocol/clientCapabilities")
        .and_then(Value::as_object)
        .and_then(|c| c.get("elicitation"))
        .and_then(Value::as_object)
    else {
        return false;
    };
    e.is_empty() || e.get("form").is_some_and(Value::is_object)
}
