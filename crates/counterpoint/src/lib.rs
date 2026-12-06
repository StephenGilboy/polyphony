//! Counterpoint: the contract between Cadence and every Motif. See GLOSSARY.md.
//!
//! The Contract context's vocabulary as types that cannot hold an invalid
//! value: Motif ids, Tool names, Scopes and Scope sets, Tool manifests, Tool
//! results and the Contract version. Every function is pure: no IO, no clock,
//! no randomness. Nothing is normalised: a look-alike name is refused, never
//! quietly fixed.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod error;
mod ids;
mod manifest;
pub mod refused;
mod result;
mod scope;
mod version;
mod visibility;

pub use error::{CounterpointError, JsonErrorCategory, MAX_ECHO_CHARS};
pub use ids::{GrantId, KeyId, MotifId, RequestId, SubjectId, ToolName};
pub use manifest::{
    MAX_DESCRIPTION_CHARS, MAX_MANIFEST_BYTES, MAX_SCHEMA_DEPTH, ToolManifest, ToolSpec,
};
pub use result::{Content, ToolErrorCode, ToolResult};
pub use scope::{Scope, ScopeSet, Verb};
pub use version::{CONTRACT_VERSION, ContractVersion};
pub use visibility::visible_tools;
