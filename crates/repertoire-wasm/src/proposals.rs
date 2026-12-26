//! Proposing (REP-0004 `propose` and `my_proposals`, REP-0005 `proposals`
//! and `import`): a Proposal is checked by the core's `check_proposal`
//! (both nets, D-347) and stored only as the core's Stored Proposal; a
//! stored one comes back only through `read_stored_proposal`. The
//! security-change flag is always the core's `security_change` over the
//! call's own config and Records, so it is recomputed at every call and
//! can change between calls; `publish` is the one that enforces it
//! (REP-0002 plan, PR 3b and 3c).

use repertoire_core::{
    AgentProposal, ApprovedText, Basis, ClientLabel, Date, Environment, LabelRefusal, LessonId,
    MadeBy, ProposalRef, Record, RepertoireConfig, Site, SourceLabel, StoredProposal, Theme,
    check_agent_proposal, check_proposal, close_to_agents as core_close_to_agents, compare_key,
    deployable, known_labels, known_sites, known_themes, new_label, new_label_fits, new_sites,
    new_sites_fit, new_themes, read_emptied_proposal, read_stored_proposal, security_change,
    split_closest,
};
use schemars::JsonSchema;
use serde::Serialize;

use repertoire_core::limits::{MAX_LIKELY_DUPLICATES, MAX_STORED_PROPOSAL_BYTES, MAX_THEMES};

use crate::caps::{MAX_BESIDE, fit};
use crate::config::read as read_config;
use crate::envelope::{BindingError, invalid_wire, stored_invalid, too_large};
use crate::reading::{records, records_as, stored_list};
use crate::wire::{AgentTextWire, InUse, agent_texts, context, environment, in_use};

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
    /// The core's `compare_key` of its title, to keep beside it: an import
    /// with an agent's key is refused (D-465). Empty matches nothing.
    pub title_key: String,
    /// The same of its What we learned.
    pub learned_key: String,
    /// Whether an agent's Proposal holds one of the Owner's private terms.
    /// Then it is never stored, and the agent is told only when nothing else
    /// is wrong with it. Always `false` for an import, whose private terms are
    /// refused by name.
    pub private_term: bool,
}

/// One of the agents' Proposals, as `my_proposals` lists it (D-420): never a
/// title or other proposed text, since the list crosses projects.
#[derive(Debug, Serialize, JsonSchema)]
pub struct MyProposal {
    /// The reference.
    pub reference: ProposalRef,
    /// The day it was proposed.
    pub proposed: Date,
    /// Its Source label.
    pub source: MySource,
}

/// What `my_proposals` says of a Proposal's Source label.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(tag = "source", rename_all = "snake_case")]
pub enum MySource {
    /// One the caller may already see.
    Known {
        /// The label.
        label: SourceLabel,
    },
    /// Any other: its words aren't given.
    New,
    /// The Proposal's text was deleted.
    Deleted,
}

/// Which agents' Proposals each given one is close to.
#[derive(Debug, Serialize, JsonSchema)]
pub struct CloseToAgents {
    /// For each Proposal, in the order given, up to three references.
    pub close: Vec<Vec<ProposalRef>>,
}

/// A new Theme on a Proposal, without its words: where it is, and what it is
/// close to.
#[derive(Debug, Serialize, JsonSchema)]
pub struct NewThemeSummary {
    /// Its place among the Proposal's Themes, from 1.
    pub position: usize,
    /// Up to three known Themes close to it, best first.
    pub close_to: Vec<Theme>,
    /// Up to three of the Proposals beside it that carry the same new Theme
    /// or a close new one, best first, by reference only.
    pub also_new_on: Vec<ProposalRef>,
    /// How many more of them do.
    pub also_new_on_more: usize,
}

/// A new Source label on a Proposal, without its words (D-450).
#[derive(Debug, Serialize, JsonSchema)]
pub struct NewLabelSummary {
    /// Up to three known labels close to it, best first.
    pub close_to: Vec<SourceLabel>,
    /// Up to three of the Proposals beside it with the same new label or a
    /// close new one, best first, by reference only.
    pub also_new_on: Vec<ProposalRef>,
    /// How many more of them do.
    pub also_new_on_more: usize,
}

/// An Evidence link to a new site, without the site's name (D-451).
#[derive(Debug, Serialize, JsonSchema)]
pub struct NewSiteSummary {
    /// The link's place among the Proposal's Evidence, from 1.
    pub position: usize,
    /// Up to three known sites close to it, best first.
    pub close_to: Vec<Site>,
}

/// A Stored Proposal as the Owner's list shows it. No title, text or
/// review note: nothing an agent wrote, so nothing in the list can carry
/// instructions to the Owner's model (B23).
#[derive(Debug, Serialize, JsonSchema)]
pub struct ProposalSummary {
    /// The reference.
    pub reference: ProposalRef,
    /// Its known Themes: on a published Lesson, or in the config. A new
    /// one's own words are the proposer's, so they are never here (D-401).
    pub themes: Vec<Theme>,
    /// Its Themes that are not known, each by its place only.
    pub new_themes: Vec<NewThemeSummary>,
    /// Its Basis.
    pub basis: Basis,
    /// Its Source label, when known: on a published Lesson, or in the
    /// config. A new one's words are the proposer's, so they are never here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_label: Option<SourceLabel>,
    /// What its Source label is close to, when it is new.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_source_label: Option<NewLabelSummary>,
    /// Its Evidence links to a site that is not known, each by its place only:
    /// a new site's name is the proposer's words, so it is never here.
    pub new_sites: Vec<NewSiteSummary>,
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

/// Whether the Source label and the Evidence sites of `text` that nothing
/// published uses are in a new one's shape: every one that isn't, by its place
/// in the Proposal, or the known spelling of the label.
fn new_words_fit(
    config: &RepertoireConfig,
    text: &ApprovedText,
    used: &InUse,
) -> Result<(), BindingError> {
    let mut problems = Vec::new();
    match new_label_fits(config, &text.source_label, &used.labels) {
        Err(LabelRefusal::SameAs(known)) => return Err(BindingError::UseKnownLabel { known }),
        Err(LabelRefusal::Shape(problem)) => problems.push(problem),
        Ok(()) => {}
    }
    if let Err(sites) = new_sites_fit(config, &text.evidence, &used.sites) {
        problems.extend(sites);
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(BindingError::refused("proposal", problems))
    }
}

pub(crate) fn propose(
    config: &str,
    proposal: &str,
    stored_records: &str,
    used: &str,
    context_text: &str,
) -> Result<Proposed, BindingError> {
    fit(
        "propose",
        &[
            ("config", config),
            ("proposal", proposal),
            ("records", stored_records),
            ("used", used),
            ("context", context_text),
        ],
    )?;
    let ctx = context(context_text)?;
    let config = read_config(config, ctx.environment)?;
    let nets = ctx.nets();
    let checked = match ctx.made_by {
        MadeBy::Import => {
            check_proposal(proposal.as_bytes(), &config, &nets).map(|proposal| AgentProposal {
                proposal,
                private_term: false,
            })
        }
        MadeBy::Propose => check_agent_proposal(proposal.as_bytes(), &config, &nets),
    };
    let AgentProposal {
        proposal,
        private_term,
    } = checked.map_err(|problems| BindingError::refused("proposal", problems))?;
    deployable(&proposal, ctx.environment).map_err(|rule| BindingError::rule("proposal", rule))?;
    let used = in_use(used, "used")?;
    new_words_fit(&config, proposal.text(), &used)?;
    let records = records(stored_records, ctx.environment)?;
    let refs: Vec<&Record> = records.iter().collect();
    let flag = security_change(proposal.text(), &config, &refs);
    let title_key = compare_key(proposal.text().title.as_str());
    let learned_key = compare_key(proposal.text().what_we_learned.as_str());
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
        title_key,
        learned_key,
        private_term,
    })
}

pub(crate) fn my_proposal(
    config: &str,
    stored: &str,
    used: &str,
    env: &str,
) -> Result<MyProposal, BindingError> {
    fit(
        "my_proposal",
        &[
            ("config", config),
            ("stored", stored),
            ("used", used),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let used = in_use(used, "used")?;
    if let Ok(emptied) = read_emptied_proposal(stored.as_bytes()) {
        return Ok(MyProposal {
            reference: emptied.reference(),
            proposed: emptied.proposed(),
            source: MySource::Deleted,
        });
    }
    let stored = stored_proposal(stored, env)?;
    let label = &stored.proposal().text().source_label;
    let source = if known_labels(&config, &used.labels).contains(label) {
        MySource::Known {
            label: label.clone(),
        }
    } else {
        MySource::New
    };
    Ok(MyProposal {
        reference: stored.reference(),
        proposed: stored.proposed(),
        source,
    })
}

pub(crate) fn close_to_agents(
    proposals: &str,
    agents: &str,
    env: &str,
) -> Result<CloseToAgents, BindingError> {
    fit(
        "close_to_agents",
        &[
            ("proposals", proposals),
            ("agents", agents),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let proposals = stored_list(
        proposals,
        "proposals",
        MAX_STORED_PROPOSAL_BYTES,
        env,
        |b| read_stored_proposal(b).ok().map(|p| (p.reference(), p)),
    )?;
    let agents: Vec<AgentTextWire> =
        serde_json::from_str(agents).map_err(|_| invalid_wire("agents"))?;
    let agents = agent_texts(&agents, "agents")?;
    let texts: Vec<&ApprovedText> = proposals.iter().map(|p| p.proposal().text()).collect();
    Ok(CloseToAgents {
        close: core_close_to_agents(&texts, &agents),
    })
}

/// The other Proposals in the import batch or on the list page: a JSON array
/// of `[reference, [theme, ...], source label]`, at most [`MAX_BESIDE`]. One the core
/// couldn't have written is `StoredInvalid` with its place.
fn beside(text: &str) -> Result<Vec<(ProposalRef, Vec<Theme>, SourceLabel)>, BindingError> {
    let list: Vec<(String, Vec<String>, String)> =
        serde_json::from_str(text).map_err(|_| invalid_wire("beside"))?;
    if list.len() > MAX_BESIDE {
        return Err(too_large("beside"));
    }
    list.iter()
        .enumerate()
        .map(|(i, (reference, themes, label))| {
            let invalid = || stored_invalid("beside", i);
            if themes.len() > MAX_THEMES {
                return Err(invalid());
            }
            let themes: Result<Vec<Theme>, _> = themes.iter().map(|t| Theme::check(t)).collect();
            Ok((
                ProposalRef::parse(reference).map_err(|_| invalid())?,
                themes.map_err(|_| invalid())?,
                SourceLabel::check(label).map_err(|_| invalid())?,
            ))
        })
        .collect()
}

pub(crate) fn proposal_summary(
    config: &str,
    stored: &str,
    stored_records: &str,
    duplicates: &str,
    used: &str,
    others: &str,
    env: &str,
) -> Result<ProposalSummary, BindingError> {
    fit(
        "proposal_summary",
        &[
            ("config", config),
            ("stored", stored),
            ("records", stored_records),
            ("duplicates", duplicates),
            ("used", used),
            ("beside", others),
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
    let used = in_use(used, "used")?;
    let known = known_themes(&config, &used.themes);
    let known_labels = known_labels(&config, &used.labels);
    let others = beside(others)?;
    let labels: Vec<(ProposalRef, &SourceLabel)> = others.iter().map(|(r, _, l)| (*r, l)).collect();
    let others: Vec<(ProposalRef, &[Theme])> =
        others.iter().map(|(r, t, _)| (*r, t.as_slice())).collect();
    let refs: Vec<&Record> = records.iter().collect();
    let text = stored.proposal().text();
    let new = new_themes(&text.themes, &known, &others);
    let new_source = new_label(&text.source_label, &known_labels, &labels);
    let closest = split_closest(text, &found.iter().collect::<Vec<_>>());
    Ok(ProposalSummary {
        reference: stored.reference(),
        themes: text
            .themes
            .iter()
            .filter(|t| known.contains(t))
            .cloned()
            .collect(),
        new_themes: new
            .into_iter()
            .map(|t| NewThemeSummary {
                position: t.position,
                close_to: t.close_to,
                also_new_on: t.also_new_on.into_iter().map(|(r, _)| r).collect(),
                also_new_on_more: t.also_new_on_more,
            })
            .collect(),
        basis: text.basis,
        source_label: new_source.is_none().then(|| text.source_label.clone()),
        new_source_label: new_source.map(|l| NewLabelSummary {
            close_to: l.close_to,
            also_new_on: l.also_new_on,
            also_new_on_more: l.also_new_on_more,
        }),
        new_sites: new_sites(&text.evidence, &known_sites(&config, &used.sites))
            .into_iter()
            .map(|s| NewSiteSummary {
                position: s.position,
                close_to: s.close_to,
            })
            .collect(),
        client: stored.client().clone(),
        proposed: stored.proposed(),
        security_change: security_change(text, &config, &refs),
        likely_duplicates: closest.likely_duplicates,
        closest_lessons: closest.closest_lessons,
    })
}
