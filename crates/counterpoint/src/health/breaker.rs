//! An isolate's own circuit breaker per Motif (CAD-0007). It never touches
//! the registry and only ever adds a refusal.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::policy::HealthPolicy;
use crate::claims::UnixSeconds;
use crate::ids::MotifId;

/// The only call outcomes an isolate breaker counts. An answered call,
/// including a Tool error or refused input, is `None` and closes it, so a
/// caller can't open a Motif's circuit by making its own calls fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum CallFailure {
    /// The call couldn't reach the Motif.
    Transport,
    /// The call got no answer in time.
    Timeout,
}

/// When an open breaker opened, and the registry version it opened under.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct OpenBreaker {
    at: UnixSeconds,
    under_version: u64,
}

impl OpenBreaker {
    /// When it (last) opened.
    pub fn at(&self) -> UnixSeconds {
        self.at
    }

    /// The registry version it (last) opened under.
    pub fn under_version(&self) -> u64 {
        self.under_version
    }
}

/// One isolate's breaker for one Motif: failures in a row, and whether it is
/// open. The default is closed with no failures.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct IsolateBreaker {
    failures: u32,
    open: Option<OpenBreaker>,
}

impl IsolateBreaker {
    /// Transport failures or timeouts in a row.
    pub fn failures(&self) -> u32 {
        self.failures
    }

    /// Whether it is open, and since when.
    pub fn open(&self) -> Option<OpenBreaker> {
        self.open
    }
}

/// The breaker after a call at `now`, with the isolate holding registry
/// version `snapshot_version`:
///
/// - `None` (the call was answered): closed, no failures;
/// - a failure: failures +1 (saturating); a closed breaker opens at
///   `isolate_open_after`; an open one (a half-open trial, or a call that
///   was in flight) reopens at once, from `now` and under the newer of the
///   two versions. Opening time never moves backwards.
pub fn breaker_step(
    b: &IsolateBreaker,
    failure: Option<CallFailure>,
    now: UnixSeconds,
    snapshot_version: u64,
    p: &HealthPolicy,
) -> IsolateBreaker {
    if failure.is_none() {
        return IsolateBreaker::default();
    }
    let failures = b.failures.saturating_add(1);
    let open = match b.open {
        Some(o) => Some(OpenBreaker {
            at: now.max(o.at),
            under_version: snapshot_version.max(o.under_version),
        }),
        None if failures >= p.isolate_open_after() => Some(OpenBreaker {
            at: now,
            under_version: snapshot_version,
        }),
        None => None,
    };
    IsolateBreaker { failures, open }
}

/// Whether the breaker lets a call through at `now`: always when closed;
/// when open, only once `isolate_cool_down_secs` have passed since it opened
/// (half-open) or once the isolate holds a registry snapshot newer than the
/// one it opened under.
pub fn breaker_allows(
    b: &IsolateBreaker,
    now: UnixSeconds,
    snapshot_version: u64,
    p: &HealthPolicy,
) -> bool {
    match b.open {
        None => true,
        Some(o) => {
            snapshot_version > o.under_version
                || now.get() >= o.at.get().saturating_add(p.isolate_cool_down_secs())
        }
    }
}

/// One isolate's breakers, by Motif. A closed breaker with no failures is
/// not kept, so it holds at most one entry per Motif that is failing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct IsolateBreakers(BTreeMap<MotifId, IsolateBreaker>);

impl IsolateBreakers {
    /// `motif`'s breaker (closed if none is kept).
    pub fn get(&self, motif: &MotifId) -> IsolateBreaker {
        self.0.get(motif).copied().unwrap_or_default()
    }

    /// The breakers after a call to `motif` ([`breaker_step`]).
    #[must_use]
    pub fn step(
        &self,
        motif: &MotifId,
        failure: Option<CallFailure>,
        now: UnixSeconds,
        snapshot_version: u64,
        p: &HealthPolicy,
    ) -> Self {
        let next = breaker_step(&self.get(motif), failure, now, snapshot_version, p);
        let mut out = self.clone();
        if next == IsolateBreaker::default() {
            out.0.remove(motif);
        } else {
            out.0.insert(motif.clone(), next);
        }
        out
    }

    /// Whether `motif`'s breaker lets a call through ([`breaker_allows`]).
    pub fn allows(
        &self,
        motif: &MotifId,
        now: UnixSeconds,
        snapshot_version: u64,
        p: &HealthPolicy,
    ) -> bool {
        breaker_allows(&self.get(motif), now, snapshot_version, p)
    }
}
