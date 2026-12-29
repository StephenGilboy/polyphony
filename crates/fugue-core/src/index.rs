//! The Post index and Post versions, accepted after the shell has verified
//! their signatures (FUG-0003 verifies; this crate checks what they say),
//! and the rules the publish command (FUG-0004) uses to write the next
//! index: generations, unpublished records, feed revisions and feed times
//! (D-132).

use std::borrow::Cow;
use std::collections::BTreeSet;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Serialize, Serializer};

use crate::config::FeedConfig;
use crate::error::{FugueError, Problems, Rule, field, index};
use crate::ids::{ContentHash, Environment, Generation, PostSlug, Revision, Timestamp};
use crate::json::{self, J, Obj};
use crate::limits::{
    MAX_GENERATION, MAX_INDEX_BYTES, MAX_INDEX_POSTS, MAX_INDEX_UNPUBLISHED, MAX_POST_BYTES,
    MAX_REVISION,
};
use crate::post::{Post, check_post};

/// The member of an entry that says a Post is off the lists (FUG-0017).
const MARK: &str = "discoverable";

/// The mark of a Post that is off (FUG-0017). It has one value, written
/// `false`, so an index with nothing turned off keeps the bytes it always
/// had.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct NotDiscoverable;

impl Serialize for NotDiscoverable {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_bool(false)
    }
}

impl JsonSchema for NotDiscoverable {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("NotDiscoverable")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({"type": "boolean", "const": false})
    }
}

/// The list of current Posts and their versions, for one environment. Only
/// [`accept_post_index`] makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PostIndex {
    /// The environment it was signed for.
    environment: Environment,
    /// One more than the last signed index's.
    generation: Generation,
    /// The listed Posts.
    posts: Vec<IndexEntry>,
    /// What is kept of every Post listed once and then unpublished; never
    /// dropped.
    unpublished: Vec<UnpublishedEntry>,
}

/// One Post in the index: its slug, the hash of its current version's bytes,
/// that version's revision, and the revision and time at which it last
/// entered the Feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct IndexEntry {
    /// The slug.
    slug: PostSlug,
    /// The SHA-256 of the current version's bytes.
    version: ContentHash,
    /// The revision.
    revision: Revision,
    /// The revision at which it last entered the Feed; at most `revision`.
    feed_revision: Revision,
    /// When it last entered the Feed: that revision's published or updated
    /// time.
    feed_at: Timestamp,
    /// Whether the blog's lists, feeds and search show it (FUG-0017).
    /// Written only as `false`; an entry without it is discoverable.
    #[serde(skip_serializing_if = "Option::is_none")]
    discoverable: Option<NotDiscoverable>,
}

/// What the index keeps of an unpublished Post: its last revision, feed
/// revision, feed time and mark; no version and no content.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct UnpublishedEntry {
    /// The slug.
    slug: PostSlug,
    /// The last revision it was listed at.
    revision: Revision,
    /// The revision at which it last entered the Feed.
    feed_revision: Revision,
    /// When it last entered the Feed.
    feed_at: Timestamp,
    /// Whether it is discoverable when published again (FUG-0017). Written
    /// only as `false`.
    #[serde(skip_serializing_if = "Option::is_none")]
    discoverable: Option<NotDiscoverable>,
}

impl UnpublishedEntry {
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The last revision it was listed at.
    pub fn revision(&self) -> Revision {
        self.revision
    }
    /// The revision at which it last entered the Feed.
    pub fn feed_revision(&self) -> Revision {
        self.feed_revision
    }
    /// When it last entered the Feed.
    pub fn feed_at(&self) -> &Timestamp {
        &self.feed_at
    }
    /// Whether it is discoverable when published again.
    pub fn discoverable(&self) -> bool {
        self.discoverable.is_none()
    }
}

/// A Post's entry in the last signed index: listed, or kept as unpublished.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PreviousEntry<'a> {
    /// Listed.
    Listed(&'a IndexEntry),
    /// Unpublished.
    Unpublished(&'a UnpublishedEntry),
}

/// Whether a revised Post re-enters the Feed: chosen at publish, or the
/// configured default (D-132).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PushToFeed {
    /// Re-enter the Feed.
    Push,
    /// Keep the earlier feed revision and time.
    DontPush,
    /// `feed.push_edits_default`.
    UseDefault,
}

impl PostIndex {
    /// An index from its parts, for [`next_post_index`](crate::next_post_index),
    /// which reads it back with [`accept_post_index`] before anyone signs it.
    pub(crate) fn assembled(
        environment: Environment,
        generation: Generation,
        posts: Vec<IndexEntry>,
        unpublished: Vec<UnpublishedEntry>,
    ) -> Self {
        Self {
            environment,
            generation,
            posts,
            unpublished,
        }
    }

    /// The environment it was signed for.
    pub fn environment(&self) -> Environment {
        self.environment
    }
    /// The listed Posts, in the index's order.
    pub fn posts(&self) -> &[IndexEntry] {
        &self.posts
    }
    /// The entry for `slug`, if listed.
    pub fn entry(&self, slug: &PostSlug) -> Option<&IndexEntry> {
        self.posts.iter().find(|e| &e.slug == slug)
    }
    /// The index's generation.
    pub fn generation(&self) -> Generation {
        self.generation
    }
    /// The unpublished records.
    pub fn unpublished(&self) -> &[UnpublishedEntry] {
        &self.unpublished
    }
    /// The unpublished record for `slug`, if any.
    pub fn unpublished_entry(&self, slug: &PostSlug) -> Option<&UnpublishedEntry> {
        self.unpublished.iter().find(|e| &e.slug == slug)
    }
    /// What this index holds for `slug`: the publish command passes it to
    /// [`index_entry`].
    pub fn previous(&self, slug: &PostSlug) -> Option<PreviousEntry<'_>> {
        self.entry(slug)
            .map(PreviousEntry::Listed)
            .or_else(|| self.unpublished_entry(slug).map(PreviousEntry::Unpublished))
    }
}

impl IndexEntry {
    /// The Post's slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The SHA-256 of the current version's bytes.
    pub fn version(&self) -> &ContentHash {
        &self.version
    }
    /// The current version's revision.
    pub fn revision(&self) -> Revision {
        self.revision
    }
    /// The revision at which it last entered the Feed.
    pub fn feed_revision(&self) -> Revision {
        self.feed_revision
    }
    /// When it last entered the Feed.
    pub fn feed_at(&self) -> &Timestamp {
        &self.feed_at
    }
    /// Whether the blog's lists, feeds and search show it.
    pub fn discoverable(&self) -> bool {
        self.discoverable.is_none()
    }
}

/// The generation of the next index to sign: 1 with no previous index, the
/// previous one's plus one otherwise (`generation_exhausted` at the
/// ceiling).
pub fn next_index_generation(previous: Option<&PostIndex>) -> Result<Generation, FugueError> {
    match previous {
        None => Ok(Generation::FIRST),
        Some(index) => Generation::new(index.generation.get().saturating_add(1))
            .ok_or_else(|| FugueError::new("$.generation", Rule::GenerationExhausted)),
    }
}

/// The record kept when a listed Post is unpublished.
pub fn unpublish_entry(entry: &IndexEntry) -> UnpublishedEntry {
    UnpublishedEntry {
        slug: entry.slug.clone(),
        revision: entry.revision,
        feed_revision: entry.feed_revision,
        feed_at: entry.feed_at.clone(),
        discoverable: entry.discoverable,
    }
}

/// The index entry for `post`, stored as `version`, given what the last
/// signed index holds for its slug and whether to push to feed. A Post never
/// published before enters the Feed at its published time; the same
/// revision keeps its feed revision and time; a higher revision re-enters at
/// its updated time only when push resolves true; a lower one is
/// `revision_went_back`. A Post keeps the mark it had, listed or
/// unpublished; one never published before is discoverable (FUG-0017).
pub fn index_entry(
    previous: Option<PreviousEntry<'_>>,
    slug: &PostSlug,
    version: ContentHash,
    post: &Post,
    push: PushToFeed,
    feed: &FeedConfig,
) -> Result<IndexEntry, FugueError> {
    if post.slug() != slug {
        return Err(FugueError::with_sample(
            "$.slug",
            Rule::SlugMismatch,
            post.slug().as_str(),
        ));
    }
    let revision = post.revision();
    let discoverable = match previous {
        None => None,
        Some(PreviousEntry::Listed(e)) => e.discoverable,
        Some(PreviousEntry::Unpublished(e)) => e.discoverable,
    };
    let entered = |feed_revision, feed_at| IndexEntry {
        slug: slug.clone(),
        version: version.clone(),
        revision,
        feed_revision,
        feed_at,
        discoverable,
    };
    let Some(previous) = previous else {
        return Ok(entered(revision, post.published().clone()));
    };
    let (last, feed_revision, feed_at) = match previous {
        PreviousEntry::Listed(e) => (e.revision, e.feed_revision, &e.feed_at),
        PreviousEntry::Unpublished(e) => (e.revision, e.feed_revision, &e.feed_at),
    };
    if revision < last {
        return Err(FugueError::with_sample(
            "$.revision",
            Rule::RevisionWentBack,
            &revision.get().to_string(),
        ));
    }
    let push = match push {
        PushToFeed::Push => true,
        PushToFeed::DontPush => false,
        PushToFeed::UseDefault => feed.push_edits_default(),
    };
    if revision > last && push {
        Ok(entered(revision, post.updated().clone()))
    } else {
        Ok(entered(feed_revision, feed_at.clone()))
    }
}

/// Accepts a Post index whose signature the shell has already verified:
/// `{"environment", "generation", "posts": [{"slug", "version", "revision",
/// "feed_revision", "feed_at"}], "unpublished": [{"slug", "revision",
/// "feed_revision", "feed_at"}]}`, read as strictly as a Post. An entry in
/// either list may also hold `"discoverable": false` (FUG-0017), and no
/// other value there (`wrong_type`). An index for
/// any environment but `expected` is `wrong_environment`; a slug twice in
/// either list or in both is `duplicate_id`; a feed revision after its
/// revision is `feed_revision_ahead`.
pub fn accept_post_index(
    verified_bytes: &[u8],
    expected: Environment,
) -> Result<PostIndex, Vec<FugueError>> {
    let root = json::read(verified_bytes, MAX_INDEX_BYTES)?;
    let mut p = Problems::new();
    let index = index_fields(&mut p, &root, expected);
    match index {
        Some(index) if p.is_empty() => Ok(index),
        _ => Err(p.into_vec()),
    }
}

fn index_fields(p: &mut Problems, root: &J, expected: Environment) -> Option<PostIndex> {
    let o = json::object(
        p,
        root,
        "$",
        &["environment", "generation", "posts", "unpublished"],
        &[],
    )?;
    let environment = o
        .get("environment")
        .and_then(|v| json::word(p, v, "$.environment", &Environment::WORDS))
        .and_then(Environment::from_word);
    if let Some(environment) = environment
        && environment != expected
    {
        p.push(FugueError::with_sample(
            "$.environment",
            Rule::WrongEnvironment,
            environment.as_str(),
        ));
    }
    let generation = o
        .get("generation")
        .and_then(|v| json::int(p, v, "$.generation", 1, MAX_GENERATION))
        .and_then(|n| u64::try_from(n).ok())
        .and_then(Generation::new);
    let posts = o.get("posts").and_then(|v| entries(p, v));
    let unpublished = o.get("unpublished").and_then(|v| unpublished(p, v));
    if let (Some(posts), Some(unpublished)) = (&posts, &unpublished) {
        for (i, record) in unpublished.iter().enumerate() {
            if posts.iter().any(|e| e.slug == record.slug) {
                p.push(FugueError::with_sample(
                    field(&index("$.unpublished", i), "slug"),
                    Rule::DuplicateId,
                    record.slug.as_str(),
                ));
            }
        }
    }
    Some(PostIndex {
        environment: environment?,
        generation: generation?,
        posts: posts?,
        unpublished: unpublished?,
    })
}

fn revision_field(p: &mut Problems, o: &Obj<'_>, at: &str, name: &str) -> Option<Revision> {
    o.get(name)
        .and_then(|v| json::int(p, v, &field(at, name), 1, MAX_REVISION))
        .and_then(|n| u64::try_from(n).ok())
        .and_then(Revision::from_number)
}

/// The feed revision and time, with the feed revision at most `revision`.
fn feed_fields(
    p: &mut Problems,
    o: &Obj<'_>,
    at: &str,
    revision: Option<Revision>,
) -> (Option<Revision>, Option<Timestamp>) {
    // 0 is read so it can be refused as `feed_revision_ahead`, with a feed
    // revision after the revision: neither is a revision that entered.
    let feed_revision = o
        .get("feed_revision")
        .and_then(|v| json::int(p, v, &field(at, "feed_revision"), 0, MAX_REVISION))
        .and_then(|n| u64::try_from(n).ok());
    let feed_revision = match (feed_revision, revision) {
        (Some(feed), Some(rev)) if feed == 0 || feed > rev.get() => {
            p.push(FugueError::with_sample(
                field(at, "feed_revision"),
                Rule::FeedRevisionAhead,
                &feed.to_string(),
            ));
            None
        }
        (Some(0), None) => {
            p.push(FugueError::with_sample(
                field(at, "feed_revision"),
                Rule::FeedRevisionAhead,
                "0",
            ));
            None
        }
        (feed, _) => feed.and_then(Revision::from_number),
    };
    let feed_at = o.get("feed_at").and_then(|v| {
        json::parsed(p, v, &field(at, "feed_at"), |s| {
            Timestamp::parse(s).ok_or(Rule::InvalidTimestamp)
        })
    });
    (feed_revision, feed_at)
}

/// An entry's mark: discoverable without one, off with `false`. `true` is
/// refused with every other value, so that each index has one form. `None`
/// is a refused mark.
fn mark_field(p: &mut Problems, o: &Obj<'_>, at: &str) -> Option<Option<NotDiscoverable>> {
    match o.get(MARK) {
        None => Some(None),
        Some(J::Bool(false)) => Some(Some(NotDiscoverable)),
        Some(_) => {
            p.push(FugueError::new(field(at, MARK), Rule::WrongType));
            None
        }
    }
}

fn unpublished(p: &mut Problems, v: &J) -> Option<Vec<UnpublishedEntry>> {
    let items = json::array(p, v, "$.unpublished", MAX_INDEX_UNPUBLISHED)?;
    let before = p.seen();
    let mut out = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index("$.unpublished", i);
        let Some(o) = json::object(
            p,
            item,
            &at,
            &["slug", "revision", "feed_revision", "feed_at"],
            &[MARK],
        ) else {
            continue;
        };
        let slug = o.get("slug").and_then(|v| {
            json::parsed(p, v, &field(&at, "slug"), |s| {
                PostSlug::parse(s).ok_or(Rule::InvalidId)
            })
        });
        let revision = revision_field(p, &o, &at, "revision");
        let (feed_revision, feed_at) = feed_fields(p, &o, &at, revision);
        let discoverable = mark_field(p, &o, &at);
        if let Some(slug) = &slug
            && !seen.insert(slug.clone())
        {
            p.push(FugueError::with_sample(
                field(&at, "slug"),
                Rule::DuplicateId,
                slug.as_str(),
            ));
        }
        if let (
            Some(slug),
            Some(revision),
            Some(feed_revision),
            Some(feed_at),
            Some(discoverable),
        ) = (slug, revision, feed_revision, feed_at, discoverable)
        {
            out.push(UnpublishedEntry {
                slug,
                revision,
                feed_revision,
                feed_at,
                discoverable,
            });
        }
    }
    (p.seen() == before).then_some(out)
}

fn entries(p: &mut Problems, v: &J) -> Option<Vec<IndexEntry>> {
    let items = json::array(p, v, "$.posts", MAX_INDEX_POSTS)?;
    let before = p.seen();
    let mut out = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index("$.posts", i);
        let Some(o) = json::object(
            p,
            item,
            &at,
            &["slug", "version", "revision", "feed_revision", "feed_at"],
            &[MARK],
        ) else {
            continue;
        };
        let slug = o.get("slug").and_then(|v| {
            json::parsed(p, v, &field(&at, "slug"), |s| {
                PostSlug::parse(s).ok_or(Rule::InvalidId)
            })
        });
        let version = o.get("version").and_then(|v| {
            json::parsed(p, v, &field(&at, "version"), |s| {
                ContentHash::parse(s).ok_or(Rule::InvalidHash)
            })
        });
        let revision = revision_field(p, &o, &at, "revision");
        let (feed_revision, feed_at) = feed_fields(p, &o, &at, revision);
        let discoverable = mark_field(p, &o, &at);
        if let Some(slug) = &slug
            && !seen.insert(slug.clone())
        {
            p.push(FugueError::with_sample(
                field(&at, "slug"),
                Rule::DuplicateId,
                slug.as_str(),
            ));
        }
        if let (
            Some(slug),
            Some(version),
            Some(revision),
            Some(feed_revision),
            Some(feed_at),
            Some(discoverable),
        ) = (
            slug,
            version,
            revision,
            feed_revision,
            feed_at,
            discoverable,
        ) {
            out.push(IndexEntry {
                slug,
                version,
                revision,
                feed_revision,
                feed_at,
                discoverable,
            });
        }
    }
    (p.seen() == before).then_some(out)
}

/// Accepts the bytes of a Post version the index lists under `slug`, whose
/// signature the shell has already verified. In order: the slug must be
/// listed (`not_listed`), the bytes within the Post cap (`too_large`), their
/// SHA-256 the listed version (`hash_mismatch`); then [`check_post`] runs,
/// and the Post's slug and revision must be the entry's (`slug_mismatch`,
/// `revision_mismatch`), and the entry's feed time within the version's
/// published and updated times, and one of them at the version's own
/// revision (`feed_time_mismatch`).
pub fn accept_post_version(
    index: &PostIndex,
    slug: &PostSlug,
    bytes: &[u8],
) -> Result<Post, Vec<FugueError>> {
    let Some(entry) = index.entry(slug) else {
        return Err(vec![FugueError::with_sample(
            "$",
            Rule::NotListed,
            slug.as_str(),
        )]);
    };
    if bytes.len() > MAX_POST_BYTES {
        return Err(vec![FugueError::new("$", Rule::TooLarge)]);
    }
    if ContentHash::of(bytes) != entry.version {
        return Err(vec![FugueError::new("$", Rule::HashMismatch)]);
    }
    let post = check_post(bytes)?;
    let mut problems = Vec::new();
    if post.slug() != &entry.slug {
        problems.push(FugueError::with_sample(
            "$.slug",
            Rule::SlugMismatch,
            post.slug().as_str(),
        ));
    }
    if post.revision() != entry.revision {
        problems.push(FugueError::with_sample(
            "$.revision",
            Rule::RevisionMismatch,
            &post.revision().get().to_string(),
        ));
    }
    let within = &entry.feed_at >= post.published() && &entry.feed_at <= post.updated();
    let own = entry.feed_revision != entry.revision
        || &entry.feed_at == post.published()
        || &entry.feed_at == post.updated();
    if !(within && own) {
        problems.push(FugueError::with_sample(
            "$.feed_at",
            Rule::FeedTimeMismatch,
            entry.feed_at.as_str(),
        ));
    }
    if problems.is_empty() {
        Ok(post)
    } else {
        Err(problems)
    }
}
