//! What is routable, and the status answer (D-60, D-61, D-160).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use super::registry::Registry;
use super::types::{ManifestDigest, MotifState, Reason, Transition};
use crate::claims::UnixSeconds;
use crate::ids::MotifId;
use crate::manifest::{ToolManifest, ToolSpec};
use crate::scope::ScopeSet;
use crate::visibility::visible_in;

/// The Owner's Scope: every Motif's status, with detail (D-160, D-433).
const DETAIL_SCOPE: &str = "cadence:read_private";

/// Whether a Motif in `state` takes calls: Online and Degraded only.
pub fn routable(state: MotifState) -> bool {
    matches!(state, MotifState::Online | MotifState::Degraded)
}

/// The Tools [`crate::visible_tools`] gives `scopes`, less those of every
/// Motif that is not routable or that `registry` doesn't hold (D-160). Built
/// on the same filter, so it can only remove Tools, never add one.
pub fn visible_tools_available<'a>(
    manifests: &'a [ToolManifest],
    registry: &Registry,
    scopes: &ScopeSet,
) -> Vec<&'a ToolSpec> {
    visible_in(manifests, scopes)
        .into_iter()
        .filter(|t| {
            registry
                .motif(t.name().motif())
                .is_some_and(|h| routable(h.state()))
        })
        .collect()
}

/// One Motif's line in the status answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MotifStatus {
    motif: MotifId,
    state: MotifState,
    last_change_at: UnixSeconds,
    detail: Option<StatusDetail>,
}

impl MotifStatus {
    /// The Motif.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// Its state.
    pub fn state(&self) -> MotifState {
        self.state
    }

    /// When its state last changed.
    pub fn last_change_at(&self) -> UnixSeconds {
        self.last_change_at
    }

    /// Reason, digest and history: only for a caller holding
    /// `cadence:read_private`.
    pub fn detail(&self) -> Option<&StatusDetail> {
        self.detail.as_ref()
    }
}

/// The Owner's detail on one Motif.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct StatusDetail {
    reason: Reason,
    digest: Option<ManifestDigest>,
    history: Vec<Transition>,
}

impl StatusDetail {
    /// Why it is in its state.
    pub fn reason(&self) -> Reason {
        self.reason
    }

    /// Its last accepted manifest's digest.
    pub fn digest(&self) -> Option<&ManifestDigest> {
        self.digest.as_ref()
    }

    /// Its transitions still in the registry's history, oldest first.
    pub fn history(&self) -> &[Transition] {
        &self.history
    }
}

/// The status answer for `scopes`, sorted by Motif id:
///
/// - without `cadence:read_private` (exactly that Scope): only the Motifs in the
///   registry with at least one Tool in `manifests` that `scopes` may see,
///   with state and last change only. A Motif the caller can't see is
///   absent whatever its state.
/// - with it: every Motif in the registry, including one with no accepted
///   manifest, each with reason, digest and history (D-160).
pub fn motif_status_for(
    registry: &Registry,
    manifests: &[ToolManifest],
    scopes: &ScopeSet,
) -> Vec<MotifStatus> {
    let detailed = scopes.iter().any(|s| s.as_str() == DETAIL_SCOPE);
    let visible: BTreeSet<&MotifId> = visible_in(manifests, scopes)
        .into_iter()
        .map(|t| t.name().motif())
        .collect();
    registry
        .motifs()
        .filter(|(m, _)| detailed || visible.contains(m))
        .map(|(m, h)| MotifStatus {
            motif: m.clone(),
            state: h.state(),
            last_change_at: h.last_change_at(),
            detail: detailed.then(|| StatusDetail {
                reason: h.reason(),
                digest: h.digest().cloned(),
                history: registry
                    .history()
                    .iter()
                    .filter(|e| e.motif() == m)
                    .map(|e| e.transition().clone())
                    .collect(),
            }),
        })
        .collect()
}
