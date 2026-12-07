//! Gateway call rules: everything Cadence decides about one Tool call, as
//! pure functions (D-24). Which Motif a binding is, which bound Motif a Tool
//! belongs to, whether a Motif's Tool manifest may be bound, what Scope
//! claims to issue for the call, and whether last-used is due. No IO, no
//! clock, no randomness, no keys: `now` is an argument, and signing is
//! `signing.rs`'s.

use std::collections::BTreeMap;

use crate::claims::{Issuer, ScopeClaims, UnixSeconds};
use crate::error::CounterpointError;
use crate::ids::{GrantId, MotifId, RequestId, SubjectId, ToolName};
use crate::manifest::{ToolManifest, ToolSpec};
use crate::scope::ScopeSet;

/// How long claims for a call live, in seconds.
pub const CLAIM_LIFETIME_SECS: u64 = 30;

/// How often last-used is written, at most, in seconds (D-09).
pub const LAST_USED_INTERVAL_SECS: u64 = 60;

/// Every Motif binding's name starts with this.
const BINDING_PREFIX: &str = "MOTIF_";

/// The Motif id reserved for Cadence's own Tools (D-61).
const RESERVED_MOTIF: &str = "cadence";

/// The Motif id a Binding name stands for: `MOTIF_` followed by the
/// upper-case form of a Motif id, so `MOTIF_ECHO` is `echo`.
///
/// Only that exact form is accepted, byte by byte, with no Unicode case
/// mapping: `MOTIF_Echo`, `MOTIF_echo`, `MOTIF_ECHO ` and `MOTIF_ÉCHO` are
/// refused (`InvalidName` of kind `MotifBinding`), so two distinct binding
/// names never give the same Motif id. `MOTIF_CADENCE` is refused with
/// `ReservedMotif`: `cadence` names Cadence's own Tools (D-61).
///
/// ```
/// use counterpoint::{CounterpointError, MotifId, motif_for_binding};
///
/// assert_eq!(motif_for_binding("MOTIF_ECHO"), MotifId::try_from("echo"));
/// assert!(motif_for_binding("MOTIF_echo").is_err());
/// assert!(matches!(
///     motif_for_binding("MOTIF_CADENCE"),
///     Err(CounterpointError::ReservedMotif(_))
/// ));
/// ```
pub fn motif_for_binding(name: &str) -> Result<MotifId, CounterpointError> {
    let refused = || CounterpointError::invalid_name("MotifBinding", name);
    let rest = name.strip_prefix(BINDING_PREFIX).ok_or_else(refused)?;
    if !rest
        .bytes()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
    {
        return Err(refused());
    }
    let motif = MotifId::try_from(rest.to_ascii_lowercase()).map_err(|_| refused())?;
    if motif.as_str() == RESERVED_MOTIF {
        return Err(CounterpointError::ReservedMotif(motif));
    }
    Ok(motif)
}

/// Stub.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BoundMotifs {
    motifs: BTreeMap<MotifId, ToolManifest>,
}

/// Stub.
#[derive(Debug, Clone)]
pub struct CallContext {
    /// Stub.
    pub issuer: Issuer,
    /// Stub.
    pub subject: SubjectId,
    /// Stub.
    pub grant: GrantId,
    /// Stub.
    pub token_scopes: ScopeSet,
    /// Stub.
    pub request: RequestId,
}

impl BoundMotifs {
    /// Stub.
    pub fn new() -> Self {
        Self::default()
    }

    /// Stub.
    pub fn accept_manifest(
        &mut self,
        _binding: MotifId,
        _manifest: ToolManifest,
    ) -> Result<(), CounterpointError> {
        Ok(())
    }

    /// Stub.
    pub fn manifests(&self) -> impl Iterator<Item = &ToolManifest> {
        self.motifs.values()
    }

    /// Stub.
    pub fn visible_tools(&self, _scopes: &ScopeSet) -> Vec<&ToolSpec> {
        Vec::new()
    }

    /// Stub.
    pub fn route(&self, tool: &ToolName) -> Result<(&MotifId, &ToolSpec), CounterpointError> {
        Err(CounterpointError::UnknownTool(tool.clone()))
    }

    /// Stub.
    pub fn claims_for_call(
        &self,
        _ctx: &CallContext,
        tool: &ToolName,
        _now: UnixSeconds,
    ) -> Result<ScopeClaims, CounterpointError> {
        Err(CounterpointError::UnknownTool(tool.clone()))
    }
}

/// Stub.
pub fn last_used_due(_last_written: Option<UnixSeconds>, _now: UnixSeconds) -> bool {
    false
}
