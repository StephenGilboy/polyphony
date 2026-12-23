//! The Owner's Corrections and Marks (ANT-0006): what the write Tools store,
//! and what is in effect for a Message once they are counted in.

use antiphon_core::{InEffect, Mark, Standing, StoredCorrection, StoredMessage};
use counterpoint::SubjectId;
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::envelope::{BindingError, invalid_wire, stored_invalid, written};
use crate::send::vocabulary;
use crate::triage::{record, stored};

/// What `correct` answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Corrected {
    /// The Stored correction's canonical bytes (UTF-8 JSON text), to keep as
    /// given. The same text as before means nothing changed.
    pub stored_correction: String,
}

fn correction(
    text: &str,
    s: &StoredMessage,
    argument: &str,
) -> Result<StoredCorrection, BindingError> {
    antiphon_core::read_stored_correction(text.as_bytes(), s).map_err(|_| stored_invalid(argument))
}

pub(crate) fn correct(
    v: &str,
    stored_text: &str,
    previous: Option<&str>,
    change: &str,
) -> Result<Corrected, BindingError> {
    fit(
        "correct",
        &[
            ("vocabulary", v),
            ("stored", stored_text),
            ("previous", previous.unwrap_or_default()),
            ("change", change),
        ],
    )?;
    let vocabulary = vocabulary(v)?;
    let s = stored(stored_text)?;
    let previous = previous
        .map(|p| correction(p, &s, "previous"))
        .transpose()?;
    let (_, bytes) = antiphon_core::correct(&vocabulary, &s, previous.as_ref(), change)
        .map_err(|p| BindingError::refused("change", p))?;
    Ok(Corrected {
        stored_correction: written(bytes)?,
    })
}

pub(crate) fn in_effect(
    stored_text: &str,
    triage: Option<&str>,
    corrected: Option<&str>,
) -> Result<InEffect, BindingError> {
    fit(
        "in_effect",
        &[
            ("stored", stored_text),
            ("triage", triage.unwrap_or_default()),
            ("correction", corrected.unwrap_or_default()),
        ],
    )?;
    let s = stored(stored_text)?;
    let triage = triage.map(|t| record(t, &s)).transpose()?;
    let corrected = corrected
        .map(|c| correction(c, &s, "correction"))
        .transpose()?;
    Ok(antiphon_core::in_effect(
        &s,
        triage.as_ref(),
        corrected.as_ref(),
    ))
}

pub(crate) fn standing(mark: &str, handled: bool) -> Result<Standing, BindingError> {
    fit("standing", &[("mark", mark)])?;
    let mark = Mark::parse(mark).ok_or_else(|| invalid_wire("mark"))?;
    Ok(antiphon_core::standing(mark, handled))
}

pub(crate) fn marked_sender(stored_text: &str) -> Result<SubjectId, BindingError> {
    fit("marked_sender", &[("stored", stored_text)])?;
    antiphon_core::marked_sender(&stored(stored_text)?)
        .cloned()
        .ok_or(BindingError::ChatSender)
}
