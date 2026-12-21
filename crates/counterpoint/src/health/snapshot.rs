//! An isolate's copy of the registry (CAD-0007, D-60, D-392): when it is
//! fresh, when it may still be used, and when a read is due. One rule, used
//! by the isolate's cache and by the call check, so the two never disagree.

use schemars::JsonSchema;
use serde::Serialize;

use super::policy::HealthPolicy;
use crate::claims::UnixSeconds;

/// How usable an isolate's registry snapshot is at a moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum SnapshotFreshness {
    /// Read less than `snapshot_fresh_secs` ago: use it as it is.
    Fresh,
    /// Older, but not older than `snapshot_max_age_secs`: still usable,
    /// and a new read is wanted.
    Stale,
    /// None, read after now, or older than `snapshot_max_age_secs`: Tool
    /// calls are refused (`RegistryUnavailable`) and nothing is listed.
    Unusable,
}

/// What an isolate does with its snapshot now: how usable it is, and
/// whether to read the registry again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SnapshotUse {
    /// How usable the snapshot is.
    pub freshness: SnapshotFreshness,
    /// Whether a read of the registry is due: the snapshot isn't fresh and
    /// no read was attempted in the last `snapshot_fresh_secs` (a failed
    /// read keeps the old snapshot and waits a fresh period).
    pub read_due: bool,
}

/// Seconds from `then` to `now`, or `None` when `then` is after `now`.
fn age(then: UnixSeconds, now: UnixSeconds) -> Option<u64> {
    now.get().checked_sub(then.get())
}

/// The snapshot read at `read_at` (`None`: no snapshot), with the last read
/// attempted at `last_attempt_at` (`None`: never), at `now`:
///
/// - [`SnapshotFreshness::Fresh`] while its age is under
///   `snapshot_fresh_secs`, [`SnapshotFreshness::Stale`] up to and including
///   `snapshot_max_age_secs`, [`SnapshotFreshness::Unusable`] past it, with
///   none, or when it was read after `now`;
/// - a read is due when it isn't fresh and the last attempt is not within
///   `snapshot_fresh_secs` before `now` (an attempt stamped after `now` is
///   ignored, so a clock that ran backwards can't stop reads).
pub fn snapshot_use(
    read_at: Option<UnixSeconds>,
    last_attempt_at: Option<UnixSeconds>,
    now: UnixSeconds,
    p: &HealthPolicy,
) -> SnapshotUse {
    let freshness = match read_at.and_then(|r| age(r, now)) {
        Some(a) if a < p.snapshot_fresh_secs() => SnapshotFreshness::Fresh,
        Some(a) if a <= p.snapshot_max_age_secs() => SnapshotFreshness::Stale,
        _ => SnapshotFreshness::Unusable,
    };
    let attempted_lately = last_attempt_at
        .and_then(|t| age(t, now))
        .is_some_and(|a| a < p.snapshot_fresh_secs());
    SnapshotUse {
        freshness,
        read_due: freshness != SnapshotFreshness::Fresh && !attempted_lately,
    }
}
