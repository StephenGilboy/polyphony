//! The health vocabulary: states, reason codes, probe outcomes, events, a
//! Motif's health and a transition.

use std::fmt;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::claims::UnixSeconds;
use crate::digest::Sha256Digest;
use crate::manifest::ToolManifest;

/// Whether a Motif is up (D-60).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum MotifState {
    /// Probes pass: routable.
    Online,
    /// Probes fail or run slow, but not yet enough to open: routable.
    Degraded,
    /// Probes failed enough times in a row, or no probe has passed yet: not
    /// routable.
    Offline,
    /// The Owner turned it off: not routable, and only the Owner's Enable
    /// moves it.
    Disabled,
}

/// Why a Motif's health is what it is: a closed set of codes, never text from
/// a Motif.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum Reason {
    /// The probe got no answer in time.
    ProbeTimeout,
    /// The probe couldn't reach the Motif.
    ProbeTransport,
    /// The Motif's manifest is not a Tool manifest Counterpoint accepts.
    ManifestMalformed,
    /// The Motif's manifest is over `MAX_MANIFEST_BYTES`.
    ManifestTooLarge,
    /// The Motif's manifest names another Motif than its binding.
    ManifestWrongMotif,
    /// The binding or the manifest is `cadence`, reserved for Cadence (D-61).
    ReservedMotif,
    /// The manifest's Contract version is not compatible with ours.
    IncompatibleContract,
    /// The probe was accepted but slow.
    ProbeSlow,
    /// Probes are being accepted again.
    ProbeRecovered,
    /// The Owner disabled the Motif.
    OwnerDisabled,
    /// The Owner enabled the Motif.
    OwnerEnabled,
    /// The registry has just learnt of the Motif (D-160).
    FirstSeen,
}

/// The SHA-256 digest of a Tool manifest's canonical form: its JSON with
/// every object's keys sorted and no whitespace, so whitespace or key order
/// in a Motif's answer is never a change. It covers the whole manifest
/// (names, descriptions, schemas, Scopes, Contract version), so it detects a
/// changed definition, not a changed implementation behind the same one.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct ManifestDigest(Sha256Digest);

impl ManifestDigest {
    /// The digest of `manifest`'s canonical form.
    pub fn of(manifest: &ToolManifest) -> Self {
        // Serialising a ToolManifest can't fail: every key is a string and
        // no Serialize impl in it returns an error.
        let value = serde_json::to_value(manifest).unwrap_or(Value::Null);
        let bytes = serde_json::to_vec(&canonical(value)).unwrap_or_default();
        Self(Sha256Digest::of(&bytes))
    }

    /// The digest.
    pub fn digest(&self) -> &Sha256Digest {
        &self.0
    }
}

impl fmt::Display for ManifestDigest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, f)
    }
}

/// `value` with every object's keys in ascending order, whichever map type
/// serde_json was built with.
fn canonical(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut entries: Vec<(String, Value)> = map.into_iter().collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            let mut out = Map::new();
            for (k, v) in entries {
                out.insert(k, canonical(v));
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(canonical).collect()),
        other => other,
    }
}

/// A probe's raw answer, as the shell saw it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub enum ProbeAnswer {
    /// The Motif answered with `text` after `latency_ms` milliseconds.
    Answered {
        /// The answer's body, unread.
        text: String,
        /// How long the probe took, in milliseconds.
        latency_ms: u32,
    },
    /// No answer within the policy's timeout.
    TimedOut,
    /// The probe couldn't reach the Motif.
    TransportFailed,
}

impl fmt::Debug for ProbeAnswer {
    /// Never shows the answer's text, only its length.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Answered { text, latency_ms } => write!(
                f,
                "Answered {{ text: <{} bytes>, latency_ms: {latency_ms} }}",
                text.len()
            ),
            Self::TimedOut => f.write_str("TimedOut"),
            Self::TransportFailed => f.write_str("TransportFailed"),
        }
    }
}

/// What a probe showed, judged by [`crate::judge_probe`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub enum ProbeOutcome {
    /// The Motif answered with a manifest Counterpoint accepts.
    Accepted {
        /// The manifest's digest.
        digest: ManifestDigest,
        /// How long the probe took, in milliseconds.
        latency_ms: u32,
    },
    /// The Motif answered, but its manifest was refused.
    Refused(Reason),
    /// The probe got no usable answer.
    Failed(Reason),
}

/// What the Owner did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum OwnerAction {
    /// Turn the Motif off.
    Disable,
    /// Turn it on again.
    Enable,
}

/// How the Owner acted. Who acted is always the Owner (only the Owner can,
/// D-61), so no Subject is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum OwnerVia {
    /// Through Cadence's own Tool.
    Tool,
    /// Through the command line.
    CommandLine,
}

/// One thing that happened to a Motif, folded by [`crate::fold`]. An
/// isolate's call outcomes are not events: they go to its breaker, never to
/// the registry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub enum HealthEvent {
    /// A probe's outcome.
    Probe(ProbeOutcome),
    /// The Owner's action.
    Owner {
        /// What the Owner did.
        action: OwnerAction,
        /// How.
        via: OwnerVia,
    },
}

/// One Motif's health, as the registry keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MotifHealth {
    pub(crate) state: MotifState,
    pub(crate) reason: Reason,
    pub(crate) failures: u32,
    pub(crate) successes: u32,
    pub(crate) last_probe_at: Option<UnixSeconds>,
    pub(crate) last_change_at: UnixSeconds,
    pub(crate) digest: Option<ManifestDigest>,
    pub(crate) probe_due: bool,
}

impl MotifHealth {
    /// A Motif the registry has just learnt of (D-160): Offline, with a
    /// probe due, reason `FirstSeen`.
    pub fn first_seen(now: UnixSeconds) -> Self {
        Self {
            state: MotifState::Offline,
            reason: Reason::FirstSeen,
            failures: 0,
            successes: 0,
            last_probe_at: None,
            last_change_at: now,
            digest: None,
            probe_due: true,
        }
    }

    /// Its state.
    pub fn state(&self) -> MotifState {
        self.state
    }

    /// Why it is in that state (the latest reason).
    pub fn reason(&self) -> Reason {
        self.reason
    }

    /// Failed probes in a row.
    pub fn failures(&self) -> u32 {
        self.failures
    }

    /// Accepted, not slow, probes in a row since it last became Degraded.
    pub fn successes(&self) -> u32 {
        self.successes
    }

    /// When it was last probed, if ever.
    pub fn last_probe_at(&self) -> Option<UnixSeconds> {
        self.last_probe_at
    }

    /// When its state last changed.
    pub fn last_change_at(&self) -> UnixSeconds {
        self.last_change_at
    }

    /// The digest of the last accepted manifest, if any.
    pub fn digest(&self) -> Option<&ManifestDigest> {
        self.digest.as_ref()
    }

    /// Whether it should be probed at once (first seen, or just enabled).
    pub fn probe_due(&self) -> bool {
        self.probe_due
    }
}

/// A change in a Motif's state, or an accepted manifest whose digest changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    pub(crate) from: MotifState,
    pub(crate) to: MotifState,
    pub(crate) reason: Reason,
    pub(crate) at: UnixSeconds,
    pub(crate) manifest_changed: bool,
    pub(crate) via: Option<OwnerVia>,
}

impl Transition {
    /// The state before.
    pub fn from(&self) -> MotifState {
        self.from
    }

    /// The state after (the same as before when only the manifest changed).
    pub fn to(&self) -> MotifState {
        self.to
    }

    /// Why.
    pub fn reason(&self) -> Reason {
        self.reason
    }

    /// When.
    pub fn at(&self) -> UnixSeconds {
        self.at
    }

    /// Whether an accepted manifest's digest differs from the last accepted
    /// one (never for the first).
    pub fn manifest_changed(&self) -> bool {
        self.manifest_changed
    }

    /// How the Owner acted, for an Owner action.
    pub fn via(&self) -> Option<OwnerVia> {
        self.via
    }
}
