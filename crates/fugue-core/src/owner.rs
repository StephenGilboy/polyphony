//! The Owner's publishing rules (FUG-0004, D-376): a draft checked and made
//! canonical, a stored version restored as a new draft, and the whole next
//! Post index for a publish or an unpublish. The shell stores, signs and
//! swaps; every decision about what may be signed is here.
//!
//! A draft passes [`check_post`] (the parser, the content rules, the email
//! and phone net), then the credential net, the run's own credentials, the
//! date rule and, in production, the `synthetic-` slug rule. A publish runs
//! all of them again on the stored bytes, so a draft planted in storage is
//! never signed. Refusals carry a path and a rule, never a sample of what
//! was written.

use crate::block::Block;
use crate::config::FeedConfig;
use crate::credentials;
use crate::document::post_document;
use crate::error::{FugueError, Rule, field, index};
use crate::ids::{
    ContentHash, Environment, Generation, PostSlug, Revision, Timestamp, UnixSeconds,
};
use crate::index::{
    IndexEntry, PostIndex, PreviousEntry, PushToFeed, accept_post_index, index_entry,
    next_index_generation, unpublish_entry,
};
use crate::limits::{MAX_INDEX_POSTS, MAX_INDEX_UNPUBLISHED, MAX_REVISION};
use crate::markdown::shown_strings;
use crate::post::{Post, check_post};
use crate::question::{PublishQuestion, publish_question};

/// The slug prefix kept for staging's live checks; production refuses it.
pub const SYNTHETIC_SLUG_PREFIX: &str = "synthetic-";

/// What a draft or publish is checked against, besides the Post itself.
#[derive(Debug, Clone, Copy)]
pub struct OwnerRules<'a> {
    /// Where Fugue runs.
    pub environment: Environment,
    /// The time now, read once by the shell.
    pub now: UnixSeconds,
    /// How far past `now` a published or updated time may be (Fugue's
    /// config; no number in the code).
    pub date_skew_secs: u64,
    /// The run's own credentials (the index signing key's private part):
    /// any string holding one is refused. Ones under 16 characters are
    /// ignored.
    pub own_credentials: &'a [&'a str],
}

/// A checked draft: the Post, its canonical bytes and their SHA-256. Only
/// [`check_draft`] makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Draft {
    post: Post,
    bytes: Vec<u8>,
    version: ContentHash,
}

impl Draft {
    /// The Post.
    pub fn post(&self) -> &Post {
        &self.post
    }
    /// The canonical document bytes: what is stored and hashed.
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
    /// The version: the SHA-256 of [`Draft::bytes`].
    pub fn version(&self) -> &ContentHash {
        &self.version
    }
}

pub(crate) fn no_sample(e: FugueError) -> FugueError {
    FugueError {
        sample: None,
        hint: None,
        ..e
    }
}

/// Every string a Post shows, with its path and whether it is a link URL.
pub(crate) fn post_strings(post: &Post) -> Vec<(String, String, bool)> {
    let mut out = vec![
        (
            "$.title".to_owned(),
            post.title().as_str().to_owned(),
            false,
        ),
        (
            "$.summary".to_owned(),
            post.summary().as_str().to_owned(),
            false,
        ),
    ];
    for (i, tag) in post.tags().iter().enumerate() {
        out.push((index("$.tags", i), tag.as_str().to_owned(), false));
    }
    for (i, block) in post.blocks().iter().enumerate() {
        block_strings(&index("$.blocks", i), block, &mut out);
    }
    out
}

/// Every string one Block shows, under its path `at`, with whether it is a
/// link URL. Posts and Pages (FUG-0014) share it.
pub(crate) fn block_strings(at: &str, block: &Block, out: &mut Vec<(String, String, bool)>) {
    let mut push = |name: &str, s: &str, url: bool| {
        out.push((field(at, name), s.to_owned(), url));
    };
    match block {
        Block::Text { text } | Block::Quote { text, .. } => {
            let (texts, urls) = shown_strings(text);
            texts.iter().for_each(|s| push("text", s, false));
            urls.iter().for_each(|s| push("text", s, true));
            if let Block::Quote {
                attribution: Some(a),
                ..
            } = block
            {
                push("attribution", a.as_str(), false);
            }
        }
        Block::Code { language, text } => {
            if let Some(l) = language {
                push("language", l.as_str(), false);
            }
            push("text", text.as_str(), false);
        }
        Block::Prompt { id, question } => {
            push("id", id.as_str(), false);
            push("question", question.as_str(), false);
        }
        Block::Poll {
            id,
            question,
            choices,
        } => {
            push("id", id.as_str(), false);
            push("question", question.as_str(), false);
            for (k, c) in choices.iter().enumerate() {
                let c_at = index(&field(at, "choices"), k);
                out.push((field(&c_at, "id"), c.id.as_str().to_owned(), false));
                out.push((field(&c_at, "label"), c.label.as_str().to_owned(), false));
            }
        }
    }
}

/// The credential net over every string the Post shows, at most one
/// finding per path, in document order: the run's own credentials anywhere
/// (`run_credential`), the named shapes everywhere (`credential_shape`), and
/// long opaque runs (`long_opaque_run`): any in text, only random-looking
/// ones and the values of credential-named parameters in a link URL
/// (FU-790). Code Blocks are checked like any other Block.
pub fn secret_findings(post: &Post, own_credentials: &[&str]) -> Vec<FugueError> {
    net_findings(post_strings(post), own_credentials)
}

/// The credential net over `strings` (path, string, whether a link URL).
pub(crate) fn net_findings(
    strings: Vec<(String, String, bool)>,
    own_credentials: &[&str],
) -> Vec<FugueError> {
    let mut out: Vec<FugueError> = Vec::new();
    for (path, s, url) in strings {
        if out.iter().any(|e| e.path == path) {
            continue;
        }
        let rule = if credentials::holds_own(&s, own_credentials) {
            Some(Rule::RunCredential)
        } else if url {
            credentials::link_shape(&s)
        } else {
            credentials::shape(&s)
        };
        if let Some(rule) = rule {
            out.push(FugueError::new(path, rule));
        }
    }
    out
}

/// The date rule: neither the published nor the updated time is later than
/// `now` plus the skew (`date_in_future`).
pub fn date_findings(post: &Post, now: UnixSeconds, skew_secs: u64) -> Vec<FugueError> {
    dates_findings(post.published(), post.updated(), now, skew_secs)
}

/// The date rule for a published and an updated time.
pub(crate) fn dates_findings(
    published: &Timestamp,
    updated: &Timestamp,
    now: UnixSeconds,
    skew_secs: u64,
) -> Vec<FugueError> {
    let latest = now.get().saturating_add(skew_secs);
    [("$.published", published), ("$.updated", updated)]
        .into_iter()
        .filter(|(_, t)| t.to_unix_seconds().get() > latest)
        .map(|(path, _)| FugueError::new(path, Rule::DateInFuture))
        .collect()
}

pub(crate) fn slug_findings(slug: &PostSlug, environment: Environment) -> Vec<FugueError> {
    if environment == Environment::Production && slug.as_str().starts_with(SYNTHETIC_SLUG_PREFIX) {
        vec![FugueError::new("$.slug", Rule::SyntheticSlug)]
    } else {
        Vec::new()
    }
}

/// Checks a Post document as a draft and makes it canonical: [`check_post`],
/// then [`secret_findings`], [`date_findings`] and, in production, the
/// `synthetic-` slug rule (`synthetic_slug`). Every finding comes back with
/// its path and rule and no sample.
pub fn check_draft(bytes: &[u8], rules: &OwnerRules<'_>) -> Result<Draft, Vec<FugueError>> {
    let strip = |v: Vec<FugueError>| v.into_iter().map(no_sample).collect::<Vec<_>>();
    let post = check_post(bytes).map_err(strip)?;
    let mut findings = secret_findings(&post, rules.own_credentials);
    findings.extend(date_findings(&post, rules.now, rules.date_skew_secs));
    findings.extend(slug_findings(post.slug(), rules.environment));
    if !findings.is_empty() {
        return Err(findings);
    }
    let canonical = post_document(&post);
    // The printed form is read again: it must be within the cap and give the
    // same Post, so what is hashed is exactly what is served.
    match check_post(&canonical) {
        Ok(again) if again == post => Ok(Draft {
            version: ContentHash::of(&canonical),
            bytes: canonical,
            post,
        }),
        Ok(_) => Err(vec![FugueError::new("$", Rule::NotCanonical)]),
        Err(e) => Err(strip(e)),
    }
}

/// A stored Post version read back for a restore: its bytes must hash to
/// `version` (`hash_mismatch`) and hold a Post under `slug`
/// (`slug_mismatch`), checked by [`check_post`]. Findings carry no sample.
pub fn stored_version(
    slug: &PostSlug,
    version: &ContentHash,
    bytes: &[u8],
) -> Result<Post, Vec<FugueError>> {
    let one = |e: FugueError| vec![no_sample(e)];
    if &ContentHash::of(bytes) != version {
        return Err(one(FugueError::new("$", Rule::HashMismatch)));
    }
    let post = check_post(bytes).map_err(|v| v.into_iter().map(no_sample).collect::<Vec<_>>())?;
    if post.slug() != slug {
        return Err(one(FugueError::new("$.slug", Rule::SlugMismatch)));
    }
    Ok(post)
}

/// A stored version restored as a new draft: its Blocks, title, summary,
/// Tags and published time, at the revision after `last` (the slug's last
/// revision in the index, listed or unpublished, or the version's own when
/// the index holds none), updated `now` (never before published). The
/// caller checks the result as a draft (`check_draft` on
/// [`post_document`]). At the revision ceiling: `out_of_range`.
pub fn restored_draft(
    stored: &Post,
    previous: Option<PreviousEntry<'_>>,
    now: UnixSeconds,
) -> Result<Post, FugueError> {
    let last = match previous {
        Some(PreviousEntry::Listed(e)) => e.revision(),
        Some(PreviousEntry::Unpublished(e)) => e.revision(),
        None => stored.revision(),
    };
    let next = last
        .get()
        .checked_add(1)
        .filter(|n| i64::try_from(*n).is_ok_and(|n| n <= MAX_REVISION))
        .ok_or_else(|| FugueError::new("$.revision", Rule::OutOfRange))?;
    let updated = now.to_timestamp().max(stored.published().clone());
    Ok(stored.restored(Revision::new(next), updated))
}

/// What a publish or an unpublish changes.
#[derive(Debug, Clone, Copy)]
pub enum IndexChange<'a> {
    /// List the stored draft `bytes` under `slug` as `version`.
    Publish {
        /// The slug the Owner named.
        slug: &'a PostSlug,
        /// The version the Owner named: the SHA-256 of the draft he read.
        version: &'a ContentHash,
        /// The draft's bytes, as stored.
        bytes: &'a [u8],
        /// Whether a revision re-enters the Feed (D-132).
        push: PushToFeed,
    },
    /// Take `slug` out of the list, keeping its feed record.
    Unpublish {
        /// The slug.
        slug: &'a PostSlug,
    },
}

/// The next index and the exact bytes to sign. Only [`next_post_index`]
/// makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignableIndex {
    index: PostIndex,
    bytes: Vec<u8>,
    question: Option<Box<PublishQuestion>>,
}

impl SignableIndex {
    /// The next index.
    pub fn index(&self) -> &PostIndex {
        &self.index
    }
    /// Its JSON bytes: the payload [`signing_input`](crate::signing_input)
    /// takes.
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
    /// What the Owner is asked before this index is signed, for a publish
    /// (FUG-0018). None for an unpublish: that Post's text isn't read here.
    pub fn question(&self) -> Option<&PublishQuestion> {
        self.question.as_deref()
    }
}

/// The next index, or nothing to sign.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NextIndex {
    /// The version is already listed under its slug: nothing is written.
    Unchanged,
    /// The index to sign.
    Next(SignableIndex),
}

/// The whole next Post index after `previous` (none before the first
/// publish), for `change`. The only place an index is assembled.
///
/// `replaces` is the generation of the index the Owner read (none for no
/// index): anything but `previous`'s own generation is `replaces_stale`,
/// checked first, so two publishes racing from the same read can't both
/// build on it.
///
/// A publish runs every draft check again on the stored bytes, which must
/// be canonical (`not_canonical`), hash to the named version
/// (`hash_mismatch`) and carry the named slug (`slug_mismatch`); a lower
/// revision than the slug's last is `revision_went_back`. An unpublish of a
/// slug not listed is `not_listed`. A previous index for another
/// environment is `wrong_environment`. The result is read back with
/// [`accept_post_index`] before it is returned, so what is signed always
/// reads.
pub fn next_post_index(
    previous: Option<&PostIndex>,
    replaces: Option<Generation>,
    change: IndexChange<'_>,
    rules: &OwnerRules<'_>,
    feed: &FeedConfig,
) -> Result<NextIndex, Vec<FugueError>> {
    let one = |e: FugueError| vec![no_sample(e)];
    if previous.map(PostIndex::generation) != replaces {
        return Err(one(FugueError::new("$.replaces", Rule::ReplacesStale)));
    }
    if let Some(p) = previous
        && p.environment() != rules.environment
    {
        return Err(one(FugueError::new(
            "$.environment",
            Rule::WrongEnvironment,
        )));
    }
    let mut posts: Vec<IndexEntry> = previous.map(|p| p.posts().to_vec()).unwrap_or_default();
    let mut unpublished = previous
        .map(|p| p.unpublished().to_vec())
        .unwrap_or_default();
    let question = match change {
        IndexChange::Publish {
            slug,
            version,
            bytes,
            push,
        } => {
            let draft = check_draft(bytes, rules)?;
            if draft.bytes() != bytes {
                return Err(one(FugueError::new("$", Rule::NotCanonical)));
            }
            if draft.version() != version {
                return Err(one(FugueError::new("$", Rule::HashMismatch)));
            }
            if draft.post().slug() != slug {
                return Err(one(FugueError::new("$.slug", Rule::SlugMismatch)));
            }
            let prior = previous.and_then(|p| p.previous(slug));
            if let Some(PreviousEntry::Listed(e)) = prior
                && e.version() == version
            {
                return Ok(NextIndex::Unchanged);
            }
            let entry =
                index_entry(prior, slug, version.clone(), draft.post(), push, feed).map_err(one)?;
            let question = publish_question(prior, &entry, draft.post());
            unpublished.retain(|u| u.slug() != slug);
            let full = posts.len() >= MAX_INDEX_POSTS;
            match posts.iter_mut().find(|e| e.slug() == slug) {
                Some(listed) => *listed = entry,
                None if full => return Err(one(FugueError::new("$.posts", Rule::TooMany))),
                None => posts.push(entry),
            }
            Some(Box::new(question))
        }
        IndexChange::Unpublish { slug } => {
            let Some(at) = posts.iter().position(|e| e.slug() == slug) else {
                return Err(one(FugueError::new("$", Rule::NotListed)));
            };
            if unpublished.len() >= MAX_INDEX_UNPUBLISHED {
                return Err(one(FugueError::new("$.unpublished", Rule::TooMany)));
            }
            let entry = posts.remove(at);
            unpublished.push(unpublish_entry(&entry));
            None
        }
    };
    let generation = next_index_generation(previous).map_err(one)?;
    let next = PostIndex::assembled(rules.environment, generation, posts, unpublished);
    let bytes =
        serde_json::to_vec(&next).map_err(|_| one(FugueError::new("$", Rule::MalformedJson)))?;
    let read = accept_post_index(&bytes, rules.environment)
        .map_err(|e| e.into_iter().map(no_sample).collect::<Vec<_>>())?;
    Ok(NextIndex::Next(SignableIndex {
        index: read,
        bytes,
        question,
    }))
}
