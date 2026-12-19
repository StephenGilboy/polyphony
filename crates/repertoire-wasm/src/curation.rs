//! Curation (REP-0005 `proposal`, `approve` and `withdraw`): the Owner sees
//! a stored Proposal in full only in the app view, confirms the exact text
//! by its hash, and publishes through the core's `publish`, which enforces
//! the security tick (`security_unconfirmed`) against the flag it computes
//! from this call's config and Records, whatever an earlier `approval`
//! answered (REP-0002 plan, PR 3c). A Lesson leaves only by the core's
//! `withdraw` (D-344).

use counterpoint::Sha256Digest;
use repertoire_core::{
    ApprovedText, Audience, FlagInput, LessonId, Record, StoredProposal, WithdrawalReason,
    deployable, publish as core_publish, read_record, security_change, withdraw as core_withdraw,
};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::config::read as read_config;
use crate::envelope::{BindingError, invalid_wire};
use crate::proposals::stored_proposal;
use crate::reading::records;
use crate::wire::{context, day, environment};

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

/// The security tick as the word itself, `true` or `false`.
fn tick(text: &str) -> Result<bool, BindingError> {
    match text {
        "true" => Ok(true),
        "false" => Ok(false),
        _ => Err(invalid_wire("security_confirmed")),
    }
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
    env: &str,
) -> Result<Approval, BindingError> {
    fit(
        "approval",
        &[
            ("config", config),
            ("stored", stored),
            ("audience", chosen),
            ("records", stored_records),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = read_config(config, env)?;
    let stored = stored_proposal(stored, env)?;
    let chosen = audience(chosen)?;
    let records = records(stored_records, env)?;
    let refs: Vec<&Record> = records.iter().collect();
    let (text, hash) = stored.proposal().approval(chosen);
    let flag = security_change(&text, &config, &refs);
    Ok(Approval {
        text,
        hash,
        security_change: flag,
    })
}

pub(crate) fn publish(
    config: &str,
    stored: &str,
    chosen: &str,
    confirmed: &str,
    stored_records: &str,
    security_confirmed: &str,
    context_text: &str,
) -> Result<Published, BindingError> {
    fit(
        "publish",
        &[
            ("config", config),
            ("stored", stored),
            ("audience", chosen),
            ("confirmed", confirmed),
            ("records", stored_records),
            ("security_confirmed", security_confirmed),
            ("context", context_text),
        ],
    )?;
    let ctx = context(context_text)?;
    let config = read_config(config, ctx.environment)?;
    let stored = stored_proposal(stored, ctx.environment)?;
    let chosen = audience(chosen)?;
    let confirmed = Sha256Digest::try_from(confirmed).map_err(|_| invalid_wire("confirmed"))?;
    let records = records(stored_records, ctx.environment)?;
    let refs: Vec<&Record> = records.iter().collect();
    let flags = FlagInput {
        config: &config,
        published: &refs,
        security_confirmed: tick(security_confirmed)?,
    };
    let lesson = core_publish(
        stored.proposal(),
        chosen,
        &confirmed,
        LessonId::from_random(ctx.random),
        ctx.today,
        flags,
    )
    .map_err(|rule| {
        // The hash names what the Owner saw; the tick is the Owner's own.
        let argument = match rule {
            repertoire_core::Rule::SecurityUnconfirmed => "security_confirmed",
            _ => "confirmed",
        };
        BindingError::rule(argument, rule)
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
