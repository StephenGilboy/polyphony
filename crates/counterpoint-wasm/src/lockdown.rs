//! Lockdown's rules (FER-0009, D-37) across WASM. Every entry point takes
//! the rows as Fermata read them: the newest row's state by name (`on`,
//! `off`, or empty for no rows) and the newest `on` row's time and id.
//! Anything that isn't one of those (another name, a time or mark that is
//! not a whole number in range, a row missing its other half) reads as
//! `Unknown`, which fails closed.

use counterpoint::{
    LockdownRequest, LockdownRow, LockdownStart, LockdownState, LockdownSwitch, LockdownVerdict,
    read_lockdown,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};

/// The rows as Lockdown, or `Unknown` for anything that isn't a reading.
pub(crate) fn state(newest: &str, since: Option<f64>, mark: Option<f64>) -> LockdownState {
    let newest = match newest {
        "" => None,
        "on" => Some(LockdownRow::On),
        "off" => Some(LockdownRow::Off),
        _ => return LockdownState::Unknown,
    };
    let start = match (since, mark) {
        (None, None) => None,
        (Some(s), Some(m)) => match (unix_seconds(s), unix_seconds(m)) {
            (Ok(since), Ok(mark)) => Some(LockdownStart {
                since,
                mark: mark.get(),
            }),
            _ => return LockdownState::Unknown,
        },
        _ => return LockdownState::Unknown,
    };
    read_lockdown(newest, start)
}

/// A request by name; a name the rules don't know is taken as a call,
/// which Lockdown refuses, so a shell mistake never gets through.
fn request(name: &str) -> LockdownRequest {
    use LockdownRequest as R;
    match name {
        "Authorize" => R::Authorize,
        "Token" => R::Token,
        "Register" => R::Register,
        "OAuthSignInLink" => R::OAuthSignInLink,
        "OwnerHoldRelease" => R::OwnerHoldRelease,
        "GrantsLink" => R::GrantsLink,
        "GrantsPage" => R::GrantsPage,
        "GrantsRevoke" => R::GrantsRevoke,
        "OwnerStep" => R::OwnerStep,
        "BackupSet" => R::BackupSet,
        "Clear" => R::Clear,
        "Panic" => R::Panic,
        _ => R::McpCall,
    }
}

/// Lockdown as read from the rows.
#[wasm_bindgen]
pub fn lockdown_state(newest: &str, since: Option<f64>, mark: Option<f64>) -> String {
    answer::<LockdownState>(Ok(state(newest, since, mark)))
}

/// Whether Lockdown lets the named request through.
#[wasm_bindgen]
pub fn lockdown_allows(newest: &str, since: Option<f64>, mark: Option<f64>, name: &str) -> String {
    answer::<LockdownVerdict>(Ok(counterpoint::lockdown_allows(
        &state(newest, since, mark),
        request(name),
    )))
}

/// Whether a Grant granted at `granted_at` still works; a time out of range
/// never does.
#[wasm_bindgen]
pub fn grant_alive(newest: &str, since: Option<f64>, mark: Option<f64>, granted_at: f64) -> String {
    let alive = unix_seconds(granted_at)
        .map(|g| counterpoint::grant_alive(g, &state(newest, since, mark)))
        .unwrap_or(false);
    answer::<bool>(Ok(alive))
}

/// The mark work begun now carries, or null while Lockdown is on.
#[wasm_bindgen]
pub fn lockdown_mark(newest: &str, since: Option<f64>, mark: Option<f64>) -> String {
    answer::<Option<u64>>(Ok(counterpoint::lockdown_mark(&state(newest, since, mark))))
}

/// Whether work begun with mark `seen` may make a Grant now; a mark out of
/// range never may.
#[wasm_bindgen]
pub fn may_grant(newest: &str, since: Option<f64>, mark: Option<f64>, seen: f64) -> String {
    let may = unix_seconds(seen)
        .map(|s| counterpoint::may_grant(s.get(), &state(newest, since, mark)))
        .unwrap_or(false);
    answer::<bool>(Ok(may))
}

/// Whether turning Lockdown on (`on`) or off writes a row.
#[wasm_bindgen]
pub fn switch_lockdown(newest: &str, since: Option<f64>, mark: Option<f64>, on: bool) -> String {
    answer::<LockdownSwitch>(Ok(counterpoint::switch_lockdown(
        &state(newest, since, mark),
        on,
    )))
}
