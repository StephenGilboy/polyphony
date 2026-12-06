//! What a Motif returns for a Tool call (text content only in v1).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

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
/// (`ok` or `err`).
///
/// The text and message are typed here, not bounded or filtered: they come
/// from a Motif and must be checked before they reach a model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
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
}
