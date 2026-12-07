//! Gateway call rules (stubs: the tests come first).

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

/// Stub.
pub fn motif_for_binding(name: &str) -> Result<MotifId, CounterpointError> {
    Err(CounterpointError::invalid_name("MotifBinding", name))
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
