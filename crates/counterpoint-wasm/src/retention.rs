//! The retention rules (FER-0010, D-39) across WASM. Times are Unix seconds
//! as D1 gives them. Anything that isn't a reading of the rows (a time out
//! of range, Grant lists of different lengths) answers `Keep`, so a shell
//! mistake never deletes a Subject.

use counterpoint::{
    CounterpointError, ForgetAllowed, GrantSpan, OwnerSubject, RetentionRecord, SubjectId,
    SubjectRetention, UnixSeconds,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};

/// The configured Owner's SubjectId, if one is configured.
fn owner(s: Option<String>) -> Result<Option<OwnerSubject>, CounterpointError> {
    s.as_deref().map(OwnerSubject::try_from).transpose()
}

/// The newest time a record of kind `record` (its JSON name) may have and
/// be due at `now`, or null for the records that go with their Subject.
#[wasm_bindgen]
pub fn retention_cutoff(record: &str, now: f64) -> String {
    answer::<Option<UnixSeconds>>((|| {
        let record = RetentionRecord::try_from(record)?;
        Ok(counterpoint::retention_cutoff(record, unix_seconds(now)?))
    })())
}

/// For a record that counts from its own Grant's end: a Grant granted at
/// or before this time has lapsed long enough for the record to be due, or
/// null for any other record.
#[wasm_bindgen]
pub fn lapsed_grant_cutoff(record: &str, now: f64) -> String {
    answer::<Option<UnixSeconds>>((|| {
        let record = RetentionRecord::try_from(record)?;
        Ok(counterpoint::lapsed_grant_cutoff(
            record,
            unix_seconds(now)?,
        ))
    })())
}

/// The run's Subject candidates have no `granted` entry after this time.
#[wasm_bindgen]
pub fn subject_candidate_cutoff(now: f64) -> String {
    answer::<UnixSeconds>(unix_seconds(now).map(counterpoint::subject_candidate_cutoff))
}

/// With the candidate cutoff, the run's exact Subject filter: a Subject
/// with a Grant granted after this time and not ended by the candidate
/// cutoff is not due.
#[wasm_bindgen]
pub fn subject_live_grant_cutoff(now: f64) -> String {
    answer::<UnixSeconds>(unix_seconds(now).map(counterpoint::subject_live_grant_cutoff))
}

/// The Grants as spans: `granted[i]` with `ended[i]`, where `-1` means no
/// end entry. `None` for anything else.
fn spans(granted: &[f64], ended: &[f64]) -> Option<Vec<GrantSpan>> {
    if granted.len() != ended.len() {
        return None;
    }
    granted
        .iter()
        .zip(ended)
        .map(|(&g, &e)| {
            let ended_at = if e == -1.0 {
                None
            } else {
                Some(unix_seconds(e).ok()?)
            };
            Some(GrantSpan {
                granted_at: unix_seconds(g).ok()?,
                ended_at,
            })
        })
        .collect()
}

/// Whether the run may delete the Subject `subject_id`, made at
/// `created_at`, with its Grants' `granted` times and end times (`-1` for
/// none). An id that isn't a SubjectId, or an Owner that isn't one, is
/// refused; any time out of range answers `Keep`.
#[wasm_bindgen]
pub fn subject_forgettable(
    subject_id: &str,
    owner_id: Option<String>,
    created_at: f64,
    granted: Vec<f64>,
    ended: Vec<f64>,
    now: f64,
) -> String {
    answer::<SubjectRetention>((|| {
        let who = SubjectId::try_from(subject_id)?;
        let o = owner(owner_id)?;
        let read = (|| {
            Some((
                unix_seconds(created_at).ok()?,
                spans(&granted, &ended)?,
                unix_seconds(now).ok()?,
            ))
        })();
        Ok(match read {
            Some((created, grants, now)) => {
                counterpoint::subject_forgettable(&who, o.as_ref(), created, &grants, now)
            }
            None => SubjectRetention::Keep,
        })
    })())
}

/// Whether Forget me may erase `subject_id`: never the configured Owner.
#[wasm_bindgen]
pub fn forget_allowed(subject_id: &str, owner_id: Option<String>) -> String {
    answer::<ForgetAllowed>((|| {
        let who = SubjectId::try_from(subject_id)?;
        let o = owner(owner_id)?;
        Ok(counterpoint::forget_allowed(&who, o.as_ref()))
    })())
}
