//! The retried call of an input-required result (CTR-0010, PR 2): the
//! client's `inputResponses` and `requestState` read into a closed shape,
//! an accepted answer checked against the form it answers, and whether a
//! request declared form-mode elicitation at all.
//!
//! What the client sends back is untrusted, in the MCP spec's words too:
//! the request state is attacker-controlled, unrecognised response keys are
//! ignored, and answers are checked against the form. So a key that isn't
//! one of ours, an entry that isn't a form answer (a sampling result, say)
//! and a content key that isn't a field name are dropped, never refused;
//! and [`check_answers`] returns only the fields the form asked, each of
//! its type and within its bounds.

use std::borrow::Cow;
use std::collections::BTreeMap;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::elicitation::{
    FieldName, FormField, FormRequest, InputKey, MAX_FORM_INTEGER, RequestState, is_bidi_control,
};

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

    /// One response from its JSON value: an object with `action` (accept,
    /// decline, cancel) and an optional `content` object; any other shape
    /// is not a form answer (`None`). Content keys that aren't field names
    /// are dropped.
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
        Some(Self { action, content })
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
/// Check against the form the Motif built from its own trusted state (its
/// stored record), never one rebuilt from the retry's data.
pub fn check_answers(form: &FormRequest, response: &ElicitResponse) -> Answers {
    match response.action() {
        ElicitAction::Decline => return Answers::Declined,
        ElicitAction::Cancel => return Answers::Cancelled,
        ElicitAction::Accept => {}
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
