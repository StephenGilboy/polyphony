//! The Health policy: every threshold and time the health rules use.

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Serialize};

use crate::error::CounterpointError;

/// The longest probe timeout a Health policy may set, in milliseconds: half
/// of Cadence's one-minute Cron Trigger (CAD-0006, D-390), so a probe run
/// that waits out every timeout still ends well before the next run starts
/// and runs never pile up holding calls to a hung Motif. It comes from the
/// committed schedule, not a tunable threshold, so it lives in code (D-06
/// keeps tunable thresholds out).
pub const MAX_PROBE_TIMEOUT_MS: u32 = 30_000;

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

/// The checked Health policy: no value is zero, the probe timeout is at most
/// [`MAX_PROBE_TIMEOUT_MS`], the slow threshold is below the timeout, and a
/// snapshot's maximum age is at least its fresh time, so
/// a typo can't hold every circuit open or closed. Deserialising runs the
/// same checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "HealthPolicyFields", into = "HealthPolicyFields")]
pub struct HealthPolicy(HealthPolicyFields);

impl HealthPolicy {
    /// A Health policy, refused (`InvalidHealthPolicy`) if any value is zero,
    /// if `probe_timeout_ms` is over [`MAX_PROBE_TIMEOUT_MS`], if `slow_probe_ms` is not below `probe_timeout_ms`, or if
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
        if f.probe_timeout_ms > MAX_PROBE_TIMEOUT_MS {
            return refuse("probe_timeout_ms is over MAX_PROBE_TIMEOUT_MS");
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

#[cfg(test)]
mod tests {
    use super::*;

    fn fields() -> HealthPolicyFields {
        HealthPolicyFields {
            open_after_failures: 3,
            close_after_successes: 2,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 3,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: 60,
        }
    }

    // Given a HealthPolicy whose probe timeout is over MAX_PROBE_TIMEOUT_MS,
    // when it is built or deserialised, then it is refused; at the cap it is
    // kept. The cap is half of Cadence's one-minute Cron Trigger (D-390), so
    // a run that waits out every timeout ends before the next one starts.
    #[test]
    fn given_a_probe_timeout_over_the_cap_when_built_then_it_is_refused() {
        assert_eq!(
            MAX_PROBE_TIMEOUT_MS,
            60_000 / 2,
            "half of a one-minute cron"
        );
        let at = HealthPolicyFields {
            probe_timeout_ms: MAX_PROBE_TIMEOUT_MS,
            ..fields()
        };
        assert_eq!(
            HealthPolicy::new(at).map(|p| p.probe_timeout_ms()),
            Ok(MAX_PROBE_TIMEOUT_MS)
        );
        for over in [MAX_PROBE_TIMEOUT_MS + 1, 60_000, u32::MAX] {
            let f = HealthPolicyFields {
                probe_timeout_ms: over,
                ..fields()
            };
            assert_eq!(
                HealthPolicy::new(f),
                Err(CounterpointError::InvalidHealthPolicy(
                    "probe_timeout_ms is over MAX_PROBE_TIMEOUT_MS"
                )),
                "{over}"
            );
            let mut v = serde_json::to_value(fields()).unwrap();
            v["probe_timeout_ms"] = serde_json::json!(over);
            assert!(serde_json::from_value::<HealthPolicy>(v).is_err(), "{over}");
        }
    }
}
