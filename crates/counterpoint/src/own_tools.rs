//! Cadence's own Tools (CAD-0008, D-61, D-433): Tools Cadence answers
//! itself, under the reserved Motif id `cadence`. They pass the checks a
//! Motif's Tools pass, with no binding and no claims, because nothing leaves
//! Cadence. Kept apart from [`crate::BoundMotifs`], which refuses the
//! reserved id, so no binding can add or replace one.

use crate::calls::{CADENCE, CallContext, CallGate, LockdownGate, missing_scope};
use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::health::{HealthPolicy, SnapshotFreshness, snapshot_use};
use crate::ids::{MotifId, ToolName};
use crate::manifest::{ToolManifest, ToolSpec};
use crate::scope::ScopeSet;
use crate::version::CONTRACT_VERSION;
use crate::visibility::visible_in;

/// Own Tools: the Tools of the one manifest for the Motif `cadence`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnTools {
    manifest: ToolManifest,
}

impl OwnTools {
    /// Reads Cadence's own Tool manifest: [`ToolManifest::from_json`]'s
    /// checks, then refuses one for any other Motif
    /// (`ManifestMotifMismatch`) and one whose Contract version isn't
    /// compatible with [`CONTRACT_VERSION`] (`IncompatibleContract`).
    ///
    /// ```
    /// use counterpoint::{CONTRACT_VERSION, OwnTools, ScopeSet};
    ///
    /// let own = OwnTools::from_json(&format!(
    ///     r#"{{"motif":"cadence","contract":"{CONTRACT_VERSION}","tools":[
    ///         {{"name":"cadence.motifs","description":"Status.","input_schema":{{"type":"object"}},"required_scope":"cadence:read"}}]}}"#,
    /// ))
    /// .unwrap();
    /// assert_eq!(own.visible(&ScopeSet::parse_oauth_string("cadence:read").unwrap()).len(), 1);
    /// assert!(own.visible(&ScopeSet::parse_oauth_string("tonic:read").unwrap()).is_empty());
    /// ```
    pub fn from_json(json: &str) -> Result<Self, CounterpointError> {
        let manifest = ToolManifest::from_json(json)?;
        let motif = manifest.motif();
        if motif.as_str() != CADENCE {
            return Err(CounterpointError::ManifestMotifMismatch {
                binding: MotifId::try_from(CADENCE)?,
                manifest: motif.clone(),
            });
        }
        // CTR-0011's PR 4 gives one shared version check; it goes here too.
        if !manifest.contract().is_compatible_with(&CONTRACT_VERSION) {
            return Err(CounterpointError::IncompatibleContract {
                motif: motif.clone(),
                theirs: *manifest.contract(),
                ours: CONTRACT_VERSION,
            });
        }
        Ok(Self { manifest })
    }

    /// The manifest.
    pub fn manifest(&self) -> &ToolManifest {
        &self.manifest
    }

    /// The own Tools whose required Scope `scopes` allows, sorted by Tool
    /// name: the same filter as [`crate::visible_tools`].
    pub fn visible(&self, scopes: &ScopeSet) -> Vec<&ToolSpec> {
        visible_in([&self.manifest], scopes)
    }

    /// The check on a call to `tool`. `None` for a Tool of any other Motif,
    /// which is [`crate::BoundMotifs::check_call`]'s to judge. Otherwise it
    /// refuses in that check's order, each refusal winning over every later
    /// one:
    ///
    /// 1. Lockdown: `LockedDown`.
    /// 2. No snapshot: `RegistryUnavailable`.
    /// 3. A Tool the manifest doesn't list: `UnknownTool`.
    /// 4. A Scope the token doesn't hold: `ScopeNotGranted` for a Public
    ///    Scope, `UnknownTool` otherwise (D-196).
    /// 5. A snapshot [`snapshot_use`] calls unusable: `RegistryUnavailable`.
    ///
    /// No Motif state and no breaker is asked: Cadence is up if it answers.
    /// The allowed Tool's spec comes back, and no claims, since nothing is
    /// signed.
    pub fn check_call(
        &self,
        gate: &CallGate<'_>,
        ctx: &CallContext,
        tool: &ToolName,
        now: UnixSeconds,
        p: &HealthPolicy,
    ) -> Result<Option<&ToolSpec>, CounterpointError> {
        if tool.motif() != self.manifest.motif() {
            return Ok(None);
        }
        if gate.lockdown == LockdownGate::LockedDown {
            return Err(CounterpointError::LockedDown);
        }
        let (_, read_at) = gate
            .snapshot
            .ok_or(CounterpointError::RegistryUnavailable)?;
        let spec = self
            .manifest
            .tools()
            .iter()
            .find(|spec| spec.name() == tool)
            .ok_or_else(|| CounterpointError::UnknownTool(tool.clone()))?;
        if !ctx.token_scopes().allows(spec.required_scope()) {
            return Err(missing_scope(spec));
        }
        if snapshot_use(Some(read_at), None, now, p).freshness == SnapshotFreshness::Unusable {
            return Err(CounterpointError::RegistryUnavailable);
        }
        Ok(Some(spec))
    }
}
