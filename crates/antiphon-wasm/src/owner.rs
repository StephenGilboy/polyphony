//! The Owner's Corrections and Marks (ANT-0006): what the write Tools store,
//! what is in effect for a Message once they are counted in, and what the
//! read Tools show of it.

use antiphon_core::{
    CategoryForm, InEffect, InboxEntry, Mark, OwnerView, PublicChange, Standing, StoredCorrection,
    StoredMessage, StoredTriage,
};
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

/// A Stored Message and its two records, each held to its cap and read back
/// bound to the Message.
type Records = (
    StoredMessage,
    Option<StoredTriage>,
    Option<StoredCorrection>,
);

fn records(
    entry: &str,
    stored_text: &str,
    triage: Option<&str>,
    corrected: Option<&str>,
) -> Result<Records, BindingError> {
    fit(
        entry,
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
    Ok((s, triage, corrected))
}

pub(crate) fn in_effect(
    stored_text: &str,
    triage: Option<&str>,
    corrected: Option<&str>,
) -> Result<InEffect, BindingError> {
    let (s, t, c) = records("in_effect", stored_text, triage, corrected)?;
    Ok(antiphon_core::in_effect(&s, t.as_ref(), c.as_ref()))
}

pub(crate) fn inbox_entry(
    stored_text: &str,
    triage: Option<&str>,
    corrected: Option<&str>,
) -> Result<InboxEntry, BindingError> {
    let (s, t, c) = records("inbox_entry", stored_text, triage, corrected)?;
    Ok(antiphon_core::inbox_entry(&s, t.as_ref(), c.as_ref()))
}

pub(crate) fn owner_view(
    v: &str,
    stored_text: &str,
    triage: Option<&str>,
    corrected: Option<&str>,
) -> Result<OwnerView, BindingError> {
    fit("owner_view", &[("vocabulary", v)])?;
    let (s, t, c) = records("owner_view", stored_text, triage, corrected)?;
    let vocabulary = vocabulary(v)?;
    Ok(antiphon_core::owner_view(
        &vocabulary,
        &s,
        t.as_ref(),
        c.as_ref(),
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

/// What `public_changes` answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicChanges {
    /// Every Category's form revision, to find an old Message's labels by.
    pub forms: Vec<CategoryForm>,
    /// Everything a visitor sees that changed, old and new (D-446).
    pub published: Vec<PublicChange>,
}

pub(crate) fn public_changes(
    previous: Option<&str>,
    v: &str,
) -> Result<PublicChanges, BindingError> {
    fit(
        "public_changes",
        &[
            ("previous", previous.unwrap_or_default()),
            ("vocabulary", v),
        ],
    )?;
    let next = vocabulary(v)?;
    let previous = previous
        .map(|p| antiphon_core::check_vocabulary(p).map_err(|_| stored_invalid("previous")))
        .transpose()?;
    Ok(PublicChanges {
        forms: antiphon_core::category_forms(&next),
        published: antiphon_core::public_changes(previous.as_ref(), &next),
    })
}
