//! The Owner's browser session and Confirmations (FER-0013, D-426) across
//! WASM. A time or mark that isn't a whole number in range ends the session,
//! and refuses the Confirmation; so does a kind the list doesn't hold.

use counterpoint::{
    ConfirmationEvent, ConfirmationKind, ConfirmationPage, ConfirmationState, ConfirmationStep,
    ConfirmationTimes, CounterpointError, OwnerSession, UnixSeconds,
};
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

/// What a Confirmation opened with these says and where it returns to, or
/// why it can't be opened. The counts are a JSON object's text.
#[wasm_bindgen]
pub fn check_confirmation(kind: &str, digest: &str, counts_json: &str) -> String {
    answer::<ConfirmationPage>(counterpoint::check_confirmation(kind, digest, counts_json))
}

/// Where the Confirmation with these times stands; a broken one has ended.
fn standing(
    opened_at: f64,
    confirmed_at: Option<f64>,
    used_at: Option<f64>,
    session_alive: bool,
    now: f64,
) -> ConfirmationState {
    let read = || -> Result<ConfirmationState, CounterpointError> {
        let times = ConfirmationTimes {
            opened_at: unix_seconds(opened_at)?,
            confirmed_at: confirmed_at.map(unix_seconds).transpose()?,
            used_at: used_at.map(unix_seconds).transpose()?,
        };
        Ok(counterpoint::confirmation_state(
            &times,
            session_alive,
            unix_seconds(now)?,
        ))
    };
    read().unwrap_or(ConfirmationState::Ended)
}

fn step(kind: &str, state: ConfirmationState, event: ConfirmationEvent) -> String {
    answer::<ConfirmationStep>(Ok(ConfirmationKind::try_from(kind)
        .map_or(ConfirmationStep::Refused, |kind| {
            counterpoint::confirmation_step(kind, state, event)
        })))
}

/// What sending the confirm form does to a stored Confirmation of `kind`.
#[wasm_bindgen]
pub fn confirm_step(
    kind: &str,
    opened_at: f64,
    confirmed_at: Option<f64>,
    used_at: Option<f64>,
    session_alive: bool,
    now: f64,
) -> String {
    let state = standing(opened_at, confirmed_at, used_at, session_alive, now);
    step(kind, state, ConfirmationEvent::Confirm)
}

/// What using a stored Confirmation of `kind` as `asked` does.
#[wasm_bindgen]
pub fn use_step(
    kind: &str,
    asked: &str,
    opened_at: f64,
    confirmed_at: Option<f64>,
    used_at: Option<f64>,
    session_alive: bool,
    now: f64,
) -> String {
    let state = standing(opened_at, confirmed_at, used_at, session_alive, now);
    let asked = ConfirmationKind::try_from(asked).ok();
    step(kind, state, ConfirmationEvent::Use(asked))
}
