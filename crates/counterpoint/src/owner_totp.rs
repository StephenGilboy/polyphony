//! The Owner code rules (FER-0007, D-34): which TOTP steps a code may match,
//! when a matched code releases a Pending owner grant, the per-Owner hourly
//! lockout, the shape of a code and when a Pending owner grant expires.
//!
//! Pure: the shell computes the HMAC for each candidate step (Web Crypto,
//! a non-extractable key) and reports which step, if any, matched, how many
//! failed codes it counted in the last hour and the last step it consumed.
//! Every access decision is made here, never in TypeScript (D-30).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::claims::UnixSeconds;

/// Seconds per TOTP step (RFC 6238's default).
pub const STEP_SECS: u64 = 30;
/// Steps accepted either side of the current one (RFC 6238 §5.2: at most one).
pub const WINDOW: u64 = 1;
/// Failed Owner codes in an hour that lock every release for the Owner.
pub const MAX_FAILED_CODES: u8 = 5;
/// The window the failed-code count covers: the last hour (D-34).
pub const FAILED_CODE_WINDOW_SECS: u64 = 60 * 60;
/// How long a Pending owner grant waits for a code.
pub const PENDING_LIFETIME_SECS: u64 = 600;
/// How long an Owner alert window lasts from the alert sent at once that
/// opens it (D-331): later holds and locked attempts join its digest.
pub const ALERT_WINDOW_SECS: u64 = 24 * 60 * 60;
/// Digits in an Owner code.
pub const CODE_DIGITS: usize = 6;

/// A TOTP time step: floor(Unix seconds / 30). JSON: an integer.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(transparent)]
pub struct TotpStep(pub u64);

impl TotpStep {
    /// The step `now` falls in.
    pub fn at(now: UnixSeconds) -> TotpStep {
        TotpStep(now.get() / STEP_SECS)
    }
}

/// The steps a code entered at `now` may match: the one before, the current
/// one and the one after. At step 0 the one before is step 0 again.
pub fn candidate_steps(now: UnixSeconds) -> [TotpStep; 3] {
    let s = TotpStep::at(now).0;
    [
        TotpStep(s.saturating_sub(WINDOW)),
        TotpStep(s),
        TotpStep(s.saturating_add(WINDOW)),
    ]
}

/// Whether the shell may evaluate a code at all, given the failed codes
/// already counted for the Owner in the last hour.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum OwnerAttempt {
    /// Under the limit: reserve the attempt and evaluate the code.
    Evaluate,
    /// The Owner is locked out for the rest of the hour: the code is never
    /// evaluated.
    Locked,
}

/// Whether a code may be evaluated after `failed_this_hour` failures.
pub fn attempt_allowed(failed_this_hour: u8) -> OwnerAttempt {
    if failed_this_hour >= MAX_FAILED_CODES {
        OwnerAttempt::Locked
    } else {
        OwnerAttempt::Evaluate
    }
}

/// What a submitted Owner code does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind")]
pub enum CodeDecision {
    /// The code matched a step after the last one used: release, and
    /// consume `step`.
    Release {
        /// The step to record as used.
        step: TotpStep,
    },
    /// No match, a step already used, or a malformed code: a failure that
    /// leaves the Owner under the limit.
    Refuse,
    /// The failure that reaches the limit: end the Pending owner grant and
    /// alert the Owner at once.
    Deny,
    /// The Owner was already locked out: nothing is evaluated or released.
    Locked,
}

/// What a code does: `matched` is the step the shell found among
/// [`candidate_steps`] (None for no match or a malformed code),
/// `last_used` the Owner's last consumed step and `failed_before` the failed
/// codes counted in the last hour before this one.
pub fn accept_code(
    matched: Option<TotpStep>,
    last_used: Option<TotpStep>,
    failed_before: u8,
) -> CodeDecision {
    if attempt_allowed(failed_before) == OwnerAttempt::Locked {
        return CodeDecision::Locked;
    }
    match matched {
        Some(step) if last_used.is_none_or(|used| step > used) => CodeDecision::Release { step },
        _ if failed_before.saturating_add(1) >= MAX_FAILED_CODES => CodeDecision::Deny,
        _ => CodeDecision::Refuse,
    }
}

/// The failed codes that count at `now` are those made after this time:
/// the last hour, never before the epoch.
pub fn failure_window_start(now: UnixSeconds) -> UnixSeconds {
    UnixSeconds::try_from(now.get().saturating_sub(FAILED_CODE_WINDOW_SECS)).unwrap_or(now)
}

/// An Owner alert window that opened after this time is still open at
/// `now`: the last 24 hours, never before the epoch.
pub fn alert_window_since(now: UnixSeconds) -> UnixSeconds {
    UnixSeconds::try_from(now.get().saturating_sub(ALERT_WINDOW_SECS)).unwrap_or(now)
}

/// Whether `code` is exactly six ASCII digits: no spaces, no other digits.
pub fn code_well_formed(code: &str) -> bool {
    code.len() == CODE_DIGITS && code.bytes().all(|b| b.is_ascii_digit())
}

/// Whether a Pending owner grant created at `created_at` has expired at
/// `now`: at exactly ten minutes it has.
pub fn pending_expired(created_at: UnixSeconds, now: UnixSeconds) -> bool {
    now.get().saturating_sub(created_at.get()) >= PENDING_LIFETIME_SECS
}

/// Which TOTP secret checks Owner codes (FER-0012, D-374).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum OwnerTotpSource {
    /// The deploy's `OWNER_TOTP_SECRET`: no Live enrolment, or one a newer
    /// deploy secret outranks (the bootstrap reset).
    Deploy,
    /// The Live enrolment Fermata holds: it was made over the deploy secret
    /// in force now. If the shell can't unseal it, no code is checked (fail
    /// closed); it never falls back to the deploy secret.
    Stored,
    /// No deploy secret: Private scopes are refused (D-330), whatever is
    /// stored.
    Absent,
}

/// A SHA-256 fingerprint as the shell writes it: 64 lower-case hex.
fn fingerprint_well_formed(fp: &str) -> bool {
    fp.len() == 64
        && fp
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Which secret checks Owner codes: `deploy_fingerprint` is the fingerprint
/// of the deploy secret in force (None when it is absent or malformed),
/// `live_replaces` the fingerprint the Live enrolment recorded when it was
/// made (None for no Live enrolment). The stored secret is used only when
/// the two are exactly the same; any other deploy secret outranks it.
pub fn owner_totp_source(
    deploy_fingerprint: Option<&str>,
    live_replaces: Option<&str>,
) -> OwnerTotpSource {
    let Some(deploy) = deploy_fingerprint.filter(|d| fingerprint_well_formed(d)) else {
        return OwnerTotpSource::Absent;
    };
    match live_replaces {
        Some(live) if live == deploy => OwnerTotpSource::Stored,
        _ => OwnerTotpSource::Deploy,
    }
}
