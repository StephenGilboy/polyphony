//! What an agent handed in, told apart from the Owner's own import
//! (REP-0004, D-465).
//!
//! Until a page shows the Owner a Proposal's whole text, one an agent handed
//! in can't be approved: [`crate::approval_form`] and [`crate::publish`] both
//! refuse it. Who made a Proposal is not in its stored bytes. The Worker keeps
//! it in the row beside them and passes it at every call, as [`MadeBy`].
//!
//! An import isn't a way round. The Worker refuses one whose title or What we
//! learned gives the same [`compare_key`] as an agent's Proposal, and the
//! Owner is told of one that is only close to it ([`close_to_agents`]).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{Problems, RepertoireError, Rule};
use crate::fold::{fold, readings};
use crate::ids::ProposalRef;
use crate::json::{object, read};
use crate::lesson::{ApprovedText, Date, text};
use crate::limits::{MAX_CLOSE_AGENT_PROPOSALS, MAX_EMPTIED_PROPOSAL_BYTES};
use crate::reading::{shares_enough, telling_words};
use crate::stored::StoredProposal;
use crate::text::{AppliesWhen, Title, WhatWeLearned};

/// Which Tool made a Proposal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MadeBy {
    /// The Owner's `repertoire.import`.
    Import,
    /// An agent's `repertoire.propose`.
    Propose,
}

impl MadeBy {
    /// Reads the word a row holds. Any other is refused (`wrong_type`), never
    /// taken for an import.
    pub fn parse(s: &str) -> Result<Self, Rule> {
        match s {
            "import" => Ok(Self::Import),
            "propose" => Ok(Self::Propose),
            _ => Err(Rule::WrongType),
        }
    }

    /// `handed_in_by_agent` for an agent's: nothing it handed in is approved
    /// until a page shows all of it (D-465).
    pub(crate) fn approvable(self) -> Result<(), Rule> {
        match self {
            Self::Import => Ok(()),
            Self::Propose => Err(Rule::HandedInByAgent),
        }
    }
}

/// `text` as two Proposals' titles, or their What we learned, are compared:
/// folded, and only its letters and digits, so letter case, spacing,
/// punctuation and look-alike letters don't count. Empty for a text with no
/// letter or digit, and an empty key matches nothing.
pub fn compare_key(text: &str) -> String {
    fold(text).chars().filter(|c| c.is_alphanumeric()).collect()
}

/// What of an agent's Proposal an import is compared with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentText {
    /// Its reference.
    pub reference: ProposalRef,
    /// Its title.
    pub title: Title,
    /// Its What we learned.
    pub what_we_learned: WhatWeLearned,
    /// Its Applies when.
    pub applies_when: AppliesWhen,
}

/// Where a Proposal came from, as [`crate::approval_form`] needs it.
#[derive(Debug, Clone, Copy)]
pub struct Origin<'a> {
    /// Which Tool made it.
    pub made_by: MadeBy,
    /// The agents' Proposals that still have their text, newest first.
    pub agents: &'a [AgentText],
}

/// The telling words of `parts`, folded, for each of their [`readings`].
fn folded_words(parts: [&str; 3]) -> Vec<BTreeSet<String>> {
    let words = |r: &Vec<String>| match r.as_slice() {
        [title, learned, applies] => telling_words([title, learned, applies]),
        _ => BTreeSet::new(),
    };
    readings(&parts).iter().map(words).collect()
}

/// Whether two texts share enough words in any one way to read them both. One
/// with no letters shown as symbols has the same words in each.
fn close(a: &[BTreeSet<String>], b: &[BTreeSet<String>]) -> bool {
    (0..a.len().max(b.len())).any(|i| {
        let (a, b) = (a.get(i).or(a.first()), b.get(i).or(b.first()));
        matches!((a, b), (Some(a), Some(b)) if shares_enough(a, b))
    })
}

/// For each of `texts`, up to [`MAX_CLOSE_AGENT_PROPOSALS`] of `agents` that
/// it is close to, in the order given: those a published Lesson with the same
/// words would be called a likely duplicate of. Both sides are folded first,
/// as in [`compare_key`], so look-alike letters hide nothing.
pub fn close_to_agents(texts: &[&ApprovedText], agents: &[AgentText]) -> Vec<Vec<ProposalRef>> {
    let agents: Vec<(ProposalRef, Vec<BTreeSet<String>>)> = agents
        .iter()
        .map(|a| {
            let parts = [
                a.title.as_str(),
                a.what_we_learned.as_str(),
                a.applies_when.as_str(),
            ];
            (a.reference, folded_words(parts))
        })
        .collect();
    texts
        .iter()
        .map(|t| {
            let words = folded_words(t.compared());
            agents
                .iter()
                .filter(|(_, theirs)| close(&words, theirs))
                .map(|(reference, _)| *reference)
                .take(MAX_CLOSE_AGENT_PROPOSALS)
                .collect()
        })
        .collect()
}

/// What is left of a Proposal turned down as `not_shareable`: its reference
/// and its day, and nothing anyone wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct EmptiedProposal {
    reference: ProposalRef,
    proposed: Date,
}

impl EmptiedProposal {
    /// What is left of `stored`.
    pub fn of(stored: &StoredProposal) -> Self {
        Self {
            reference: stored.reference(),
            proposed: stored.proposed(),
        }
    }
    /// The reference.
    pub fn reference(&self) -> ProposalRef {
        self.reference
    }
    /// The day it was proposed.
    pub fn proposed(&self) -> Date {
        self.proposed
    }
    /// The exact bytes to keep in the Proposal's place.
    pub fn to_bytes(&self) -> Vec<u8> {
        // Serialising can't fail: both fields are strings.
        serde_json::to_vec(self).unwrap_or_default()
    }
}

/// Reads an [`EmptiedProposal`] back; any other spelling is `not_canonical`,
/// and a Stored Proposal with its text isn't one.
pub fn read_emptied_proposal(bytes: &[u8]) -> Result<EmptiedProposal, Vec<RepertoireError>> {
    const FIELDS: &[&str] = &["reference", "proposed"];
    let v = read(bytes, MAX_EMPTIED_PROPOSAL_BYTES, FIELDS)?;
    let mut p = Problems::new();
    let emptied = object(&mut p, &v, "$", FIELDS, &[]).and_then(|o| {
        let reference = text(
            &mut p,
            o.get("reference"),
            "$.reference",
            ProposalRef::parse,
        );
        let proposed = text(&mut p, o.get("proposed"), "$.proposed", Date::parse);
        Some(EmptiedProposal {
            reference: reference?,
            proposed: proposed?,
        })
    });
    crate::stored::canonical(p, emptied, bytes, EmptiedProposal::to_bytes)
}

/// The Owner's caps on what agents hand in (D-420, D-451), counted over all
/// the Owner's Grants. Only the config holds them, and its `Debug` leaves them
/// out. Without them `repertoire.propose` is closed.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub struct AgentCaps {
    /// Proposals in a day.
    pub(crate) proposals_per_day: u32,
    /// Agents' Proposals open at once.
    pub(crate) open_proposals: u32,
    /// Tries in a day, refused ones too.
    pub(crate) tries_per_day: u32,
    /// Refusals for a private term in a day.
    pub(crate) private_refusals_per_day: u32,
}

impl AgentCaps {
    /// Proposals in a day.
    pub fn proposals_per_day(&self) -> u32 {
        self.proposals_per_day
    }
    /// Agents' Proposals open at once.
    pub fn open_proposals(&self) -> u32 {
        self.open_proposals
    }
    /// Tries in a day, refused ones too.
    pub fn tries_per_day(&self) -> u32 {
        self.tries_per_day
    }
    /// Refusals for a private term in a day.
    pub fn private_refusals_per_day(&self) -> u32 {
        self.private_refusals_per_day
    }
}
