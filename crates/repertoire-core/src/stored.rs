//! Stored Proposals and Sketches, read back without the config (REP-0002).
//!
//! The Worker keeps exactly the bytes these types' `to_bytes` writes and
//! hands them back; only [`read_stored_proposal`] and [`read_sketch`] turn
//! them into values again. Like [`read_record`](crate::read_record), the
//! readers check every field by its own type and cap, Themes, the Source
//! label and Evidence hosts by spelling only, don't re-run the nets (they
//! ran when the value was written), and refuse any other spelling as
//! `not_canonical`.

use schemars::JsonSchema;
use serde::Serialize;

use crate::client::ClientLabel;
use crate::config::ShelfName;
use crate::error::{Problems, RepertoireError, Rule};
use crate::ids::{ProposalRef, SketchRef};
use crate::json::{J, object, read};
use crate::lesson::{Date, Proposal, TEXT_FIELDS, approved_text, optional_flag, text, themes_at};
use crate::limits::{MAX_SKETCH_BYTES, MAX_STORED_PROPOSAL_BYTES, MAX_STORED_SKETCH_BYTES};
use crate::sketch::{Sketch, SketchText};
use crate::synthetic::Synthetic;
use crate::text::{ReviewNote, SketchTitle};

/// A Proposal as the Worker stores it: with its random reference, the
/// client that proposed it and the day (GLOSSARY, Stored Proposal). Its
/// state (open, declined, approved) is the Worker's, not a rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct StoredProposal {
    reference: ProposalRef,
    client: ClientLabel,
    proposed: Date,
    proposal: Proposal,
}

impl StoredProposal {
    /// A checked Proposal with its reference, client and day.
    pub fn new(
        proposal: Proposal,
        reference: ProposalRef,
        client: ClientLabel,
        proposed: Date,
    ) -> Self {
        Self {
            reference,
            client,
            proposed,
            proposal,
        }
    }
    /// The reference.
    pub fn reference(&self) -> ProposalRef {
        self.reference
    }
    /// The client that proposed it.
    pub fn client(&self) -> &ClientLabel {
        &self.client
    }
    /// The day it was proposed.
    pub fn proposed(&self) -> Date {
        self.proposed
    }
    /// The Proposal.
    pub fn proposal(&self) -> &Proposal {
        &self.proposal
    }
    /// The exact bytes it is stored as.
    pub fn to_bytes(&self) -> Vec<u8> {
        // Serialising can't fail: every field is a string, a bool, an enum
        // or a list of them.
        serde_json::to_vec(self).unwrap_or_default()
    }
}

impl Synthetic for StoredProposal {
    fn is_synthetic(&self) -> bool {
        self.proposal.is_synthetic()
    }
}

impl Sketch {
    /// The exact bytes a Sketch is stored as, which [`read_sketch`] reads
    /// back.
    pub fn to_bytes(&self) -> Vec<u8> {
        // As above: serialising can't fail.
        serde_json::to_vec(self).unwrap_or_default()
    }
}

const PROPOSAL_KNOWN: &[&str] = &[
    "reference",
    "client",
    "proposed",
    "proposal",
    "kind",
    "label",
    "text",
    "review_note",
    "from_sketch",
    "synthetic",
    "title",
    "what_happened",
    "what_we_learned",
    "applies_when",
    "themes",
    "basis",
    "evidence",
    "source_label",
    "happened",
    "supersedes",
    "audience",
    "link",
    "described",
    "id",
];

const SKETCH_KNOWN: &[&str] = &[
    "id",
    "shelf",
    "title",
    "text",
    "themes",
    "written",
    "client",
    "synthetic",
    "kind",
    "label",
];

/// Reads a stored Proposal back, config-free; any other spelling of a
/// valid one is `not_canonical`.
pub fn read_stored_proposal(bytes: &[u8]) -> Result<StoredProposal, Vec<RepertoireError>> {
    let v = read(bytes, MAX_STORED_PROPOSAL_BYTES, PROPOSAL_KNOWN)?;
    let mut p = Problems::new();
    let stored = stored_proposal(&mut p, &v);
    canonical(p, stored, bytes, StoredProposal::to_bytes)
}

/// Reads a stored Sketch back, config-free; any other spelling of a valid
/// one is `not_canonical`.
pub fn read_sketch(bytes: &[u8]) -> Result<Sketch, Vec<RepertoireError>> {
    let v = read(bytes, MAX_STORED_SKETCH_BYTES, SKETCH_KNOWN)?;
    let mut p = Problems::new();
    let sketch = sketch(&mut p, &v);
    canonical(p, sketch, bytes, Sketch::to_bytes)
}

/// The value, if it was read without a problem and writes back to exactly
/// `bytes`.
pub(crate) fn canonical<T>(
    p: Problems,
    value: Option<T>,
    bytes: &[u8],
    write: fn(&T) -> Vec<u8>,
) -> Result<T, Vec<RepertoireError>> {
    match value {
        Some(v) if p.is_empty() => {
            if write(&v) == bytes {
                Ok(v)
            } else {
                Err(vec![RepertoireError::new("$", Rule::NotCanonical)])
            }
        }
        _ => Err(p.into_vec()),
    }
}

fn stored_proposal(p: &mut Problems, v: &J) -> Option<StoredProposal> {
    let o = object(
        p,
        v,
        "$",
        &["reference", "client", "proposed", "proposal"],
        &[],
    )?;
    let reference = text(p, o.get("reference"), "$.reference", ProposalRef::parse);
    let client = o
        .get("client")
        .and_then(|v| ClientLabel::read(p, v, "$.client"));
    let proposed = text(p, o.get("proposed"), "$.proposed", Date::parse);
    let proposal = o.get("proposal").and_then(|v| {
        let o = object(
            p,
            v,
            "$.proposal",
            &["text"],
            &["review_note", "from_sketch", "synthetic"],
        )?;
        let approved = o.get("text").and_then(|t| {
            let t = object(p, t, "$.proposal.text", TEXT_FIELDS, &[])?;
            approved_text(p, &t, "$.proposal.text", None)
        });
        let review_note = match o.get("review_note") {
            None => Some(None),
            Some(v) => text(p, Some(v), "$.proposal.review_note", ReviewNote::check).map(Some),
        };
        let from_sketch = match o.get("from_sketch") {
            None => Some(None),
            Some(v) => text(p, Some(v), "$.proposal.from_sketch", SketchRef::parse).map(Some),
        };
        let synthetic = optional_flag(p, o.get("synthetic"), "$.proposal.synthetic");
        Some(Proposal {
            text: approved?,
            review_note: review_note?,
            from_sketch: from_sketch?,
            synthetic: synthetic?,
        })
    });
    Some(StoredProposal {
        reference: reference?,
        client: client?,
        proposed: proposed?,
        proposal: proposal?,
    })
}

fn sketch(p: &mut Problems, v: &J) -> Option<Sketch> {
    let o = object(
        p,
        v,
        "$",
        &[
            "id", "shelf", "title", "text", "themes", "written", "client",
        ],
        &["synthetic"],
    )?;
    let id = text(p, o.get("id"), "$.id", SketchRef::parse);
    let shelf = text(p, o.get("shelf"), "$.shelf", ShelfName::check);
    let title = text(p, o.get("title"), "$.title", SketchTitle::check);
    let body = text(p, o.get("text"), "$.text", SketchText::check).and_then(|t| {
        if t.as_str().len() > MAX_SKETCH_BYTES {
            p.push(RepertoireError::new("$.text", Rule::TooLong));
            None
        } else {
            Some(t)
        }
    });
    let themes = o
        .get("themes")
        .and_then(|v| themes_at(p, v, "$.themes", None, 0));
    let written = text(p, o.get("written"), "$.written", Date::parse);
    let client = o
        .get("client")
        .and_then(|v| ClientLabel::read(p, v, "$.client"));
    let synthetic = optional_flag(p, o.get("synthetic"), "$.synthetic");
    Some(Sketch {
        id: id?,
        shelf: shelf?,
        title: title?,
        text: body?,
        themes: themes?,
        written: written?,
        client: client?,
        synthetic: synthetic?,
    })
}
