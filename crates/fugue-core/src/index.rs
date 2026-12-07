//! The Post index and Post versions, accepted after the shell has verified
//! their signatures (FUG-0003 verifies; this crate checks what they say).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{FugueError, Problems, Rule, field, index};
use crate::ids::{ContentHash, Environment, PostSlug, Revision};
use crate::json::{self, J};
use crate::limits::{MAX_INDEX_BYTES, MAX_INDEX_POSTS, MAX_POST_BYTES, MAX_REVISION};
use crate::post::{Post, check_post};

/// The list of current Posts and their versions, for one environment. Only
/// [`accept_post_index`] makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PostIndex {
    /// The environment it was signed for.
    environment: Environment,
    /// The listed Posts.
    posts: Vec<IndexEntry>,
}

/// One Post in the index: its slug, the hash of its current version's bytes
/// and that version's revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct IndexEntry {
    /// The slug.
    slug: PostSlug,
    /// The SHA-256 of the current version's bytes.
    version: ContentHash,
    /// The revision.
    revision: Revision,
}

impl PostIndex {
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
}

/// Accepts a Post index whose signature the shell has already verified:
/// `{"environment": …, "posts": [{"slug", "version", "revision"}]}`, read as
/// strictly as a Post. An index for any environment but `expected` is
/// `wrong_environment`; a slug listed twice is `duplicate_id`.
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
    let o = json::object(p, root, "$", &["environment", "posts"], &[])?;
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
    let posts = o.get("posts").and_then(|v| entries(p, v));
    Some(PostIndex {
        environment: environment?,
        posts: posts?,
    })
}

fn entries(p: &mut Problems, v: &J) -> Option<Vec<IndexEntry>> {
    let items = json::array(p, v, "$.posts", MAX_INDEX_POSTS)?;
    let before = p.seen();
    let mut out = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index("$.posts", i);
        let Some(o) = json::object(p, item, &at, &["slug", "version", "revision"], &[]) else {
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
        let revision = o
            .get("revision")
            .and_then(|v| json::int(p, v, &field(&at, "revision"), 1, MAX_REVISION))
            .and_then(|n| u64::try_from(n).ok())
            .map(Revision::new);
        if let Some(slug) = &slug
            && !seen.insert(slug.clone())
        {
            p.push(FugueError::with_sample(
                field(&at, "slug"),
                Rule::DuplicateId,
                slug.as_str(),
            ));
        }
        if let (Some(slug), Some(version), Some(revision)) = (slug, version, revision) {
            out.push(IndexEntry {
                slug,
                version,
                revision,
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
/// `revision_mismatch`).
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
    if problems.is_empty() {
        Ok(post)
    } else {
        Err(problems)
    }
}
