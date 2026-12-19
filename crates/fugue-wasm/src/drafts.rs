//! The Owner's drafts (FUG-0004 PR 2, D-376): a Post document checked as a
//! draft and made canonical, the diff of a draft against the Post the index
//! lists under its slug, and the Owner check. Every rule is the core's
//! (`check_draft`, `post_diff`, `OwnerConfig::is_owner`); a draft goes in
//! as text and is checked again in every call that needs one.

use counterpoint::SubjectId;
use fugue_core::{
    Draft, Environment, FugueConfig, OwnerRules, Post, PostDiff, PostIndex, accept_post_version,
    check_draft as core_check_draft, post_diff as core_post_diff,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, seconds, shape};
use crate::publishing::{Index, environment};
use crate::wire_limits::fit;

/// A draft the core checked: its slug, its version (the SHA-256 of `text`)
/// and its canonical text, which is what the shell stores.
#[derive(Debug, Serialize, JsonSchema)]
pub struct CheckedDraft {
    /// The Post's slug.
    pub slug: String,
    /// The SHA-256 of `text`, lowercase hex.
    pub version: String,
    /// The canonical Post document.
    pub text: String,
}

/// Every argument a draft check takes besides the text.
struct Run<'a> {
    environment: Environment,
    now: fugue_core::UnixSeconds,
    own: &'a str,
}

fn run<'a>(
    entry: &str,
    env: &str,
    now: f64,
    own_credential: &'a str,
) -> Result<Run<'a>, BindingError> {
    fit(entry, "environment", env)?;
    fit(entry, "own_credential", own_credential)?;
    Ok(Run {
        environment: environment(env, "environment")?,
        now: seconds(now, "now")?,
        own: own_credential,
    })
}

/// The core's draft check, with the skew from `config`. An empty
/// `own_credential` passes none (the other shapes still run).
fn checked(
    entry: &str,
    argument: &str,
    text: &str,
    r: &Run<'_>,
    config: &FugueConfig,
) -> Result<Draft, BindingError> {
    fit(entry, argument, text)?;
    let own: Vec<&str> = if r.own.is_empty() {
        Vec::new()
    } else {
        vec![r.own]
    };
    let rules = OwnerRules {
        environment: r.environment,
        now: r.now,
        date_skew_secs: config.owner().date_skew_secs(),
        own_credentials: &own,
    };
    Ok(core_check_draft(text.as_bytes(), &rules)?)
}

pub(crate) fn wire_draft(d: &Draft) -> Result<CheckedDraft, BindingError> {
    Ok(CheckedDraft {
        slug: d.post().slug().as_str().to_owned(),
        version: d.version().as_str().to_owned(),
        // The core prints JSON: always UTF-8.
        text: String::from_utf8(d.bytes().to_vec()).map_err(|_| shape("text"))?,
    })
}

/// Checks the Post document `text` as the Owner's draft in `environment` at
/// `now` (Unix seconds): the core's `check_draft`, with the date skew from
/// `config` and `own_credential` (the index signing key's private part, or
/// empty) refused wherever it appears. A refusal names paths and rules,
/// never a sample.
#[wasm_bindgen]
pub fn check_draft(
    text: &str,
    environment: &str,
    now: f64,
    own_credential: &str,
    config: &Config,
) -> String {
    answer(
        run("check_draft", environment, now, own_credential).and_then(|r| {
            let draft = checked("check_draft", "text", text, &r, config.get()?)?;
            wire_draft(&draft)
        }),
    )
}

/// The served Post under the draft's slug in `index`, re-accepted from
/// `served_text`; none when the index doesn't list the slug (then
/// `served_text` isn't read).
fn served(
    index: Option<&PostIndex>,
    draft: &Draft,
    served_text: &str,
) -> Result<Option<Post>, BindingError> {
    let Some(index) = index else { return Ok(None) };
    let slug = draft.post().slug();
    if index.entry(slug).is_none() {
        return Ok(None);
    }
    Ok(Some(accept_post_version(
        index,
        slug,
        served_text.as_bytes(),
    )?))
}

fn diff(
    entry: &str,
    index: Option<&Index>,
    served_text: &str,
    draft_text: &str,
    r: &Run<'_>,
    config: &Config,
) -> Result<PostDiff, BindingError> {
    if index.is_some() {
        fit(entry, "served_text", served_text)?;
    }
    let draft = checked(entry, "draft_text", draft_text, r, config.get()?)?;
    let index = index.map(Index::get).transpose()?;
    if let Some(i) = index
        && i.environment() != r.environment
    {
        // The index was accepted for another environment than this call's.
        return Err(shape("environment"));
    }
    let served = served(index, &draft, served_text)?;
    Ok(core_post_diff(served.as_ref(), draft.post()))
}

/// The draft `draft_text` (checked again, as `check_draft` does) against
/// the Post `index` lists under its slug, whose stored text is
/// `served_text`. A slug the index doesn't list is a new Post, and
/// `served_text` isn't read.
#[wasm_bindgen]
pub fn post_diff(
    index: &Index,
    served_text: &str,
    draft_text: &str,
    environment: &str,
    now: f64,
    own_credential: &str,
    config: &Config,
) -> String {
    answer(
        run("post_diff", environment, now, own_credential).and_then(|r| {
            diff(
                "post_diff",
                Some(index),
                served_text,
                draft_text,
                &r,
                config,
            )
        }),
    )
}

/// The draft `draft_text` when no index has been signed: always new.
#[wasm_bindgen]
pub fn post_diff_without_index(
    draft_text: &str,
    environment: &str,
    now: f64,
    own_credential: &str,
    config: &Config,
) -> String {
    answer(
        run("post_diff_without_index", environment, now, own_credential)
            .and_then(|r| diff("post_diff_without_index", None, "", draft_text, &r, config)),
    )
}

/// Whether `subject` (the verified claims' Subject) is the Owner `config`
/// names: `true` or `false`.
#[wasm_bindgen]
pub fn is_owner(subject: &str, config: &Config) -> String {
    answer(
        fit("is_owner", "subject", subject)
            .and_then(|()| SubjectId::try_from(subject).map_err(|_| shape("subject")))
            .and_then(|s| Ok(config.get()?.owner().is_owner(&s))),
    )
}
