//! The Motif registry: the snapshot Cadence stores (CAD-0006).

use std::borrow::Cow;
use std::collections::BTreeMap;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Serialize};

use super::fold::fold;
use super::policy::HealthPolicy;
use super::types::{HealthEvent, MotifHealth, Transition};
use crate::calls::is_reserved;
use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::ids::MotifId;

/// The most transitions the registry's history keeps; the oldest is dropped
/// first.
///
/// Raise it freely. Lowering it later makes every stored snapshot with a
/// longer history fail to load, so Cadence fails closed (no call is routed)
/// until the registry is rewritten: lower it only with a migration.
pub const MAX_HISTORY: usize = 64;

/// The highest registry version: 2^53 - 1, so it stays exact in
/// JavaScript. The version saturates there, and a larger one is refused.
pub const MAX_REGISTRY_VERSION: u64 = (1 << 53) - 1;

/// One transition in the registry's history, with its Motif.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HistoryEntry {
    motif: MotifId,
    transition: Transition,
}

impl HistoryEntry {
    /// The Motif.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// What happened.
    pub fn transition(&self) -> &Transition {
        &self.transition
    }
}

/// The Motif registry: every Motif's health, a version that increases on
/// every change, and a bounded history of transitions. It holds Motif ids,
/// states, reason codes, digests and times only: never a Subject, a Grant
/// or text from a Motif.
///
/// A Motif absent from it is not routable (D-160). Loading refuses a
/// history over [`MAX_HISTORY`], a version over [`MAX_REGISTRY_VERSION`] and
/// the reserved `cadence`, so a corrupt snapshot never loads and the call
/// check fails closed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawRegistry")]
pub struct Registry {
    version: u64,
    motifs: BTreeMap<MotifId, MotifHealth>,
    history: Vec<HistoryEntry>,
}

impl Registry {
    /// An empty registry, version 0.
    pub fn new() -> Self {
        Self::default()
    }

    /// Its version: increases on every change.
    pub fn version(&self) -> u64 {
        self.version
    }

    /// One Motif's health, or `None` if the registry doesn't know it.
    pub fn motif(&self, motif: &MotifId) -> Option<&MotifHealth> {
        self.motifs.get(motif)
    }

    /// Every Motif's health, in Motif id order.
    pub fn motifs(&self) -> impl Iterator<Item = (&MotifId, &MotifHealth)> {
        self.motifs.iter()
    }

    /// The history, oldest first.
    pub fn history(&self) -> &[HistoryEntry] {
        &self.history
    }

    /// Folds `event` into `motif`'s health ([`fold`]); a Motif it doesn't
    /// know starts as [`MotifHealth::first_seen`] at `now` (D-160). Any
    /// Transition is appended to the history (the oldest dropped past
    /// [`MAX_HISTORY`]), and the version increases (saturating) whenever
    /// anything changed. Refuses `cadence` (`ReservedMotif`).
    pub fn apply(
        &self,
        motif: &MotifId,
        event: &HealthEvent,
        now: UnixSeconds,
        p: &HealthPolicy,
    ) -> Result<(Registry, Option<Transition>), CounterpointError> {
        if is_reserved(motif) {
            return Err(CounterpointError::ReservedMotif(motif.clone()));
        }
        let (start, added) = match self.motifs.get(motif) {
            Some(h) => (h.clone(), false),
            None => (MotifHealth::first_seen(now), true),
        };
        let (next, transition) = fold(&start, event, now, p);
        if !added && next == start && transition.is_none() {
            return Ok((self.clone(), None));
        }
        let mut r = self.clone();
        r.motifs.insert(motif.clone(), next);
        if let Some(t) = &transition {
            r.history.push(HistoryEntry {
                motif: motif.clone(),
                transition: t.clone(),
            });
            if r.history.len() > MAX_HISTORY {
                let excess = r.history.len() - MAX_HISTORY;
                r.history.drain(..excess);
            }
        }
        r.version = r.version.saturating_add(1).min(MAX_REGISTRY_VERSION);
        Ok((r, transition))
    }
}

// The registry as it is stored: shape only. Every rule runs in
// `Registry::try_from`. The doc comment is the exported schema's text.
/// The Motif registry: every Motif's health, a version that increases on
/// every change, and the most recent transitions (at most `MAX_HISTORY`).
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "Registry")]
struct RawRegistry {
    /// Increases on every change; at most 2^53 - 1.
    version: u64,
    /// Every Motif's health, by Motif id.
    motifs: BTreeMap<MotifId, MotifHealth>,
    /// The most recent transitions, oldest first.
    history: Vec<HistoryEntry>,
}

impl TryFrom<RawRegistry> for Registry {
    type Error = CounterpointError;
    fn try_from(raw: RawRegistry) -> Result<Self, Self::Error> {
        if raw.version > MAX_REGISTRY_VERSION {
            return Err(CounterpointError::MalformedHealthValue(
                "registry version over 2^53 - 1",
            ));
        }
        if raw.history.len() > MAX_HISTORY {
            return Err(CounterpointError::MalformedHealthValue(
                "registry history over MAX_HISTORY",
            ));
        }
        let reserved = raw
            .motifs
            .keys()
            .find(|m| is_reserved(m))
            .cloned()
            .or_else(|| {
                raw.history
                    .iter()
                    .find(|e| is_reserved(&e.motif))
                    .map(|e| e.motif.clone())
            });
        if let Some(m) = reserved {
            return Err(CounterpointError::ReservedMotif(m));
        }
        Ok(Self {
            version: raw.version,
            motifs: raw.motifs,
            history: raw.history,
        })
    }
}

impl JsonSchema for Registry {
    fn schema_name() -> Cow<'static, str> {
        RawRegistry::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        RawRegistry::schema_id()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawRegistry::json_schema(generator)
    }
}
