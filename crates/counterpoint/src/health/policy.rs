//! The Health policy: every threshold and time the health rules use.

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Serialize};

use crate::error::CounterpointError;

/// The Health policy's values as they come from config, before they are
/// checked. Build a [`HealthPolicy`] from them with [`HealthPolicy::new`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "HealthPolicy")]
pub struct HealthPolicyFields {
    /// Failed probes in a row that take a Degraded Motif Offline.
    pub open_after_failures: u32,
    /// Accepted, not slow, probes in a row that take a Degraded Motif Online.
    pub close_after_successes: u32,
    /// A probe that takes this long or longer, in milliseconds, has timed
    /// out. The shell gives up on a probe after this long too.
    pub probe_timeout_ms: u32,
    /// An accepted probe that takes this long or longer, in milliseconds, is
    /// slow: it makes an Online Motif Degraded and never counts toward
    /// closing. Below `probe_timeout_ms`.
    pub slow_probe_ms: u32,
    /// Transport failures or timeouts in a row that open an isolate's
    /// breaker for a Motif.
    pub isolate_open_after: u32,
    /// How long an open isolate breaker refuses calls, in seconds, before it
    /// lets one through (half-open).
    pub isolate_cool_down_secs: u64,
    /// How long the shell may use a registry snapshot before reading it
    /// again, in seconds.
    pub snapshot_fresh_secs: u64,
    /// The oldest registry snapshot a call may be checked against, in
    /// seconds; older and the call is refused. At least `snapshot_fresh_secs`.
    pub snapshot_max_age_secs: u64,
}

/// The checked Health policy: no value is zero, the slow threshold is below
/// the timeout, and a snapshot's maximum age is at least its fresh time, so
/// a typo can't hold every circuit open or closed. Deserialising runs the
/// same checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "HealthPolicyFields", into = "HealthPolicyFields")]
pub struct HealthPolicy(HealthPolicyFields);

impl HealthPolicy {
    /// A Health policy, refused (`InvalidHealthPolicy`) if any value is zero,
    /// if `slow_probe_ms` is not below `probe_timeout_ms`, or if
    /// `snapshot_max_age_secs` is below `snapshot_fresh_secs`.
    pub fn new(f: HealthPolicyFields) -> Result<Self, CounterpointError> {
        let refuse = |why| Err(CounterpointError::InvalidHealthPolicy(why));
        let zero = [
            (f.open_after_failures == 0, "open_after_failures is zero"),
            (
                f.close_after_successes == 0,
                "close_after_successes is zero",
            ),
            (f.probe_timeout_ms == 0, "probe_timeout_ms is zero"),
            (f.slow_probe_ms == 0, "slow_probe_ms is zero"),
            (f.isolate_open_after == 0, "isolate_open_after is zero"),
            (
                f.isolate_cool_down_secs == 0,
                "isolate_cool_down_secs is zero",
            ),
            (f.snapshot_fresh_secs == 0, "snapshot_fresh_secs is zero"),
            (
                f.snapshot_max_age_secs == 0,
                "snapshot_max_age_secs is zero",
            ),
        ];
        if let Some((_, why)) = zero.iter().find(|(is_zero, _)| *is_zero) {
            return refuse(why);
        }
        if f.slow_probe_ms >= f.probe_timeout_ms {
            return refuse("slow_probe_ms is not below probe_timeout_ms");
        }
        if f.snapshot_max_age_secs < f.snapshot_fresh_secs {
            return refuse("snapshot_max_age_secs is below snapshot_fresh_secs");
        }
        Ok(Self(f))
    }

    /// Failed probes in a row that take a Degraded Motif Offline.
    pub fn open_after_failures(&self) -> u32 {
        self.0.open_after_failures
    }

    /// Accepted, not slow, probes in a row that take a Degraded Motif Online.
    pub fn close_after_successes(&self) -> u32 {
        self.0.close_after_successes
    }

    /// When a probe has timed out, in milliseconds.
    pub fn probe_timeout_ms(&self) -> u32 {
        self.0.probe_timeout_ms
    }

    /// When an accepted probe is slow, in milliseconds.
    pub fn slow_probe_ms(&self) -> u32 {
        self.0.slow_probe_ms
    }

    /// Failures in a row that open an isolate breaker.
    pub fn isolate_open_after(&self) -> u32 {
        self.0.isolate_open_after
    }

    /// An open isolate breaker's cool-down, in seconds.
    pub fn isolate_cool_down_secs(&self) -> u64 {
        self.0.isolate_cool_down_secs
    }

    /// How long a registry snapshot is used before it is read again.
    pub fn snapshot_fresh_secs(&self) -> u64 {
        self.0.snapshot_fresh_secs
    }

    /// The oldest registry snapshot a call may be checked against.
    pub fn snapshot_max_age_secs(&self) -> u64 {
        self.0.snapshot_max_age_secs
    }
}

impl TryFrom<HealthPolicyFields> for HealthPolicy {
    type Error = CounterpointError;
    fn try_from(f: HealthPolicyFields) -> Result<Self, Self::Error> {
        Self::new(f)
    }
}

impl From<HealthPolicy> for HealthPolicyFields {
    fn from(p: HealthPolicy) -> Self {
        p.0
    }
}

impl JsonSchema for HealthPolicy {
    fn schema_name() -> Cow<'static, str> {
        HealthPolicyFields::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        HealthPolicyFields::schema_id()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        HealthPolicyFields::json_schema(generator)
    }
}
