//! Why a Counterpoint value was refused.

use crate::ids::{MotifId, ToolName};
use crate::scope::Scope;

/// The most characters of a refused name an error echoes back.
pub const MAX_ECHO_CHARS: usize = 64;

/// Why a value was refused. Every check in Counterpoint reports one of these.
///
/// Errors echo input only for names we choose (Motif ids, Tool names,
/// Verbs, Scopes, key ids, Contract versions), cut to the first
/// [`MAX_ECHO_CHARS`] characters and shown with Rust's debug escaping, so a
/// newline or terminal escape in the input appears escaped. Opaque ids
/// (Subject, Grant, request), descriptions and input schemas are never echoed:
/// a token or a slice of one must not reach a log.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum CounterpointError {
    /// A name we choose (`MotifId`, `ToolName`, `Verb`, `Scope`, `KeyId`,
    /// `ContractVersion`) is not in its canonical form.
    #[error("invalid {kind}: {value:?}")]
    InvalidName {
        /// Which kind of name was refused.
        kind: &'static str,
        /// The first [`MAX_ECHO_CHARS`] characters of the refused input.
        value: String,
    },
    /// An opaque id (`SubjectId`, `GrantId`, `RequestId`) is not in its
    /// canonical form. None of the input is kept.
    #[error("invalid {kind} ({len} bytes)")]
    InvalidOpaqueId {
        /// Which kind of id was refused.
        kind: &'static str,
        /// The refused input's length in bytes.
        len: usize,
    },
    /// A Tool in a Tool manifest is named under another Motif.
    #[error("tool {tool} is outside motif {motif}")]
    ToolOutsideMotif {
        /// The Tool.
        tool: ToolName,
        /// The manifest's Motif.
        motif: MotifId,
    },
    /// A Tool requires a Scope that belongs to another Motif.
    #[error("tool {tool} requires scope {scope}, which belongs to another motif")]
    ScopeOutsideMotif {
        /// The Tool.
        tool: ToolName,
        /// The Scope it requires.
        scope: Scope,
    },
    /// A Tool manifest names the same Tool twice.
    #[error("duplicate tool {0}")]
    DuplicateTool(ToolName),
    /// A Scope set's JSON array holds the same Scope twice.
    #[error("duplicate scope {0}")]
    DuplicateScope(Scope),
    /// A Scope set's JSON array is not in strictly ascending order.
    #[error("scope set is not in ascending order")]
    UnsortedScopeSet,
    /// A Tool description is empty, too long or holds a refused character.
    #[error("invalid description: {0}")]
    InvalidDescription(&'static str),
    /// A Tool's input schema breaks a rule.
    #[error("invalid input schema: {0}")]
    InvalidInputSchema(&'static str),
    /// A Tool's input schema has the same key twice in one object.
    #[error("input schema has a duplicate key")]
    DuplicateSchemaKey,
    /// A Tool manifest is longer than `MAX_MANIFEST_BYTES`.
    #[error("manifest too large ({len} bytes)")]
    ManifestTooLarge {
        /// The manifest's length in bytes.
        len: usize,
    },
    /// A Tool's input schema is nested deeper than `MAX_SCHEMA_DEPTH`.
    #[error("input schema nested too deep")]
    NestingTooDeep,
    /// A Tool manifest is not JSON of the right shape (syntax, or a missing,
    /// unknown or wrongly typed field). Holds the position only, never the
    /// parser's message, which can quote input.
    #[error("malformed manifest ({category:?} at line {line} column {column})")]
    MalformedManifest {
        /// Line of the error, from 1.
        line: usize,
        /// Column of the error, from 1.
        column: usize,
        /// What kind of JSON error it was.
        category: JsonErrorCategory,
    },
}

/// What kind of JSON error made a Tool manifest malformed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JsonErrorCategory {
    /// Not valid JSON.
    Syntax,
    /// Valid JSON of the wrong shape.
    Data,
    /// The input ended early.
    Eof,
}

impl CounterpointError {
    /// A refused name, echoing at most [`MAX_ECHO_CHARS`] characters of it.
    pub(crate) fn invalid_name(kind: &'static str, input: &str) -> Self {
        Self::InvalidName {
            kind,
            value: input.chars().take(MAX_ECHO_CHARS).collect(),
        }
    }

    /// A refused opaque id, keeping only its length.
    pub(crate) fn invalid_opaque_id(kind: &'static str, input: &str) -> Self {
        Self::InvalidOpaqueId {
            kind,
            len: input.len(),
        }
    }

    /// A serde_json error, keeping its position and category only.
    pub(crate) fn malformed(error: &serde_json::Error) -> Self {
        let category = match error.classify() {
            serde_json::error::Category::Data => JsonErrorCategory::Data,
            serde_json::error::Category::Eof => JsonErrorCategory::Eof,
            // Io can't arise from a &str.
            serde_json::error::Category::Syntax | serde_json::error::Category::Io => {
                JsonErrorCategory::Syntax
            }
        };
        Self::MalformedManifest {
            line: error.line(),
            column: error.column(),
            category,
        }
    }
}
