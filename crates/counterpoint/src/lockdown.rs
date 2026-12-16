//! Lockdown, the panic button (FER-0009, D-37): what Lockdown allows, which
//! Grants still work after one, and whether work begun before a Lockdown may
//! still finish.
//!
//! Pure: the shell reads two things from Fermata's `lockdown_events` rows,
//! the newest row's state and the newest `on` row (its D1 time and its id,
//! the Lockdown's mark), and every decision is made here (D-30). D1 sets
//! every time, so nothing here takes a `now`.

use schemars::JsonSchema;
use serde::Serialize;

use crate::claims::UnixSeconds;

/// The newest `lockdown_events` row's state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LockdownRow {
    /// The newest row turned Lockdown on.
    On,
    /// The newest row turned Lockdown off.
    Off,
}

/// The newest `on` row: when D1 wrote it and its id. The id is the
/// Lockdown's mark, always 1 or more.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LockdownStart {
    /// D1's `unixepoch()` when the row was written.
    pub since: UnixSeconds,
    /// The row's id.
    pub mark: u64,
}

/// Lockdown as read from the rows. JSON: `{"kind": "Never"}`,
/// `{"kind": "Off", "since": .., "mark": ..}`, `{"kind": "On", ..}` or
/// `{"kind": "Unknown"}`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind")]
pub enum LockdownState {
    /// No Lockdown has ever been turned on.
    Never,
    /// Off; the latest Lockdown began at `since`.
    Off {
        /// When the latest Lockdown began.
        since: UnixSeconds,
        /// The latest Lockdown's mark.
        mark: u64,
    },
    /// On since `since`.
    On {
        /// When this Lockdown began.
        since: UnixSeconds,
        /// This Lockdown's mark.
        mark: u64,
    },
    /// Rows that disagree with each other. Read fail-closed: everything a
    /// Lockdown refuses is refused, no Grant works and no mark is given.
    Unknown,
}

/// Lockdown from the newest row's state and the newest `on` row. Rows that
/// can't both be true (an `on` row with no Lockdown start, a start with no
/// rows, a mark of 0) are `Unknown`.
pub fn read_lockdown(newest: Option<LockdownRow>, start: Option<LockdownStart>) -> LockdownState {
    match (newest, start) {
        (None, None) => LockdownState::Never,
        (Some(_), Some(s)) if s.mark == 0 => LockdownState::Unknown,
        (Some(LockdownRow::On), Some(s)) => LockdownState::On {
            since: s.since,
            mark: s.mark,
        },
        (Some(LockdownRow::Off), Some(s)) => LockdownState::Off {
            since: s.since,
            mark: s.mark,
        },
        _ => LockdownState::Unknown,
    }
}

/// What a request is, for Lockdown. JSON: its name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum LockdownRequest {
    /// A call to Cadence with a token (the authority's check).
    McpCall,
    /// `/oauth/authorize`, its consent included.
    Authorize,
    /// `/oauth/token`: a code exchange or a refresh.
    Token,
    /// Dynamic client registration.
    Register,
    /// A Sign-in link for an OAuth sign-in.
    OAuthSignInLink,
    /// Releasing a Pending Owner hold with a code.
    OwnerHoldRelease,
    /// A Grants link (D-325).
    GrantsLink,
    /// The Grants page.
    GrantsPage,
    /// Revoking a Grant from the Grants page.
    GrantsRevoke,
    /// The Owner's code step on the Grants page.
    OwnerStep,
    /// Making a backup set.
    BackupSet,
    /// Ending Lockdown.
    Clear,
    /// Pressing the panic button.
    Panic,
}

/// What Lockdown does to a request.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum LockdownVerdict {
    /// Go on.
    Allow,
    /// Refused: Lockdown is on, or can't be read.
    Locked,
}

/// Whether Lockdown lets `request` through. Everything that issues, or
/// calls a Motif, is refused while Lockdown is on or can't be read. Seeing
/// and revoking Grants, the Owner's step, backup sets, the panic button and
/// the clear always go on.
pub fn lockdown_allows(state: &LockdownState, request: LockdownRequest) -> LockdownVerdict {
    use LockdownRequest as R;
    let issues = matches!(
        request,
        R::McpCall
            | R::Authorize
            | R::Token
            | R::Register
            | R::OAuthSignInLink
            | R::OwnerHoldRelease
    );
    let locked = matches!(state, LockdownState::On { .. } | LockdownState::Unknown);
    if issues && locked {
        LockdownVerdict::Locked
    } else {
        LockdownVerdict::Allow
    }
}

/// Whether a Grant granted at `granted_at` still works. A Grant granted at
/// or before the latest Lockdown's start never works again, after the clear
/// too; none works while Lockdown is on or can't be read.
pub fn grant_alive(granted_at: UnixSeconds, state: &LockdownState) -> bool {
    match state {
        LockdownState::Never => true,
        LockdownState::Off { since, .. } => granted_at.get() > since.get(),
        LockdownState::On { .. } | LockdownState::Unknown => false,
    }
}

/// The mark that work begun now carries: the latest Lockdown's mark, or 0
/// before the first. `None` while Lockdown is on or can't be read, so a mark
/// is only ever taken from a read that found Lockdown off.
pub fn lockdown_mark(state: &LockdownState) -> Option<u64> {
    match state {
        LockdownState::Never => Some(0),
        LockdownState::Off { mark, .. } => Some(*mark),
        LockdownState::On { .. } | LockdownState::Unknown => None,
    }
}

/// Whether work that began with mark `seen` may make a Grant now: only when
/// Lockdown is off and no Lockdown began since that work did.
pub fn may_grant(seen: u64, state: &LockdownState) -> bool {
    lockdown_mark(state) == Some(seen)
}

/// What turning Lockdown on or off does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum LockdownSwitch {
    /// Write the row.
    Write,
    /// It is already so: nothing changes.
    Unchanged,
}

/// Whether turning Lockdown on (`on`) or off writes a row. A press is
/// written unless Lockdown is on; a clear only when it is on. Rows that
/// can't be read take a press (the safe side) but never a clear.
pub fn switch_lockdown(state: &LockdownState, on: bool) -> LockdownSwitch {
    let write = match state {
        LockdownState::On { .. } => !on,
        LockdownState::Never | LockdownState::Off { .. } | LockdownState::Unknown => on,
    };
    if write {
        LockdownSwitch::Write
    } else {
        LockdownSwitch::Unchanged
    }
}
