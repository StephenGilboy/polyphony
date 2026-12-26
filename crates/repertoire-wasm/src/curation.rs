//! Curation (REP-0005 `proposal`, `approve`, `decline`, `audience_set` and
//! `withdraw`): the Owner sees a stored Proposal in full in the app view
//! (REP-0013) or framed as labelled data (`framed_proposal`), confirms the
//! exact text in the client's own form (`approval_form`, `audience_change`)
//! and its hash, and publishes through the core's `publish`, which enforces
//! the security tick (`security_unconfirmed`) against the flag it computes
//! from this call's config and Records, whatever an earlier `approval`
//! answered (REP-0002 plan, PR 3c). A Lesson leaves only by the core's
//! `withdraw` (D-344).

use counterpoint::Sha256Digest;
use repertoire_core::limits::MAX_STORED_PROPOSAL_BYTES;
use repertoire_core::{
    ApprovalForm, ApprovedText, Audience, AudienceChange, DeclineReason, EmptiedProposal,
    Environment, FlagInput, FormRefusal, LabelCheck, LabelsInUse, LessonId, Origin, ProposalRef,
    Record, RepertoireError, Rule, SitesInUse, SourceLabel, StoredProposal, ThemesInUse, WidenForm,
    WithdrawalReason, approval_form as core_approval_form, audience_change as core_audience_change,
    deployable, duplicate_words as core_duplicate_words, framed_proposal as core_framed_proposal,
    label_check, publish as core_publish, read_record, read_stored_proposal,
    rewiden as core_rewiden, security_change, widen_form, withdraw as core_withdraw,
};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::config::read as read_config;
use crate::envelope::{BindingError, invalid_wire};
use crate::proposals::stored_proposal;
use crate::reading::{SearchWordsAnswer, records, stored_list};
use crate::wire::{confirmed, context, day, environment, in_use, labels, origin, widening};

/// What the Owner confirms at Approval: the exact text under the chosen
/// Audience, its hash, and whether the form must ask for the security
/// tick.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Approval {
    /// Every field the Owner confirms, the Audience included.
    pub text: ApprovedText,
    /// The SHA-256 of `text`, which `publish` takes back as `confirmed`.
    pub hash: Sha256Digest,
    /// The core's `security_change` over this call's config and Records.
    /// `publish` recomputes it and refuses a set flag without the tick.
    pub security_change: bool,
    /// What the Source label needs under the chosen Audience. `publish`
    /// works it out again from the labels given then.
    pub source: SourceCheck,
}

/// What publishing a Lesson with this Source label needs (D-450).
#[derive(Debug, Serialize, JsonSchema)]
#[serde(tag = "check", rename_all = "snake_case")]
pub enum SourceCheck {
    /// Nothing.
    Known,
    /// The label's own box, ticked.
    Confirm,
    /// Never published so: it is a known label, spelled another way.
    SameAs {
        /// The label to use, one the caller may already see.
        known: SourceLabel,
    },
}

impl From<LabelCheck> for SourceCheck {
    fn from(check: LabelCheck) -> Self {
        match check {
            LabelCheck::Known => Self::Known,
            LabelCheck::Confirm => Self::Confirm,
            LabelCheck::SameAs(known) => Self::SameAs { known },
        }
    }
}

/// A published Lesson: the exact bytes to store and its id.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Published {
    /// The bytes `Record::to_bytes` wrote, as text; store exactly these.
    pub stored_record: String,
    /// The Lesson's id, `L-` and ten base32 characters.
    pub id: LessonId,
}

/// A withdrawn Lesson: the tombstone's exact bytes to store in the
/// Lesson's place.
#[derive(Debug, Serialize, JsonSchema)]
pub struct WithdrawnRecord {
    /// The bytes `Record::to_bytes` wrote, as text; store exactly these.
    pub stored_record: String,
}

/// The Owner's Audience choice, as the core reads it; a word the core
/// refuses is its own rule under `audience`.
fn audience(text: &str) -> Result<Audience, BindingError> {
    Audience::parse(text).map_err(|rule| BindingError::rule("audience", rule))
}

/// A Withdrawal reason as the core writes it (D-344's closed set).
fn reason(text: &str) -> Result<WithdrawalReason, BindingError> {
    match text {
        "privacy" => Ok(WithdrawalReason::Privacy),
        "harmful" => Ok(WithdrawalReason::Harmful),
        "mistaken" => Ok(WithdrawalReason::Mistaken),
        "duplicate" => Ok(WithdrawalReason::Duplicate),
        _ => Err(invalid_wire("reason")),
    }
}

/// The core's stored bytes as text.
fn text_of(record: &Record) -> Result<String, BindingError> {
    String::from_utf8(record.to_bytes()).map_err(|_| BindingError::Internal)
}

pub(crate) fn proposal_view(stored: &str, env: &str) -> Result<StoredProposal, BindingError> {
    fit("proposal_view", &[("stored", stored), ("environment", env)])?;
    stored_proposal(stored, environment(env)?)
}

pub(crate) fn approval(
    config: &str,
    stored: &str,
    chosen: &str,
    stored_records: &str,
    in_use: &str,
    env: &str,
) -> Result<Approval, BindingError> {
    fit(
        "approval",
        &[
            ("config", config),
            ("stored", stored),
            ("audience", chosen),
            ("records", stored_records),
            ("labels", in_use),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let stored = stored_proposal(stored, env)?;
    let chosen = audience(chosen)?;
    let records = records(stored_records, env)?;
    let refs: Vec<&Record> = records.iter().collect();
    let in_use = labels(in_use)?;
    let (text, hash) = stored.proposal().approval(chosen);
    let flag = security_change(&text, &config, &refs);
    let source = label_check(&config, &text.source_label, chosen, in_use.labels()).into();
    Ok(Approval {
        text,
        hash,
        security_change: flag,
        source,
    })
}

pub(crate) fn publish(
    config: &str,
    stored: &str,
    chosen: &str,
    owner_confirmed: &str,
    stored_records: &str,
    in_use: &str,
    context_text: &str,
) -> Result<Published, BindingError> {
    fit(
        "publish",
        &[
            ("config", config),
            ("stored", stored),
            ("audience", chosen),
            ("confirmed", owner_confirmed),
            ("records", stored_records),
            ("labels", in_use),
            ("context", context_text),
        ],
    )?;
    let ctx = context(context_text)?;
    let config = read_config(config, ctx.environment)?;
    let stored = stored_proposal(stored, ctx.environment)?;
    let chosen = audience(chosen)?;
    let confirmed = confirmed(owner_confirmed)?;
    let records = records(stored_records, ctx.environment)?;
    let refs: Vec<&Record> = records.iter().collect();
    let in_use = labels(in_use)?;
    let flags = FlagInput {
        made_by: ctx.made_by,
        config: &config,
        published: &refs,
        security_confirmed: confirmed.security,
        labels: in_use.labels(),
        source_confirmed: confirmed.source,
        sites: in_use.sites(),
        sites_confirmed: &confirmed.sites,
    };
    let lesson = core_publish(
        stored.proposal(),
        chosen,
        &confirmed.hash,
        LessonId::from_random(ctx.random),
        ctx.today,
        flags,
    )
    .map_err(|rule| match rule {
        Rule::HandedInByAgent => BindingError::rule("stored", rule),
        _ => BindingError::rule("confirmed", rule),
    })?;
    let record = Record::Published(lesson);
    deployable(&record, ctx.environment).map_err(|rule| BindingError::rule("stored", rule))?;
    Ok(Published {
        stored_record: text_of(&record)?,
        id: record.id(),
    })
}

pub(crate) fn withdraw(
    stored_record: &str,
    why: &str,
    today: &str,
    env: &str,
) -> Result<WithdrawnRecord, BindingError> {
    fit(
        "withdraw",
        &[
            ("stored_record", stored_record),
            ("reason", why),
            ("today", today),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let record =
        read_record(stored_record.as_bytes()).map_err(|_| BindingError::StoredInvalid {
            argument: "stored_record".to_owned(),
            index: None,
        })?;
    deployable(&record, env).map_err(|rule| BindingError::rule("stored_record", rule))?;
    let Record::Published(lesson) = record else {
        return Err(BindingError::AlreadyWithdrawn);
    };
    let tombstone = Record::Withdrawn(core_withdraw(lesson, reason(why)?, day(today)?));
    Ok(WithdrawnRecord {
        stored_record: text_of(&tombstone)?,
    })
}

// ---------------------------------------------------------------- REP-0005

/// A declined Proposal: its reference and the Owner's reason, to store
/// beside it. Nothing else changes.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Declined {
    /// The Proposal's reference.
    pub reference: ProposalRef,
    /// Why (D-345's closed set).
    pub reason: DeclineReason,
    /// For `not_shareable` alone, the bytes to keep in the Proposal's place:
    /// its reference and day, and no text (D-465). [`crate::my_proposal`]
    /// takes them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emptied: Option<String>,
}

/// A Proposal framed for a model: `PROPOSAL_FRAMING` first, then the
/// security-change flag, the proposer's review note labelled as theirs,
/// then the proposed text as labelled data.
#[derive(Debug, Serialize, JsonSchema)]
pub struct FramedProposal {
    /// The framed text.
    pub text: String,
}

/// What setting a published Lesson's Audience needs.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(tag = "change", rename_all = "snake_case")]
pub enum AudienceChangeAnswer {
    /// Narrowing, or no change: store `stored_record` in the Lesson's
    /// place; it takes effect on the next call. `changed` is `false` when
    /// the Lesson already had that Audience (the same bytes).
    Narrows {
        /// The bytes `Record::to_bytes` wrote, as text; store exactly these.
        stored_record: String,
        /// Whether the Audience changed.
        changed: bool,
    },
    /// Widening: ask the Owner with this form; only `rewiden` with its
    /// `hash`, and each of its `sites` ticked, writes.
    Widens {
        /// The form, with the hash and the stored Record's SHA-256.
        form: WidenForm,
    },
}

/// A widened Lesson: the bytes to store in its place.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Rewidened {
    /// The bytes `Record::to_bytes` wrote, as text; store exactly these.
    pub stored_record: String,
}

/// One stored Record, the exact bytes the core wrote, named `argument`:
/// failing the reader `StoredInvalid`; synthetic in production the core's
/// rule.
fn stored_record(text: &str, argument: &str, env: Environment) -> Result<Record, BindingError> {
    let record = read_record(text.as_bytes()).map_err(|_| BindingError::StoredInvalid {
        argument: argument.to_owned(),
        index: None,
    })?;
    deployable(&record, env).map_err(|rule| BindingError::rule(argument, rule))?;
    Ok(record)
}

/// The core's refusal of an Audience change: a tombstone is
/// `AlreadyWithdrawn`, as `withdraw` answers; anything else is the rule
/// under `audience` (or `confirmed` for a hash or a site not ticked, `record`
/// for a message).
fn audience_refusal(rule: Rule) -> BindingError {
    match rule {
        Rule::AlreadyWithdrawn => BindingError::AlreadyWithdrawn,
        Rule::HashMismatch | Rule::SiteUnconfirmed => BindingError::rule("confirmed", rule),
        Rule::LinkOutsideEvidence => BindingError::rule("record", rule),
        _ => BindingError::rule("audience", rule),
    }
}

pub(crate) fn decline(stored: &str, why: &str, env: &str) -> Result<Declined, BindingError> {
    fit(
        "decline",
        &[("stored", stored), ("reason", why), ("environment", env)],
    )?;
    let stored = stored_proposal(stored, environment(env)?)?;
    let reason = DeclineReason::parse(why).map_err(|rule| BindingError::rule("reason", rule))?;
    let emptied = (reason == DeclineReason::NotShareable)
        .then(|| String::from_utf8(EmptiedProposal::of(&stored).to_bytes()))
        .transpose()
        .map_err(|_| BindingError::Internal)?;
    Ok(Declined {
        reference: stored.reference(),
        reason,
        emptied,
    })
}

pub(crate) fn framed_proposal(
    config: &str,
    stored: &str,
    stored_records: &str,
    used: &str,
    env: &str,
) -> Result<FramedProposal, BindingError> {
    fit(
        "framed_proposal",
        &[
            ("config", config),
            ("stored", stored),
            ("records", stored_records),
            ("used", used),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let stored = stored_proposal(stored, env)?;
    let records = records(stored_records, env)?;
    let used = in_use(used, "used")?;
    let refs: Vec<&Record> = records.iter().collect();
    Ok(FramedProposal {
        text: core_framed_proposal(
            &config,
            &stored,
            &refs,
            &used.themes,
            &used.labels,
            &used.sites,
        ),
    })
}

pub(crate) fn duplicate_words(stored: &str, env: &str) -> Result<SearchWordsAnswer, BindingError> {
    fit(
        "duplicate_words",
        &[("stored", stored), ("environment", env)],
    )?;
    let stored = stored_proposal(stored, environment(env)?)?;
    Ok(SearchWordsAnswer {
        match_string: core_duplicate_words(stored.proposal().text()),
    })
}

pub(crate) fn approval_form(
    config: &str,
    proposals: &str,
    stored_records: &str,
    used: &str,
    public: &str,
    origin_text: &str,
    env: &str,
) -> Result<ApprovalForm, BindingError> {
    fit(
        "approval_form",
        &[
            ("config", config),
            ("proposals", proposals),
            ("records", stored_records),
            ("used", used),
            ("public", public),
            ("origin", origin_text),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let proposals = stored_list(
        proposals,
        "proposals",
        MAX_STORED_PROPOSAL_BYTES,
        env,
        |b| read_stored_proposal(b).ok().map(|p| (p.reference(), p)),
    )?;
    let records = records(stored_records, env)?;
    let used = in_use(used, "used")?;
    let public = in_use(public, "public")?;
    let themes = ThemesInUse {
        all: &used.themes,
        public: &public.themes,
    };
    let labels = LabelsInUse {
        all: &used.labels,
        public: &public.labels,
    };
    let sites = SitesInUse {
        all: &used.sites,
        public: &public.sites,
    };
    let (made_by, agents) = origin(origin_text)?;
    let origin = Origin {
        made_by,
        agents: &agents,
    };
    let refs: Vec<&Record> = records.iter().collect();
    let list: Vec<&StoredProposal> = proposals.iter().collect();
    core_approval_form(&config, &list, &refs, themes, labels, sites, origin).map_err(form_refusal)
}

/// The core's form refusal under `proposals`: at `$[i]` when one Proposal
/// broke the rule (so the Worker can leave that one out), else at `$`.
fn form_refusal(refusal: FormRefusal) -> BindingError {
    let path = refusal
        .index
        .map_or_else(|| "$".to_owned(), |i| format!("$[{i}]"));
    BindingError::refused(
        "proposals",
        vec![RepertoireError {
            path,
            rule: refusal.rule,
        }],
    )
}

pub(crate) fn audience_change(
    config: &str,
    record: &str,
    chosen: &str,
    public: &str,
    env: &str,
) -> Result<AudienceChangeAnswer, BindingError> {
    fit(
        "audience_change",
        &[
            ("config", config),
            ("record", record),
            ("audience", chosen),
            ("public", public),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let record = stored_record(record, "record", env)?;
    let chosen = audience(chosen)?;
    let public = in_use(public, "public")?;
    let form = widen_form(
        &config,
        &record,
        chosen,
        &public.themes,
        &public.labels,
        &public.sites,
    )
    .map_err(audience_refusal)?;
    if let Some(form) = form {
        return Ok(AudienceChangeAnswer::Widens { form });
    }
    match core_audience_change(&record, chosen).map_err(audience_refusal)? {
        AudienceChange::Narrows(narrowed) => Ok(AudienceChangeAnswer::Narrows {
            changed: narrowed != record,
            stored_record: text_of(&narrowed)?,
        }),
        // `widen_form` answered `None`, so the change doesn't widen.
        AudienceChange::Widens { .. } => Err(BindingError::Internal),
    }
}

pub(crate) fn rewiden(
    config: &str,
    record: &str,
    chosen: &str,
    confirmed: &str,
    public: &str,
    env: &str,
) -> Result<Rewidened, BindingError> {
    fit(
        "rewiden",
        &[
            ("config", config),
            ("record", record),
            ("audience", chosen),
            ("confirmed", confirmed),
            ("public", public),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let record = stored_record(record, "record", env)?;
    let chosen = audience(chosen)?;
    let (hash, ticked) = widening(confirmed)?;
    let public = in_use(public, "public")?;
    let widened = core_rewiden(&config, &record, chosen, &hash, &public.sites, &ticked)
        .map_err(audience_refusal)?;
    Ok(Rewidened {
        stored_record: text_of(&widened)?,
    })
}
