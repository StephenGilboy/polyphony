//! The Owner's publishing (FUG-0004 PR 3, D-376): the next Post index for a
//! publish or an unpublish as a handle the core built, the exact text to
//! sign, the signed envelope, and a stored version restored as a new draft.
//! Every decision is the core's (`next_post_index`, `restored_draft`,
//! `check_draft`); the shell signs with Web Crypto (D-25) and writes.
//!
//! The bytes to sign never leave Rust as JSON to come back in: the handle
//! holds them, `index_signing_input` reads them from the handle, and the
//! shell verifies the assembled text again with the verifying set before
//! writing it.

use counterpoint::KeyId;
use fugue_core::{
    ContentHash, Environment, FeedConfig, Generation, IndexChange, NextIndex as CoreNextIndex,
    OwnerRules, PostIndex, PostSlug, PublishQuestion, PushToFeed, SignableIndex, UnixSeconds,
    assemble, check_draft, next_post_index, post_document, restored_draft, signing_input,
    stored_version,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::drafts::{CheckedDraft, wire_draft};
use crate::envelope::{BindingError, answer, seconds, shape, whole};
use crate::publishing::{Index, environment, slug, word};
use crate::wire_limits::fit;

/// What the core decided for a publish or an unpublish.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct NextIndexStatus {
    /// True when the version is already listed: nothing is written.
    pub unchanged: bool,
    /// The next index's generation; when unchanged, the current one.
    pub generation: u64,
}

/// The next Post index the core built (or why not), with its bytes to sign.
#[wasm_bindgen]
pub struct NextIndex(Result<(Option<SignableIndex>, u64), BindingError>);

/// What the core decided for `next`: unchanged, or the next generation;
/// or its refusal by path and rule.
#[wasm_bindgen]
pub fn next_index_status(next: &NextIndex) -> String {
    answer(next.0.as_ref().map_err(Clone::clone).map(|(s, current)| {
        NextIndexStatus {
            unchanged: s.is_none(),
            generation: s
                .as_ref()
                .map_or(*current, |s| s.index().generation().get()),
        }
    }))
}

impl NextIndex {
    /// The publish's question the core built with this index.
    pub(crate) fn question(&self) -> Result<&PublishQuestion, BindingError> {
        match self.0.as_ref().map_err(Clone::clone)? {
            (Some(s), _) => s.question().ok_or_else(|| shape("question")),
            (None, _) => Err(shape("unchanged")),
        }
    }
}

/// The text to sign for the key `kid`:
/// `fugue-post-index-v1.<kid>.<payload>` over the exact bytes the core
/// built into `next`. Refused for an unchanged index.
#[wasm_bindgen]
pub fn index_signing_input(next: &NextIndex, kid: &str) -> String {
    answer((|| {
        fit("index_signing_input", "kid", kid)?;
        let kid = KeyId::try_from(kid).map_err(|_| shape("kid"))?;
        match next.0.as_ref().map_err(Clone::clone)? {
            (Some(s), _) => Ok(signing_input(&kid, s.bytes())),
            (None, _) => Err(shape("unchanged")),
        }
    })())
}

/// One Owner call's facts, read once by the shell: where Fugue runs, the
/// time, the run's own credential (the index signing key's private part,
/// or empty for none) and, from the config, the date skew and the Feed
/// rules.
#[wasm_bindgen]
pub struct OwnerRun(Result<RunState, BindingError>);

pub(crate) struct RunState {
    environment: Environment,
    now: UnixSeconds,
    own: String,
    skew: u64,
    feed: FeedConfig,
}

#[wasm_bindgen]
impl OwnerRun {
    /// The facts for one call in `environment` at `now` (Unix seconds).
    #[wasm_bindgen(constructor)]
    pub fn new(environment: &str, now: f64, own_credential: &str, config: &Config) -> OwnerRun {
        OwnerRun((|| {
            fit("OwnerRun", "environment", environment)?;
            fit("OwnerRun", "own_credential", own_credential)?;
            let config = config.get()?;
            Ok(RunState {
                environment: self::environment(environment, "environment")?,
                now: seconds(now, "now")?,
                own: own_credential.to_owned(),
                skew: config.owner().date_skew_secs(),
                feed: config.feed().clone(),
            })
        })())
    }

    /// `null`, or why the facts were refused.
    pub fn status(&self) -> String {
        answer(self.get().map(|_| ()))
    }
}

impl OwnerRun {
    pub(crate) fn get(&self) -> Result<&RunState, BindingError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

impl RunState {
    pub(crate) fn environment(&self) -> Environment {
        self.environment
    }

    pub(crate) fn with_rules<T>(&self, f: impl FnOnce(&OwnerRules<'_>) -> T) -> T {
        let own: Vec<&str> = if self.own.is_empty() {
            Vec::new()
        } else {
            vec![self.own.as_str()]
        };
        f(&OwnerRules {
            environment: self.environment,
            now: self.now,
            date_skew_secs: self.skew,
            own_credentials: &own,
        })
    }
}

/// The generation the Owner read: 0 for none.
pub(crate) fn replaces(n: f64) -> Result<Option<Generation>, BindingError> {
    match whole(n, "replaces")? {
        0 => Ok(None),
        g => Generation::new(g)
            .map(Some)
            .ok_or_else(|| shape("replaces")),
    }
}

enum Change {
    Publish {
        slug: PostSlug,
        version: ContentHash,
        text: String,
        push: PushToFeed,
    },
    Unpublish {
        slug: PostSlug,
    },
}

fn next(
    previous: Option<&Index>,
    replaces_n: f64,
    run: &OwnerRun,
    change: impl FnOnce() -> Result<Change, BindingError>,
) -> NextIndex {
    NextIndex((|| {
        let run = run.get()?;
        let replaces = replaces(replaces_n)?;
        let previous: Option<&PostIndex> = previous.map(Index::get).transpose()?;
        let current = previous.map_or(0, |p| p.generation().get());
        let change = change()?;
        let made = run.with_rules(|rules| match &change {
            Change::Publish {
                slug,
                version,
                text,
                push,
            } => next_post_index(
                previous,
                replaces,
                IndexChange::Publish {
                    slug,
                    version,
                    bytes: text.as_bytes(),
                    push: *push,
                },
                rules,
                &run.feed,
            ),
            Change::Unpublish { slug } => next_post_index(
                previous,
                replaces,
                IndexChange::Unpublish { slug },
                rules,
                &run.feed,
            ),
        })?;
        Ok(match made {
            CoreNextIndex::Unchanged => (None, current),
            CoreNextIndex::Next(s) => (Some(s), current),
        })
    })())
}

fn publish_change(
    entry: &str,
    slug_text: &str,
    version: &str,
    draft_text: &str,
    push: &str,
) -> Result<Change, BindingError> {
    fit(entry, "slug", slug_text)?;
    fit(entry, "version", version)?;
    fit(entry, "draft_text", draft_text)?;
    fit(entry, "push", push)?;
    Ok(Change::Publish {
        slug: slug(slug_text)?,
        version: ContentHash::try_from(version).map_err(|_| shape("version"))?,
        text: draft_text.to_owned(),
        push: word(
            &[
                PushToFeed::Push,
                PushToFeed::DontPush,
                PushToFeed::UseDefault,
            ],
            push,
            "push",
        )?,
    })
}

/// The next index after `previous` with the stored draft `draft_text`
/// listed under `slug` as `version` (the version the Owner named), the
/// core checking the draft again (every draft rule, canonical bytes, the
/// SHA-256, the slug). `replaces` is the generation the Owner read (0 for
/// none); `push` is `push`, `dont_push` or `use_default` (D-132).
#[wasm_bindgen]
pub fn publish_index(
    previous: &Index,
    slug: &str,
    version: &str,
    draft_text: &str,
    push: &str,
    replaces: f64,
    run: &OwnerRun,
) -> NextIndex {
    next(Some(previous), replaces, run, || {
        publish_change("publish_index", slug, version, draft_text, push)
    })
}

/// The first index (none signed before), with the draft listed: as
/// [`publish_index`].
#[wasm_bindgen]
pub fn publish_first_index(
    slug: &str,
    version: &str,
    draft_text: &str,
    push: &str,
    replaces: f64,
    run: &OwnerRun,
) -> NextIndex {
    next(None, replaces, run, || {
        publish_change("publish_first_index", slug, version, draft_text, push)
    })
}

/// The next index after `previous` without the Post listed under `slug`,
/// keeping its feed record.
#[wasm_bindgen]
pub fn unpublish_index(previous: &Index, slug: &str, replaces: f64, run: &OwnerRun) -> NextIndex {
    next(Some(previous), replaces, run, || {
        fit("unpublish_index", "slug", slug)?;
        Ok(Change::Unpublish {
            slug: self::slug(slug)?,
        })
    })
}

/// The signed Post index: `signing_input` (from [`index_signing_input`])
/// and its 64-byte Ed25519 signature. The shell verifies the result with
/// the verifying set before writing it.
#[wasm_bindgen]
pub fn assemble_signed_index(signing_input: &str, signature: &[u8]) -> String {
    answer((|| {
        fit("assemble_signed_index", "signing_input", signing_input)?;
        let sig: &[u8; 64] = signature.try_into().map_err(|_| shape("signature"))?;
        Ok(assemble(signing_input, sig))
    })())
}

/// The stored version `stored_text` of `slug` (it must hash to `version`
/// and be a Post under that slug) restored as a new draft: at the revision
/// after the slug's last in `index` (or the version's own with none),
/// updated now, then checked as a draft.
fn restore(
    entry: &str,
    index: Option<&Index>,
    slug_text: &str,
    version: &str,
    stored_text: &str,
    run: &OwnerRun,
) -> Result<CheckedDraft, BindingError> {
    fit(entry, "slug", slug_text)?;
    fit(entry, "version", version)?;
    fit(entry, "stored_text", stored_text)?;
    let run = run.get()?;
    let slug = slug(slug_text)?;
    let version = ContentHash::try_from(version).map_err(|_| shape("version"))?;
    let stored = stored_version(&slug, &version, stored_text.as_bytes())?;
    let index = index.map(Index::get).transpose()?;
    let restored = restored_draft(&stored, index.and_then(|i| i.previous(&slug)), run.now)?;
    let draft = run.with_rules(|rules| check_draft(&post_document(&restored), rules))?;
    wire_draft(&draft)
}

/// A stored version restored as a new draft, given the verified `index`.
#[wasm_bindgen]
pub fn restore_draft(
    index: &Index,
    slug: &str,
    version: &str,
    stored_text: &str,
    run: &OwnerRun,
) -> String {
    answer(restore(
        "restore_draft",
        Some(index),
        slug,
        version,
        stored_text,
        run,
    ))
}

/// A stored version restored as a new draft when no index is signed.
#[wasm_bindgen]
pub fn restore_draft_without_index(
    slug: &str,
    version: &str,
    stored_text: &str,
    run: &OwnerRun,
) -> String {
    answer(restore(
        "restore_draft_without_index",
        None,
        slug,
        version,
        stored_text,
        run,
    ))
}
