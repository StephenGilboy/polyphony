//! The Feed: the feed log's entries, appending to it, and the signed Feed
//! cursor that pages over it (D-116, D-132).
//!
//! The cursor pages over `seq` only, so each entry is delivered at most once,
//! newest first within a page, and older entries under the cursor drain
//! before newer ones. Each Post entry records the Post index generation that
//! produced it; a page given an older index is refused as `stale_index`
//! rather than skipping anything.

use std::borrow::Cow;
use std::fmt;

use counterpoint::KeyId;
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::config::FugueConfig;
use crate::error::FugueError;
use crate::ids::{Environment, Generation, PostSlug, Revision, UnixSeconds};
use crate::index::PostIndex;

/// A feed log sequence number, from 1 to [`MAX_SEQ`](crate::limits::MAX_SEQ).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Seq(u64);

impl Seq {
    /// `n`, if from 1 to the ceiling.
    pub fn new(n: u64) -> Option<Self> {
        (1..=crate::limits::MAX_SEQ).contains(&n).then_some(Self(n))
    }
    /// The number.
    pub fn get(self) -> u64 {
        self.0
    }
}

/// An opaque id of a Note or a featured Response in the feed log, given by
/// the story that owns it: 1 to 64 characters of `[A-Za-z0-9_-]`.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct ItemId(String);

impl ItemId {
    /// `s`, if 1 to 64 characters of `[A-Za-z0-9_-]`.
    pub fn new(s: &str) -> Option<Self> {
        ((1..=64).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
        .then(|| Self(s.to_owned()))
    }
    /// The id.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl JsonSchema for ItemId {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("ItemId")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({"type": "string", "pattern": "^[A-Za-z0-9_-]{1,64}$"})
    }
}

/// What a feed entry is about.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FeedItem {
    /// A Post entering the Feed at a feed revision.
    Post {
        /// The slug.
        slug: PostSlug,
        /// The revision at which it entered.
        feed_revision: Revision,
        /// The Post index generation that produced this entry.
        generation: Generation,
    },
    /// A Note.
    Note {
        /// Its id.
        id: ItemId,
    },
    /// A newly featured Response.
    Featured {
        /// Its id.
        id: ItemId,
    },
}

/// One line of the feed log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FeedEntry {
    /// Its sequence number; seq order is feed-time order.
    pub seq: Seq,
    /// When it entered the Feed.
    pub feed_time: UnixSeconds,
    /// What it is.
    pub item: FeedItem,
}

/// Something to append to the feed log, with the time it asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeedCandidate {
    pub(crate) item: FeedItem,
    pub(crate) feed_at: UnixSeconds,
}

impl FeedCandidate {
    /// A Note published at `at`.
    pub fn note(id: ItemId, at: UnixSeconds) -> Self {
        Self {
            item: FeedItem::Note { id },
            feed_at: at,
        }
    }
    /// A Response featured at `at`.
    pub fn featured(id: ItemId, at: UnixSeconds) -> Self {
        Self {
            item: FeedItem::Featured { id },
            feed_at: at,
        }
    }
    /// What it is.
    pub fn item(&self) -> &FeedItem {
        &self.item
    }
}

/// Every listed Post's feed candidate: slug, feed revision, feed time and the
/// index's generation. The shell appends those whose `(slug, feed_revision)`
/// is not in the log yet.
pub fn feed_candidates(index: &PostIndex) -> Vec<FeedCandidate> {
    let _ = index;
    Vec::new()
}

/// The entries to append after the log's `tail` (its last seq and feed
/// time): sorted by `(feed_at, item)`, numbered on from the tail, each feed
/// time `max(min(feed_at, now), previous)`. A tail after `now` is
/// `feed_tail_after_now`; the same item twice is `duplicate_candidate`.
pub fn feed_append(
    tail: Option<(Seq, UnixSeconds)>,
    new: Vec<FeedCandidate>,
    now: UnixSeconds,
) -> Result<Vec<FeedEntry>, FugueError> {
    let _ = (tail, new, now);
    Ok(Vec::new())
}

/// A Feed cursor key: 32 bytes the shell holds. Not the duplicate key's
/// (NIST SP 800-224 R6); its `Debug` shows nothing.
#[derive(Clone)]
pub struct FeedCursorKey([u8; 32]);

impl From<[u8; 32]> for FeedCursorKey {
    fn from(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }
}

impl fmt::Debug for FeedCursorKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("FeedCursorKey(..)")
    }
}

/// The current Feed cursor key, which signs, and earlier keys still
/// accepted. A key removed from here stops working.
#[derive(Debug, Clone)]
pub struct FeedCursorKeys {
    pub(crate) current: (KeyId, FeedCursorKey),
    pub(crate) accepted: Vec<(KeyId, FeedCursorKey)>,
}

impl FeedCursorKeys {
    /// The keys; key ids must be unique (`duplicate_id`) and at most
    /// `MAX_ACCEPTED_CURSOR_KEYS` earlier ones (`too_many`).
    pub fn new(
        current: (KeyId, FeedCursorKey),
        accepted: Vec<(KeyId, FeedCursorKey)>,
    ) -> Result<Self, FugueError> {
        Ok(Self { current, accepted })
    }
}

/// Where the cursor is: everything up to `low` delivered; while draining,
/// entries in `(low, upper)` still due and `[upper, high]` delivered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct CursorState {
    pub(crate) low: u64,
    pub(crate) drain: Option<(u64, u64)>,
}

/// The seqs the shell fetches: above `above` and, if set, below `below`
/// (both exclusive), newest first, at most `limit + 1` of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct SeqRange {
    /// Fetch seqs greater than this.
    pub above: u64,
    /// Fetch seqs less than this, if set.
    pub below: Option<u64>,
}

/// What to fetch for the next page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageQuery {
    pub(crate) range: SeqRange,
    pub(crate) limit: usize,
    pub(crate) restarted: bool,
    pub(crate) first: bool,
    pub(crate) environment: Environment,
    pub(crate) state: CursorState,
}

impl PageQuery {
    /// The seqs to fetch.
    pub fn range(&self) -> SeqRange {
        self.range
    }
    /// The page size; fetch at most one more than this.
    pub fn limit(&self) -> usize {
        self.limit
    }
    /// Whether the cursor was refused (or absent) and this is the first page.
    pub fn restarted(&self) -> bool {
        self.restarted
    }
}

/// One page of the Feed and the cursor for the next.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Page {
    /// The entries delivered, newest first.
    pub entries: Vec<FeedEntry>,
    /// The cursor to send next time.
    pub cursor: String,
}

/// Reads a Feed cursor. A forged or edited one, an expired or future-dated
/// one, one for another environment, under an unknown or removed key, of an
/// unknown version, malformed or oversized: each gives the first page's
/// query with `restarted` set.
pub fn read_cursor(
    cursor: Option<&str>,
    now: UnixSeconds,
    environment: Environment,
    keys: &FeedCursorKeys,
    config: &FugueConfig,
) -> PageQuery {
    let _ = (cursor, now, keys);
    PageQuery {
        range: SeqRange {
            above: 0,
            below: None,
        },
        limit: config.feed().page_size(),
        restarted: true,
        first: true,
        environment,
        state: CursorState {
            low: 0,
            drain: None,
        },
    }
}

/// The page for `query` from the `fetched` entries (newest first, at most
/// `limit + 1`), checked against the passed Post index, and the next cursor
/// signed with the current key. On any error nothing is delivered and no
/// cursor is written.
pub fn next_page(
    query: &PageQuery,
    fetched: &[FeedEntry],
    now: UnixSeconds,
    environment: Environment,
    keys: &FeedCursorKeys,
    index: &PostIndex,
) -> Result<Page, FugueError> {
    let _ = (query, fetched, now, environment, keys, index);
    Ok(Page {
        entries: Vec::new(),
        cursor: String::new(),
    })
}
