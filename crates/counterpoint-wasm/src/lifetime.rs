//! Lifetimes (FER-0001, D-240): the Sign-in link state, Grant lifetime and
//! expiry, the Access token's life and whether a Grant may be refreshed.
//! Lifetimes travel as JSON text and are checked by
//! `Lifetimes::from_config` on every call (four small numbers), so no rule
//! runs on an unchecked figure; a refusal never echoes the input.

use counterpoint::{CounterpointError, Lifetimes, LifetimesFields, LinkState, SubjectKind};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};

/// A Subject kind's name, exactly `Visitor` or `Owner`.
fn kind(s: &str) -> Result<SubjectKind, CounterpointError> {
    match s {
        "Visitor" => Ok(SubjectKind::Visitor),
        "Owner" => Ok(SubjectKind::Owner),
        _ => Err(CounterpointError::InvalidName {
            kind: "SubjectKind",
            value: s.chars().take(counterpoint::MAX_ECHO_CHARS).collect(),
        }),
    }
}

/// Lifetimes from config, checked; answers the checked values.
#[wasm_bindgen]
pub fn check_lifetimes(lifetimes_json: &str) -> String {
    answer::<LifetimesFields>(Lifetimes::from_config(lifetimes_json).map(|l| l.fields()))
}

/// The state of a Sign-in link made at `created_at`, at `now`.
#[wasm_bindgen]
pub fn sign_in_link_state(created_at: f64, used: bool, now: f64, lifetimes_json: &str) -> String {
    answer::<LinkState>((|| {
        let c = unix_seconds(created_at)?;
        let n = unix_seconds(now)?;
        let l = Lifetimes::from_config(lifetimes_json)?;
        Ok(counterpoint::sign_in_link_state(c, used, &l, n))
    })())
}

/// How long a Grant for the Subject kind `kind_name` lives.
#[wasm_bindgen]
pub fn grant_lifetime(kind_name: &str, lifetimes_json: &str) -> String {
    answer::<u64>((|| {
        let k = kind(kind_name)?;
        let l = Lifetimes::from_config(lifetimes_json)?;
        Ok(counterpoint::grant_lifetime(k, &l))
    })())
}

/// When a Grant made at `granted_at` for `kind_name` expires.
#[wasm_bindgen]
pub fn grant_expires_at(granted_at: f64, kind_name: &str, lifetimes_json: &str) -> String {
    answer((|| {
        let g = unix_seconds(granted_at)?;
        let k = kind(kind_name)?;
        let l = Lifetimes::from_config(lifetimes_json)?;
        Ok(counterpoint::grant_expires_at(g, k, &l).get())
    })())
}

/// How long an Access token issued at `now` for a Grant expiring at
/// `expires_at` lives, or null when none may be issued.
#[wasm_bindgen]
pub fn access_token_lifetime(expires_at: f64, now: f64, lifetimes_json: &str) -> String {
    answer::<Option<u64>>((|| {
        let e = unix_seconds(expires_at)?;
        let n = unix_seconds(now)?;
        let l = Lifetimes::from_config(lifetimes_json)?;
        Ok(counterpoint::access_token_lifetime(e, n, &l))
    })())
}

/// Whether a Grant expiring at `expires_at` may be refreshed at `now`.
#[wasm_bindgen]
pub fn may_refresh(expires_at: f64, now: f64) -> String {
    answer::<bool>((|| {
        let e = unix_seconds(expires_at)?;
        let n = unix_seconds(now)?;
        Ok(counterpoint::may_refresh(e, n))
    })())
}
