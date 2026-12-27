//! The Owner's browser session (FER-0013, D-426): how long it lives and what
//! ends it. It shows the Owner their own pages and is never a Grant.
//!
//! Pure: the shell reads the row and Lockdown's rows, and asks.

use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::lockdown::{LockdownState, may_grant};

/// The longest an Owner session lives, used or not: 12 hours (D-426).
pub const OWNER_SESSION_SECS: u64 = 12 * 3600;

/// An Owner session unused this long has ended: one hour (D-426).
pub const OWNER_SESSION_IDLE_SECS: u64 = 3600;

/// `last_seen` is written at most this often.
pub const LAST_SEEN_INTERVAL_SECS: u64 = 60;

/// How far a time on a row may lie after `now`: two Workers' clocks differ by
/// a little, and another one may have written the row.
pub const OWNER_CLOCK_SKEW_SECS: u64 = 5;

/// An Owner session as its row holds it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OwnerSession {
    /// When it began. Never changes.
    pub created_at: UnixSeconds,
    /// When it was last used, to within [`LAST_SEEN_INTERVAL_SECS`].
    pub last_seen: UnixSeconds,
    /// The Lockdown mark read when it began.
    pub mark: u64,
}

/// Whether the session still works at `now`: within its life, used within
/// the last hour, and no Lockdown on or begun since it started. A start or a
/// last use more than [`OWNER_CLOCK_SKEW_SECS`] after `now` is refused, so an
/// edited row can't stretch a session.
pub fn owner_session_alive(
    session: &OwnerSession,
    now: UnixSeconds,
    lockdown: &LockdownState,
) -> bool {
    within(session.created_at, OWNER_SESSION_SECS, now)
        && within(session.last_seen, OWNER_SESSION_IDLE_SECS, now)
        && may_grant(session.mark, lockdown)
}

/// Whether `now` lies in the `life` seconds from `from`, clock skew allowed.
fn within(from: UnixSeconds, life: u64, now: UnixSeconds) -> bool {
    from.get() <= now.get().saturating_add(OWNER_CLOCK_SKEW_SECS)
        && now.get().saturating_sub(from.get()) < life
}

/// When a session begun at `created_at` ends at the latest.
pub fn owner_session_ends_at(created_at: UnixSeconds) -> Result<UnixSeconds, CounterpointError> {
    UnixSeconds::try_from(created_at.get().saturating_add(OWNER_SESSION_SECS))
}

/// Whether a use at `now` moves `last_seen`: at most once a minute, and
/// never backwards.
pub fn last_seen_due(last_seen: UnixSeconds, now: UnixSeconds) -> bool {
    now.get()
        .checked_sub(last_seen.get())
        .is_some_and(|age| age >= LAST_SEEN_INTERVAL_SECS)
}
