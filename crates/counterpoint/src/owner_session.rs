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
/// the last hour, and no Lockdown on or begun since it started. A time after
/// `now` counts as this moment, as for a Pending owner grant.
pub fn owner_session_alive(
    session: &OwnerSession,
    now: UnixSeconds,
    lockdown: &LockdownState,
) -> bool {
    let since = |t: UnixSeconds| now.get().saturating_sub(t.get());
    since(session.created_at) < OWNER_SESSION_SECS
        && since(session.last_seen) < OWNER_SESSION_IDLE_SECS
        && may_grant(session.mark, lockdown)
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
