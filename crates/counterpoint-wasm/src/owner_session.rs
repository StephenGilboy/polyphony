//! The Owner's browser session (FER-0013, D-426) across WASM. A time or mark
//! that isn't a whole number in range ends the session.

use counterpoint::{CounterpointError, OwnerSession, UnixSeconds};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};
use crate::lockdown::state as lockdown;

/// Whether an Owner session still works at `now`, given Lockdown's rows as
/// `lockdown_state` takes them.
#[wasm_bindgen]
pub fn owner_session_alive(
    created_at: f64,
    last_seen: f64,
    mark: f64,
    now: f64,
    newest: &str,
    lockdown_since: Option<f64>,
    lockdown_mark: Option<f64>,
) -> String {
    let alive = || -> Result<bool, CounterpointError> {
        let session = OwnerSession {
            created_at: unix_seconds(created_at)?,
            last_seen: unix_seconds(last_seen)?,
            mark: unix_seconds(mark)?.get(),
        };
        Ok(counterpoint::owner_session_alive(
            &session,
            unix_seconds(now)?,
            &lockdown(newest, lockdown_since, lockdown_mark),
        ))
    };
    answer::<bool>(Ok(alive().unwrap_or(false)))
}

/// When a session begun at `created_at` ends at the latest.
#[wasm_bindgen]
pub fn owner_session_ends_at(created_at: f64) -> String {
    answer::<UnixSeconds>(unix_seconds(created_at).and_then(counterpoint::owner_session_ends_at))
}

/// Whether a use at `now` moves `last_seen`.
#[wasm_bindgen]
pub fn last_seen_due(last_seen: f64, now: f64) -> String {
    answer::<bool>(
        unix_seconds(last_seen)
            .and_then(|seen| Ok(counterpoint::last_seen_due(seen, unix_seconds(now)?))),
    )
}
