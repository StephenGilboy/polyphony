//! Proposing (REP-0004 `propose` and `my_proposals`, REP-0005 `proposals`
//! and `import`): a Proposal is checked by the core's `check_proposal`
//! (both nets, D-347) and stored only as the core's Stored Proposal; a
//! stored one comes back only through `read_stored_proposal`. The
//! security-change flag is always the core's `security_change` over the
//! call's own config and Records, so it is recomputed at every call and
//! can change between calls; `publish` is the one that enforces it
//! (REP-0002 plan, PR 3b and 3c).

use repertoire_core::{
    Basis, ClientLabel, Date, Environment, LessonId, ProposalRef, Record, SourceLabel,
    StoredProposal, Theme, Title, check_proposal, deployable, read_stored_proposal,
    security_change, split_closest,
};
use schemars::JsonSchema;
use serde::Serialize;

use repertoire_core::limits::MAX_LIKELY_DUPLICATES;

use crate::caps::fit;
use crate::config::read as read_config;
use crate::envelope::{BindingError, too_large};
use crate::reading::{records, records_as};
use crate::wire::{context, environment};

/// A new Proposal: the exact bytes to store, its reference and whether it
/// touches a security control today.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Proposed {
    /// The bytes `StoredProposal::to_bytes` wrote, as text; store exactly
    /// these.
    pub stored: String,
    /// The Proposal's reference, `P-` and ten base32 characters.
    pub reference: ProposalRef,
    /// The core's `security_change` over this call's config and Records.
    pub security_change: bool,
}

/// One of the proposer's own Proposals, as `my_proposals` lists it: the
/// reference, the proposer's own title and the day.
#[derive(Debug, Serialize, JsonSchema)]
pub struct MyProposal {
    /// The reference.
    pub reference: ProposalRef,
    /// The title the proposer wrote.
    pub title: Title,
    /// The day it was proposed.
    pub proposed: Date,
}

/// A Stored Proposal as the Owner's list shows it. No title, text or
/// review note: nothing an agent wrote, so nothing in the list can carry
/// instructions to the Owner's model (B23).
#[derive(Debug, Serialize, JsonSchema)]
pub struct ProposalSummary {
    /// The reference.
    pub reference: ProposalRef,
    /// Its Themes, as checked when proposed.
    pub themes: Vec<Theme>,
    /// Its Basis.
    pub basis: Basis,
    /// Its Source label, as checked when proposed.
    pub source_label: SourceLabel,
    /// The client that proposed it.
    pub client: ClientLabel,
    /// The day it was proposed.
    pub proposed: Date,
    /// The core's `security_change` over this call's config and Records.
    pub security_change: bool,
    /// The published Lessons it likely repeats: of the up to three the
    /// Worker found with `duplicate_words`, those that share enough of its
    /// telling words (FU-865), in the order found.
    pub likely_duplicates: Vec<LessonId>,
    /// The rest of the Lessons found, in that order: the closest in the
    /// library, with too little in common to call duplicates.
    pub closest_lessons: Vec<LessonId>,
}

/// One stored Proposal, the exact bytes the core wrote as the argument
/// itself: failing the reader `StoredInvalid` with no index and nothing
/// from it; synthetic in production the core's rule. Callers hold it to
/// its cap first (`fit`), which gives the same answer.
pub(crate) fn stored_proposal(
    text: &str,
    env: Environment,
) -> Result<StoredProposal, BindingError> {
    let invalid = || BindingError::StoredInvalid {
        argument: "stored".to_owned(),
        index: None,
    };
    let stored = read_stored_proposal(text.as_bytes()).map_err(|_| invalid())?;
    deployable(&stored, env).map_err(|rule| BindingError::rule("stored", rule))?;
    Ok(stored)
}

pub(crate) fn propose(
    config: &str,
    proposal: &str,
    stored_records: &str,
    context_text: &str,
) -> Result<Proposed, BindingError> {
    fit(
        "propose",
        &[
            ("config", config),
            ("proposal", proposal),
            ("records", stored_records),
            ("context", context_text),
        ],
    )?;
    let ctx = context(context_text)?;
    let config = read_config(config, ctx.environment)?;
    let nets = ctx.nets();
    let proposal = check_proposal(proposal.as_bytes(), &config, &nets)
        .map_err(|problems| BindingError::refused("proposal", problems))?;
    deployable(&proposal, ctx.environment).map_err(|rule| BindingError::rule("proposal", rule))?;
    let records = records(stored_records, ctx.environment)?;
    let refs: Vec<&Record> = records.iter().collect();
    let flag = security_change(proposal.text(), &config, &refs);
    let client = ClientLabel::from_name(ctx.client_name.as_deref(), &ctx.client_id, &nets);
    let stored = StoredProposal::new(
        proposal,
        ProposalRef::from_random(ctx.random),
        client,
        ctx.today,
    );
    let bytes = String::from_utf8(stored.to_bytes()).map_err(|_| BindingError::Internal)?;
    Ok(Proposed {
        stored: bytes,
        reference: stored.reference(),
        security_change: flag,
    })
}

pub(crate) fn my_proposal(stored: &str, env: &str) -> Result<MyProposal, BindingError> {
    fit("my_proposal", &[("stored", stored), ("environment", env)])?;
    let stored = stored_proposal(stored, environment(env)?)?;
    Ok(MyProposal {
        reference: stored.reference(),
        title: stored.proposal().text().title.clone(),
        proposed: stored.proposed(),
    })
}

pub(crate) fn proposal_summary(
    config: &str,
    stored: &str,
    stored_records: &str,
    duplicates: &str,
    env: &str,
) -> Result<ProposalSummary, BindingError> {
    fit(
        "proposal_summary",
        &[
            ("config", config),
            ("stored", stored),
            ("records", stored_records),
            ("duplicates", duplicates),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let stored = stored_proposal(stored, env)?;
    let records = records(stored_records, env)?;
    let found = records_as(duplicates, "duplicates", env)?;
    if found.len() > MAX_LIKELY_DUPLICATES {
        return Err(too_large("duplicates"));
    }
    let refs: Vec<&Record> = records.iter().collect();
    let text = stored.proposal().text();
    let closest = split_closest(text, &found.iter().collect::<Vec<_>>());
    Ok(ProposalSummary {
        reference: stored.reference(),
        themes: text.themes.clone(),
        basis: text.basis,
        source_label: text.source_label.clone(),
        client: stored.client().clone(),
        proposed: stored.proposed(),
        security_change: security_change(text, &config, &refs),
        likely_duplicates: closest.likely_duplicates,
        closest_lessons: closest.closest_lessons,
    })
}
