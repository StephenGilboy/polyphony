//! The Owner code rules (FER-0007, D-34): the candidate steps, whether a
//! code may be evaluated, what a code does, its shape and a Pending owner
//! grant's expiry. Times, steps and counts travel as whole, non-negative
//! numbers no larger than 2^53 - 1; anything else is refused, never rounded.

use counterpoint::{
    CodeDecision, CounterpointError, HeldRequest, HeldRequestState, InboxTry, OwnerAttempt,
    OwnerCodeUse, OwnerProof, OwnerTotpSource, RequestBegan, TotpStep, UnixSeconds,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};
use crate::lockdown::state as lockdown;

/// A step number, checked as a whole number in JavaScript's safe range.
fn step(n: f64) -> Result<TotpStep, CounterpointError> {
    unix_seconds(n).map(|s| TotpStep(u64::from(s)))
}

/// A failed-code count; any count past 255 is still past the limit.
fn count(n: f64) -> Result<u8, CounterpointError> {
    unix_seconds(n).map(|c| u8::try_from(u64::from(c)).unwrap_or(u8::MAX))
}

/// The steps a code entered at `now` may match: before, current, after.
#[wasm_bindgen]
pub fn candidate_steps(now: f64) -> String {
    answer::<[TotpStep; 3]>(unix_seconds(now).map(counterpoint::candidate_steps))
}

/// Whether a code may be evaluated after `failed_this_hour` failures.
#[wasm_bindgen]
pub fn attempt_allowed(failed_this_hour: f64) -> String {
    answer::<OwnerAttempt>(count(failed_this_hour).map(counterpoint::attempt_allowed))
}

/// What a code does: the step the shell matched (if any), the last used
/// step (if any) and the failed codes counted before this one.
#[wasm_bindgen]
pub fn accept_code(matched: Option<f64>, last_used: Option<f64>, failed_before: f64) -> String {
    answer::<CodeDecision>((|| {
        let m = matched.map(step).transpose()?;
        let l = last_used.map(step).transpose()?;
        Ok(counterpoint::accept_code(m, l, count(failed_before)?))
    })())
}

/// Whether `code` is exactly six ASCII digits.
#[wasm_bindgen]
pub fn code_well_formed(code: &str) -> String {
    answer::<bool>(Ok(counterpoint::code_well_formed(code)))
}

/// Whether a Pending owner grant made at `created_at` has expired at `now`.
#[wasm_bindgen]
pub fn pending_expired(created_at: f64, now: f64) -> String {
    answer::<bool>((|| {
        let c: UnixSeconds = unix_seconds(created_at)?;
        Ok(counterpoint::pending_expired(c, unix_seconds(now)?))
    })())
}

/// The time after which failed codes still count at `now`: the last hour.
#[wasm_bindgen]
pub fn failure_window_start(now: f64) -> String {
    answer::<UnixSeconds>(unix_seconds(now).map(counterpoint::failure_window_start))
}

/// The time after which an Owner alert window is still open at `now`: the last 24 hours.
#[wasm_bindgen]
pub fn alert_window_since(now: f64) -> String {
    answer::<UnixSeconds>(unix_seconds(now).map(counterpoint::alert_window_since))
}

/// Which secret checks Owner codes (FER-0012, D-374): the deploy secret's
/// fingerprint (absent when it is absent) and the Live enrolment's recorded
/// one (absent for none).
#[wasm_bindgen]
pub fn owner_totp_source(
    deploy_fingerprint: Option<String>,
    live_replaces: Option<String>,
) -> String {
    answer::<OwnerTotpSource>(Ok(counterpoint::owner_totp_source(
        deploy_fingerprint.as_deref(),
        live_replaces.as_deref(),
    )))
}

/// The Owner proof this use of an Owner code would make, which takes an inbox
/// code first, or null (FER-0019, D-441). `kind` is the Confirmation's kind
/// for `confirm` and absent for every other use.
#[wasm_bindgen]
pub fn needs_inbox(use_name: &str, kind: Option<String>) -> String {
    answer::<Option<OwnerProof>>(
        OwnerCodeUse::from_names(use_name, kind.as_deref()).map(counterpoint::needs_inbox),
    )
}

/// The Owner proof a stored purpose names, or why it is none.
#[wasm_bindgen]
pub fn owner_proof(purpose: &str) -> String {
    answer::<OwnerProof>(OwnerProof::try_from(purpose))
}

/// The kind of Owner step a stored `began_with` names, or why it is none.
#[wasm_bindgen]
pub fn request_began(name: &str) -> String {
    answer::<RequestBegan>(RequestBegan::try_from(name))
}

/// Where a Held owner request stands at `now`: the row as a JSON object, the
/// fingerprint of the deploy secret in force (absent for none), and
/// Lockdown's rows as `lockdown_state` takes them. A broken row or time is
/// one that is over.
#[wasm_bindgen]
pub fn held_request_state(
    request_json: &str,
    deploy_fingerprint: Option<String>,
    now: f64,
    newest: &str,
    lockdown_since: Option<f64>,
    lockdown_mark: Option<f64>,
) -> String {
    let read = || -> Option<HeldRequestState> {
        let request: HeldRequest = serde_json::from_str(request_json).ok()?;
        Some(counterpoint::held_request_state(
            &request,
            deploy_fingerprint.as_deref(),
            &lockdown(newest, lockdown_since, lockdown_mark),
            unix_seconds(now).ok()?,
        ))
    };
    answer::<HeldRequestState>(Ok(read().unwrap_or(HeldRequestState::Used)))
}

/// What a typed inbox code does once its try is counted; `tries` includes it.
#[wasm_bindgen]
pub fn inbox_try(tries: f64, matched: bool) -> String {
    answer::<InboxTry>(count(tries).map(|n| counterpoint::inbox_try(n, matched)))
}

/// A typed inbox code in its normal form, or null when it isn't one.
#[wasm_bindgen]
pub fn normalise_inbox_code(typed: &str) -> String {
    answer::<Option<String>>(Ok(counterpoint::normalise_inbox_code(typed)))
}

/// An inbox code as the mail shows it, or null when it isn't one.
#[wasm_bindgen]
pub fn display_inbox_code(code: &str) -> String {
    answer::<Option<String>>(Ok(counterpoint::display_inbox_code(code)))
}
