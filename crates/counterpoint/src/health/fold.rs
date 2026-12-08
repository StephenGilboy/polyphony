//! The fold: one event into a Motif's health, one state step at most.

use super::policy::HealthPolicy;
use super::types::{
    HealthEvent, ManifestDigest, MotifHealth, MotifState, OwnerAction, OwnerVia, ProbeOutcome,
    Reason, Transition,
};
use crate::claims::UnixSeconds;

/// Folds `event` into `health` at `now` under policy `p`, returning the new
/// health and the [`Transition`] it made, if any. At most one state step per
/// event:
///
/// - **Disabled** moves only on the Owner's Enable, to Offline with a probe
///   due and counts reset. Every other event leaves it exactly as it was.
/// - **Disable** from any other state: Disabled. Disable on Disabled and
///   Enable on anything else change nothing.
/// - **A failed or refused probe** (or an accepted one that took
///   `probe_timeout_ms` or longer, as `ProbeTimeout`): successes to 0,
///   failures +1. Online becomes Degraded; Degraded becomes Offline once
///   failures reach `open_after_failures`; Offline stays Offline. The reason
///   is the probe's.
/// - **An accepted probe**: failures to 0. Offline becomes Degraded
///   (`ProbeRecovered`, or `ProbeSlow`), counting no success yet; Degraded
///   becomes Online once `close_after_successes` accepted probes in a row
///   were not slow; a slow probe (`slow_probe_ms` or longer) makes Online
///   Degraded, sets successes to 0 and never counts toward closing. A
///   digest different from the last accepted one sets `manifest_changed`,
///   with a Transition even when the state stays (the first digest is not a
///   change).
///
/// Time never moves backwards: `now` is taken as at least the last change
/// and the last probe. Counts saturate. Nothing here panics.
pub fn fold(
    health: &MotifHealth,
    event: &HealthEvent,
    now: UnixSeconds,
    p: &HealthPolicy,
) -> (MotifHealth, Option<Transition>) {
    let now = now
        .max(health.last_change_at)
        .max(health.last_probe_at.unwrap_or(health.last_change_at));
    match event {
        HealthEvent::Owner { action, via } => owner(health, *action, *via, now),
        HealthEvent::Probe(outcome) => probe(health, outcome, now, p),
    }
}

fn owner(
    h: &MotifHealth,
    action: OwnerAction,
    via: OwnerVia,
    now: UnixSeconds,
) -> (MotifHealth, Option<Transition>) {
    let (to, reason, probe_due) = match (h.state, action) {
        (MotifState::Disabled, OwnerAction::Enable) => {
            (MotifState::Offline, Reason::OwnerEnabled, true)
        }
        (MotifState::Disabled, OwnerAction::Disable) | (_, OwnerAction::Enable) => {
            return (h.clone(), None);
        }
        (_, OwnerAction::Disable) => (MotifState::Disabled, Reason::OwnerDisabled, false),
    };
    let next = MotifHealth {
        state: to,
        reason,
        failures: 0,
        successes: 0,
        last_change_at: now,
        probe_due,
        ..h.clone()
    };
    let t = Transition {
        from: h.state,
        to,
        reason,
        at: now,
        manifest_changed: false,
        via: Some(via),
    };
    (next, Some(t))
}

fn probe(
    h: &MotifHealth,
    outcome: &ProbeOutcome,
    now: UnixSeconds,
    p: &HealthPolicy,
) -> (MotifHealth, Option<Transition>) {
    if h.state == MotifState::Disabled {
        return (h.clone(), None);
    }
    let mut n = h.clone();
    n.last_probe_at = Some(now);
    n.probe_due = false;
    match outcome {
        ProbeOutcome::Accepted { digest, latency_ms } if *latency_ms < p.probe_timeout_ms() => {
            accepted(h, n, digest, *latency_ms >= p.slow_probe_ms(), now, p)
        }
        ProbeOutcome::Accepted { .. } => failure(h, n, Reason::ProbeTimeout, now, p),
        ProbeOutcome::Refused(r) | ProbeOutcome::Failed(r) => failure(h, n, *r, now, p),
    }
}

fn failure(
    h: &MotifHealth,
    mut n: MotifHealth,
    reason: Reason,
    now: UnixSeconds,
    p: &HealthPolicy,
) -> (MotifHealth, Option<Transition>) {
    n.successes = 0;
    n.failures = n.failures.saturating_add(1);
    n.reason = reason;
    let to = match h.state {
        MotifState::Online => MotifState::Degraded,
        MotifState::Degraded if n.failures >= p.open_after_failures() => MotifState::Offline,
        other => other,
    };
    finish(h, n, to, reason, now, false)
}

fn accepted(
    h: &MotifHealth,
    mut n: MotifHealth,
    digest: &ManifestDigest,
    slow: bool,
    now: UnixSeconds,
    p: &HealthPolicy,
) -> (MotifHealth, Option<Transition>) {
    let changed = h.digest.as_ref().is_some_and(|d| d != digest);
    n.digest = Some(digest.clone());
    n.failures = 0;
    n.successes = if slow {
        0
    } else {
        n.successes.saturating_add(1)
    };
    let (to, reason) = match h.state {
        MotifState::Offline => {
            n.successes = 0;
            let why = if slow {
                Reason::ProbeSlow
            } else {
                Reason::ProbeRecovered
            };
            (MotifState::Degraded, why)
        }
        _ if slow => (MotifState::Degraded, Reason::ProbeSlow),
        MotifState::Degraded if n.successes >= p.close_after_successes() => {
            (MotifState::Online, Reason::ProbeRecovered)
        }
        state => (state, h.reason),
    };
    n.reason = reason;
    finish(h, n, to, reason, now, changed)
}

/// Sets the new state and gives the Transition, if the state changed or the
/// manifest did.
fn finish(
    h: &MotifHealth,
    mut n: MotifHealth,
    to: MotifState,
    reason: Reason,
    now: UnixSeconds,
    manifest_changed: bool,
) -> (MotifHealth, Option<Transition>) {
    if to == h.state && !manifest_changed {
        return (n, None);
    }
    if to != h.state {
        n.state = to;
        n.last_change_at = now;
    }
    let t = Transition {
        from: h.state,
        to,
        reason,
        at: now,
        manifest_changed,
        via: None,
    };
    (n, Some(t))
}
