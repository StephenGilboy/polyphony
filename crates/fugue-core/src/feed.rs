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

use std::collections::BTreeSet;

use base64::Engine;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use counterpoint::KeyId;
use hmac::Mac;
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::config::FugueConfig;
use crate::error::{FugueError, Rule};
use crate::ids::{Environment, Generation, PostSlug, Revision, UnixSeconds};
use crate::index::PostIndex;
use crate::keyed;
use crate::limits::{MAX_ACCEPTED_CURSOR_KEYS, MAX_CURSOR_BYTES, MAX_CURSOR_CHARS, MAX_SEQ};

/// The label of the Feed cursor's MAC.
const CURSOR_LABEL: &[u8] = b"fugue.feed-cursor.v1";
/// The cursor format's version.
const CURSOR_VERSION: u8 = 1;
/// The tag's length: HMAC-SHA256, never truncated.
const TAG_BYTES: usize = 32;

/// Unpadded base64url that refuses padding and non-zero trailing bits, so no
/// two strings decode to the same bytes.
const STRICT: GeneralPurpose = GeneralPurpose::new(
    &URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(false),
);

/// A shell error: no sample, the rule names the shell's fault.
fn shell(rule: Rule) -> FugueError {
    FugueError::new("$", rule)
}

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

/// The feed candidate of every listed Post that is discoverable: slug, feed
/// revision, feed time and the index's generation. The shell appends those
/// whose `(slug, feed_revision)` is not in the log yet. A Post that is off
/// has none, so it enters the Feed when it is first turned on (D-466).
pub fn feed_candidates(index: &PostIndex) -> Vec<FeedCandidate> {
    index
        .posts()
        .iter()
        .filter(|e| e.discoverable())
        .map(|e| FeedCandidate {
            item: FeedItem::Post {
                slug: e.slug().clone(),
                feed_revision: e.feed_revision(),
                generation: index.generation(),
            },
            feed_at: e.feed_at().to_unix_seconds(),
        })
        .collect()
}

/// What makes two candidates the same feed item: a Post's slug and feed
/// revision (not its generation), or a Note's or featured Response's id.
fn identity(item: &FeedItem) -> (u8, &str, u64) {
    match item {
        FeedItem::Post {
            slug,
            feed_revision,
            ..
        } => (0, slug.as_str(), feed_revision.get()),
        FeedItem::Note { id } => (1, id.as_str(), 0),
        FeedItem::Featured { id } => (2, id.as_str(), 0),
    }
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
    if let Some((_, at)) = tail
        && at > now
    {
        return Err(shell(Rule::FeedTailAfterNow));
    }
    let mut seen = BTreeSet::new();
    if !new.iter().all(|c| seen.insert(identity(&c.item))) {
        return Err(shell(Rule::DuplicateCandidate));
    }
    let mut new = new;
    new.sort_by(|a, b| (a.feed_at, &a.item).cmp(&(b.feed_at, &b.item)));
    let (mut seq, mut time) = tail.map_or((0, None), |(s, t)| (s.get(), Some(t)));
    let mut out = Vec::with_capacity(new.len());
    for c in new {
        seq += 1;
        let at = c.feed_at.min(now);
        let at = time.map_or(at, |t| at.max(t));
        let Some(s) = Seq::new(seq) else {
            return Err(shell(Rule::FeedOutOfRange));
        };
        out.push(FeedEntry {
            seq: s,
            feed_time: at,
            item: c.item,
        });
        time = Some(at);
    }
    Ok(out)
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
        if accepted.len() > MAX_ACCEPTED_CURSOR_KEYS {
            return Err(FugueError::new("$", Rule::TooMany));
        }
        let mut ids = BTreeSet::new();
        let unique = std::iter::once(&current.0)
            .chain(accepted.iter().map(|(id, _)| id))
            .all(|id| ids.insert(id.as_str().to_owned()));
        if !unique {
            return Err(FugueError::new("$", Rule::DuplicateId));
        }
        Ok(Self { current, accepted })
    }

    /// The key with id `id`, if it is current or still accepted.
    fn find(&self, id: &[u8]) -> Option<&FeedCursorKey> {
        std::iter::once(&self.current)
            .chain(self.accepted.iter())
            .find(|(k, _)| k.as_str().as_bytes() == id)
            .map(|(_, key)| key)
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
    let feed = config.feed();
    let first = PageQuery {
        range: SeqRange {
            above: 0,
            below: None,
        },
        limit: feed.page_size(),
        restarted: true,
        first: true,
        environment,
        state: CursorState {
            low: 0,
            drain: None,
        },
    };
    let Some(cursor) = cursor else {
        return first;
    };
    let Some(read) = decode(cursor, keys) else {
        return first;
    };
    let expired = now.get().saturating_sub(read.issued) > feed.cursor_lifetime_secs;
    let future = read.issued > now.get().saturating_add(feed.cursor_future_skew_secs);
    if expired || future || read.environment != environment {
        return first;
    }
    let range = match read.state.drain {
        None => SeqRange {
            above: read.state.low,
            below: None,
        },
        Some((upper, _)) => SeqRange {
            above: read.state.low,
            below: Some(upper),
        },
    };
    PageQuery {
        range,
        limit: feed.page_size(),
        restarted: false,
        first: false,
        environment,
        state: read.state,
    }
}

fn environment_byte(e: Environment) -> u8 {
    match e {
        Environment::Local => 0,
        Environment::Staging => 1,
        Environment::Production => 2,
    }
}

fn environment_of(b: u8) -> Option<Environment> {
    match b {
        0 => Some(Environment::Local),
        1 => Some(Environment::Staging),
        2 => Some(Environment::Production),
        _ => None,
    }
}

/// A cursor's fields, after its tag was verified.
struct ReadCursor {
    environment: Environment,
    state: CursorState,
    issued: u64,
}

/// The cursor's fields as bytes: version, environment, key id (with a
/// one-byte length), `low`, the drain flag and, if set, `upper` and `high`,
/// then `issued`.
fn body(environment: Environment, key_id: &KeyId, state: CursorState, issued: u64) -> Vec<u8> {
    let id = key_id.as_str().as_bytes();
    let mut out = Vec::with_capacity(MAX_CURSOR_BYTES);
    out.push(CURSOR_VERSION);
    out.push(environment_byte(environment));
    out.push(u8::try_from(id.len()).unwrap_or(u8::MAX));
    out.extend_from_slice(id);
    out.extend_from_slice(&state.low.to_be_bytes());
    match state.drain {
        None => out.push(0),
        Some((upper, high)) => {
            out.push(1);
            out.extend_from_slice(&upper.to_be_bytes());
            out.extend_from_slice(&high.to_be_bytes());
        }
    }
    out.extend_from_slice(&issued.to_be_bytes());
    out
}

/// The MAC over the label and every field, each length-prefixed.
fn cursor_mac(key: &FeedCursorKey, fields: &[&[u8]]) -> hmac::Hmac<sha2::Sha256> {
    let mut m = keyed::mac(&key.0);
    keyed::update(&mut m, CURSOR_LABEL);
    for f in fields {
        keyed::update(&mut m, f);
    }
    m
}

/// A cursor's fields split for the MAC.
fn fields(body: &[u8]) -> Option<Vec<&[u8]>> {
    let (version, rest) = body.split_at_checked(1)?;
    let (env, rest) = rest.split_at_checked(1)?;
    let (len, rest) = rest.split_first()?;
    let (id, rest) = rest.split_at_checked(usize::from(*len))?;
    let (low, rest) = rest.split_at_checked(8)?;
    let (flag, rest) = rest.split_at_checked(1)?;
    let drain_len = if flag == [1] { 16 } else { 0 };
    let (drain, rest) = rest.split_at_checked(drain_len)?;
    let (issued, rest) = rest.split_at_checked(8)?;
    rest.is_empty()
        .then(|| vec![version, env, id, low, flag, drain, issued])
}

fn word(b: &[u8]) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(0..8)?.try_into().ok()?))
}

fn sign(
    environment: Environment,
    keys: &FeedCursorKeys,
    state: CursorState,
    issued: u64,
) -> String {
    let (id, key) = &keys.current;
    let mut bytes = body(environment, id, state, issued);
    let tag = match fields(&bytes) {
        Some(f) => cursor_mac(key, &f).finalize().into_bytes(),
        None => cursor_mac(key, &[&bytes]).finalize().into_bytes(),
    };
    bytes.extend_from_slice(&tag);
    STRICT.encode(bytes)
}

/// Decodes and verifies a cursor; `None` for anything wrong with it.
fn decode(cursor: &str, keys: &FeedCursorKeys) -> Option<ReadCursor> {
    if cursor.len() > MAX_CURSOR_CHARS {
        return None;
    }
    let raw = STRICT.decode(cursor).ok()?;
    if raw.len() > MAX_CURSOR_BYTES || raw.len() < TAG_BYTES {
        return None;
    }
    let (body, tag) = raw.split_at_checked(raw.len() - TAG_BYTES)?;
    let f = fields(body)?;
    let [version, env, id, low, flag, drain, issued] = f.as_slice() else {
        return None;
    };
    if *version != [CURSOR_VERSION] || !(*flag == [0] || *flag == [1]) {
        return None;
    }
    let key = keys.find(id)?;
    cursor_mac(key, &f).verify_slice(tag).ok()?;
    let environment = environment_of(*env.first()?)?;
    let low = word(low)?;
    let state = if *flag == [1] {
        let upper = word(drain)?;
        let high = word(drain.get(8..)?)?;
        if !(low < upper && upper <= high && high <= MAX_SEQ) {
            return None;
        }
        CursorState {
            low,
            drain: Some((upper, high)),
        }
    } else {
        if low > MAX_SEQ {
            return None;
        }
        CursorState { low, drain: None }
    };
    Some(ReadCursor {
        environment,
        state,
        issued: word(issued)?,
    })
}

/// Whether a Post entry is served (`true`), passed over (`false`: replaced
/// by a newer one, unpublished, or turned off), or the index can't say (an
/// error).
fn post_entry_current(
    slug: &PostSlug,
    feed_revision: Revision,
    generation: Generation,
    index: &PostIndex,
) -> Result<bool, FugueError> {
    if generation > index.generation() {
        return Err(shell(Rule::StaleIndex));
    }
    let entry = index.entry(slug);
    let listed = entry.map(|e| e.feed_revision());
    let unpublished = index.unpublished_entry(slug).map(|e| e.feed_revision());
    match (listed, unpublished) {
        (Some(f), _) if f == feed_revision => Ok(entry.is_some_and(|e| e.discoverable())),
        (Some(f), _) | (None, Some(f)) if f > feed_revision => Ok(false),
        (None, Some(f)) if f == feed_revision => Ok(false),
        _ => Err(shell(Rule::IndexWentBack)),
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
    if environment != query.environment || index.environment() != environment {
        return Err(shell(Rule::WrongEnvironment));
    }
    if fetched.len() > query.limit.saturating_add(1) {
        return Err(shell(Rule::FeedOutOfRange));
    }
    let r = query.range;
    let in_range = |s: u64| s > r.above && r.below.is_none_or(|b| s < b);
    if !fetched.iter().all(|e| in_range(e.seq.get())) {
        return Err(shell(Rule::FeedOutOfRange));
    }
    let sorted = fetched
        .windows(2)
        .all(|w| matches!(w, [a, b] if a.seq > b.seq && a.feed_time >= b.feed_time));
    if !sorted {
        return Err(shell(Rule::FeedUnsorted));
    }
    // Every fetched entry is checked, the one past the page included.
    let mut current = Vec::with_capacity(fetched.len());
    for e in fetched {
        current.push(match &e.item {
            FeedItem::Post {
                slug,
                feed_revision,
                generation,
            } => post_entry_current(slug, *feed_revision, *generation, index)?,
            FeedItem::Note { .. } | FeedItem::Featured { .. } => true,
        });
    }
    let more = fetched.len() > query.limit;
    let delivered = fetched.get(..query.limit).unwrap_or(fetched);
    let entries: Vec<FeedEntry> = delivered
        .iter()
        .zip(&current)
        .filter(|(_, ok)| **ok)
        .map(|(e, _)| e.clone())
        .collect();
    let newest = delivered.first().map(|e| e.seq.get());
    let oldest = delivered.last().map(|e| e.seq.get());
    let s = query.state;
    let state = if query.first {
        CursorState {
            low: newest.unwrap_or(0),
            drain: None,
        }
    } else {
        match (s.drain, more, newest, oldest) {
            // Nothing new.
            (None, _, None, _) => s,
            // All that was new fits: everything is delivered.
            (None, false, Some(top), _) => CursorState {
                low: top,
                drain: None,
            },
            // More than a page: drain below the oldest delivered.
            (None, true, Some(top), Some(bottom)) => CursorState {
                low: s.low,
                drain: Some((bottom, top)),
            },
            // Draining, and the rest fits: up to `high` is delivered.
            (Some((_, high)), false, _, _) => CursorState {
                low: high,
                drain: None,
            },
            // Draining, more to come: move `upper` down.
            (Some((_, high)), true, _, Some(bottom)) => CursorState {
                low: s.low,
                drain: Some((bottom, high)),
            },
            _ => s,
        }
    };
    Ok(Page {
        entries,
        cursor: sign(environment, keys, state, now.get()),
    })
}
