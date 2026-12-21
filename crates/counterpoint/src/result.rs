//! What a Motif returns for a Tool call: text content, an error, or a
//! request for the person's input (CTR-0010).

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Serialize};

use crate::elicitation::{InputRequired, MAX_INPUT_REQUIRED_BYTES, RawInputRequired};
use crate::error::CounterpointError;

/// One piece of a Tool result's content, in MCP's content shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Content {
    /// Plain text: `{"type": "text", "text": ...}`.
    Text {
        /// The text.
        text: String,
    },
}

/// Why a Tool call failed, as the Motif reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ToolErrorCode {
    /// The arguments don't fit the Tool's input schema or meaning.
    InvalidArguments,
    /// The thing asked about doesn't exist.
    NotFound,
    /// The Motif can't answer right now.
    Unavailable,
    /// The Motif failed.
    Internal,
}

/// A Tool result: what a Motif returns for a Tool call, tagged by `kind`
/// (`ok`, `err` or `input_required`).
///
/// The text and message are typed here, not bounded or filtered: they come
/// from a Motif and must be checked before they reach a model. An
/// `input_required` result is checked as it is read (every rule of
/// [`check_input_required`](crate::check_input_required)), so an unchecked
/// form can't be a value of this type.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", try_from = "RawToolResult")]
pub enum ToolResult {
    /// The call succeeded.
    Ok {
        /// What the Tool returned.
        content: Vec<Content>,
    },
    /// The call failed.
    Err {
        /// Why.
        code: ToolErrorCode,
        /// A message for the caller.
        message: String,
    },
    /// The Tool asks the person for a form before it completes; the client
    /// retries the call with the answers and the request state (MCP
    /// 2026-07-28 Multi Round-Trip Requests).
    InputRequired(InputRequired),
}

// A Tool result as it arrives. The doc comment is the exported schema's text.
/// What a Motif returns for a Tool call, tagged by kind: ok, err or input_required.
#[derive(Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
#[schemars(rename = "ToolResult")]
pub(crate) enum RawToolResult {
    /// The call succeeded.
    Ok {
        /// What the Tool returned.
        content: Vec<Content>,
    },
    /// The call failed.
    Err {
        /// Why.
        code: ToolErrorCode,
        /// A message for the caller.
        message: String,
    },
    /// The Tool asks the person for a form before it completes.
    InputRequired(RawInputRequired),
}

impl TryFrom<RawToolResult> for ToolResult {
    type Error = CounterpointError;
    fn try_from(raw: RawToolResult) -> Result<Self, CounterpointError> {
        Ok(match raw {
            RawToolResult::Ok { content } => Self::Ok { content },
            RawToolResult::Err { code, message } => Self::Err { code, message },
            RawToolResult::InputRequired(r) => Self::InputRequired(
                InputRequired::try_from(r).map_err(|why| CounterpointError::InvalidForm { why })?,
            ),
        })
    }
}

impl JsonSchema for ToolResult {
    fn schema_name() -> Cow<'static, str> {
        RawToolResult::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawToolResult::json_schema(generator)
    }
}

impl ToolResult {
    /// Reads a Tool result of any kind from JSON text: of the wire shape
    /// (`MalformedToolResult`, position only) and, for an input-required
    /// result, passing every form rule (`InvalidForm` with a fixed reason,
    /// the whole-result size included). No error carries the text. The
    /// caller bounds the text's length first, as for any Motif answer.
    pub fn from_json(text: &str) -> Result<Self, CounterpointError> {
        let raw: RawToolResult =
            serde_json::from_str(text).map_err(|e| CounterpointError::malformed_tool_result(&e))?;
        Self::try_from(raw)
    }

    /// Reads an input-required Tool result from JSON text: at most
    /// [`MAX_INPUT_REQUIRED_BYTES`] (`InputRequiredTooLarge`, checked before
    /// any parse), of the wire shape (`MalformedToolResult`, position only),
    /// of kind `input_required` (`NotInputRequired`), and passing every form
    /// rule (`InvalidForm` with a fixed reason). No error carries the text.
    pub fn input_required_from_json(text: &str) -> Result<InputRequired, CounterpointError> {
        if text.len() > MAX_INPUT_REQUIRED_BYTES {
            return Err(CounterpointError::InputRequiredTooLarge { len: text.len() });
        }
        match Self::from_json(text)? {
            Self::InputRequired(input) => Ok(input),
            Self::Ok { .. } | Self::Err { .. } => Err(CounterpointError::NotInputRequired),
        }
    }
}
