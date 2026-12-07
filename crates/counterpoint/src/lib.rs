//! Counterpoint: the contract between Cadence and every Motif. See GLOSSARY.md.
//!
//! The Contract context's vocabulary as types that cannot hold an invalid
//! value: Motif ids, Tool names, Scopes and Scope sets, Tool manifests, Tool
//! results, the Contract version, signed Scope claims, and the Gateway's call
//! rules (binding names, Bound Motifs, routing, claims for a call, last-used).
//! Every function is pure: no IO, no clock, no randomness. Nothing is
//! normalised: a look-alike name is refused, never quietly fixed.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod calls;
mod claims;
mod error;
mod ids;
mod manifest;
pub mod refused;
mod result;
mod scope;
mod signing;
mod version;
mod visibility;

pub use calls::{
    BoundMotifs, CLAIM_LIFETIME_SECS, CallContext, LAST_USED_INTERVAL_SECS, last_used_due,
    motif_for_binding,
};
pub use claims::{ClaimsFields, Issuer, MAX_SIGNED_CLAIMS_BYTES, ScopeClaims, UnixSeconds};
pub use error::{CounterpointError, JsonErrorCategory, MAX_ECHO_CHARS};
pub use ids::{GrantId, KeyId, MotifId, RequestId, SubjectId, ToolName};
pub use manifest::{
    MAX_DESCRIPTION_CHARS, MAX_MANIFEST_BYTES, MAX_SCHEMA_DEPTH, ToolManifest, ToolSpec,
};
pub use result::{Content, ToolErrorCode, ToolResult};
pub use scope::{Scope, ScopeSet, Verb};
#[cfg(feature = "edge")]
pub use signing::edge;
pub use signing::{
    SignatureParts, SignedClaims, SigningInput, SigningKey, VerifiedClaims, VerifyingKeySet,
    assemble, authorize_call, sign, signing_input, split, verify,
};
pub use version::{CONTRACT_VERSION, ContractVersion};
pub use visibility::visible_tools;
