//! The Feed: `latest` in two phases that must compute the same query, and
//! appending to the feed log, with the "already logged" filter in Rust
//! (FU-219).

use std::collections::BTreeSet;

use fugue_core::{
    FeedCandidate, FeedEntry, FeedItem, Generation, ItemId, LatestPage, PageQuery, PostSlug,
    PublicAnswer, Revision, Seq, SeqRange, UnixSeconds, feed_append as core_feed_append,
    feed_candidates, latest_page as core_latest_page, next_page, read_cursor,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, seconds, shape, wire};
use crate::keys::Keys;
use crate::publishing::{Index, environment};
use crate::search::PageTexts;
use crate::wire_limits::{fit, fit_or_missing, items};

/// What to fetch for the next page: phase one's answer, and what phase two
/// gets back to compare.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PageQueryWire {
    /// The seqs to fetch: above `above` and, if set, below `below`.
    pub range: SeqRangeWire,
    /// The page size: fetch at most one more than this.
    pub limit: u64,
    /// Whether the cursor was refused or absent and this is the first page.
    pub restarted: bool,
}

/// The seqs to fetch, both bounds exclusive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SeqRangeWire {
    /// Fetch seqs greater than this.
    pub above: u64,
    /// Fetch seqs less than this, if set.
    pub below: Option<u64>,
}

impl From<&PageQuery> for PageQueryWire {
    fn from(q: &PageQuery) -> Self {
        let SeqRange { above, below } = q.range();
        Self {
            range: SeqRangeWire { above, below },
            limit: u64::try_from(q.limit()).unwrap_or(u64::MAX),
            restarted: q.restarted(),
        }
    }
}

struct Latest<'a> {
    cursor: Option<&'a str>,
    now: f64,
    environment: &'a str,
    keys: &'a Keys,
    config: &'a Config,
}

fn query(entry: &str, l: &Latest<'_>) -> Result<(PageQuery, UnixSeconds), BindingError> {
    fit(entry, "environment", l.environment)?;
    let cursor = fit_or_missing(entry, "cursor", l.cursor);
    let now = seconds(l.now, "now")?;
    let env = environment(l.environment, "environment")?;
    let keys = l.keys.get()?;
    let config = l.config.get()?;
    Ok((read_cursor(cursor, now, env, &keys.cursor, config), now))
}

/// Phase one of `latest`: reads the cursor (an over-cap one is passed as
/// missing, which restarts, as the core does) and answers what to fetch.
#[wasm_bindgen]
pub fn latest_query(
    cursor: Option<String>,
    now: f64,
    environment: &str,
    keys: &Keys,
    config: &Config,
) -> String {
    let l = Latest {
        cursor: cursor.as_deref(),
        now,
        environment,
        keys,
        config,
    };
    answer(query("latest_query", &l).map(|(q, _)| PageQueryWire::from(&q)))
}

/// A feed log entry as the shell stored it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FeedEntryWire {
    /// Its sequence number.
    pub seq: u64,
    /// When it entered the Feed, in Unix seconds.
    pub feed_time: u64,
    /// What it is.
    pub item: FeedItemWire,
}

/// What a stored feed entry is about.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FeedItemWire {
    /// A Post at a feed revision, from an index generation.
    Post {
        /// The slug.
        slug: String,
        /// The feed revision.
        feed_revision: u64,
        /// The index generation that produced the entry.
        generation: u64,
    },
    /// A Note.
    Note {
        /// Its id.
        id: String,
    },
    /// A featured Response.
    Featured {
        /// Its id.
        id: String,
    },
}

fn feed_entry(e: &FeedEntryWire, path: &str) -> Result<FeedEntry, BindingError> {
    let item = match &e.item {
        FeedItemWire::Post {
            slug,
            feed_revision,
            generation,
        } => FeedItem::Post {
            slug: PostSlug::try_from(slug.as_str())
                .map_err(|_| shape(format!("{path}.item.slug")))?,
            feed_revision: Revision::from_number(*feed_revision)
                .ok_or_else(|| shape(format!("{path}.item.feed_revision")))?,
            generation: Generation::new(*generation)
                .ok_or_else(|| shape(format!("{path}.item.generation")))?,
        },
        FeedItemWire::Note { id } => FeedItem::Note {
            id: ItemId::new(id).ok_or_else(|| shape(format!("{path}.item.id")))?,
        },
        FeedItemWire::Featured { id } => FeedItem::Featured {
            id: ItemId::new(id).ok_or_else(|| shape(format!("{path}.item.id")))?,
        },
    };
    Ok(FeedEntry {
        seq: Seq::new(e.seq).ok_or_else(|| shape(format!("{path}.seq")))?,
        feed_time: UnixSeconds::new(e.feed_time)
            .ok_or_else(|| shape(format!("{path}.feed_time")))?,
        item,
    })
}

/// What phase two pages: phase one's query, to compare, and the entries the
/// shell fetched for it (newest first, at most a page and one more).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PageWire {
    /// Phase one's query.
    pub expected: PageQueryWire,
    /// The entries fetched for it.
    pub fetched: Vec<FeedEntryWire>,
}

/// Phase two of `latest`: reads the same cursor at the same `now` again and
/// pages only if the query equals `page.expected` (phase one's); otherwise
/// `QueryMismatch`, with no page and no cursor. The page is checked against
/// the index `texts` was made with, and every Post entry needs its Post in
/// `texts` (`missing_version` otherwise: no page); a Note entry without a
/// shown Note in `texts` is passed over.
#[wasm_bindgen]
pub fn latest_page(
    cursor: Option<String>,
    now: f64,
    environment: &str,
    keys: &Keys,
    config: &Config,
    page: &str,
    texts: &PageTexts,
) -> String {
    let l = Latest {
        cursor: cursor.as_deref(),
        now,
        environment,
        keys,
        config,
    };
    answer(paged(&l, page, texts))
}

fn paged(
    l: &Latest<'_>,
    page: &str,
    texts: &PageTexts,
) -> Result<PublicAnswer<LatestPage>, BindingError> {
    fit("latest_page", "page", page)?;
    let (q, now) = query("latest_page", l)?;
    let page: PageWire = wire(page, "page")?;
    if PageQueryWire::from(&q) != page.expected {
        return Err(BindingError::QueryMismatch);
    }
    items("latest_page", "page.fetched", page.fetched.len())?;
    let fetched = page
        .fetched
        .iter()
        .enumerate()
        .map(|(i, e)| feed_entry(e, &format!("page.fetched[{i}]")))
        .collect::<Result<Vec<_>, _>>()?;
    let env = environment(l.environment, "environment")?;
    let keys = l.keys.get()?;
    let config = l.config.get()?;
    let Some(index) = texts.index()? else {
        return Err(shape("texts"));
    };
    let page = next_page(&q, &fetched, now, env, &keys.cursor, index)?;
    Ok(core_latest_page(
        &page,
        texts.posts(),
        texts.notes(),
        config,
    )?)
}

/// A Post entry already in the feed log.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LoggedWire {
    /// The slug.
    pub slug: String,
    /// The feed revision it was logged at.
    pub feed_revision: u64,
}

/// A Note or featured Response to append, with the time it asks for.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AppendWire {
    /// Its id.
    pub id: String,
    /// When it was published or featured, in Unix seconds.
    pub at: u64,
}

/// The feed log's last entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TailWire {
    /// Its seq.
    pub seq: u64,
    /// Its feed time, in Unix seconds.
    pub feed_time: u64,
}

/// The entries to append after `tail`: the index's discoverable Posts whose
/// `(slug, feed_revision)` isn't in `logged`, and the Notes and featured
/// Responses given. `logged` may name only this index's own Posts at their
/// listed feed revision, each once.
#[wasm_bindgen]
pub fn feed_append(
    index: &Index,
    logged: &str,
    notes: &str,
    featured: &str,
    tail: Option<String>,
    now: f64,
) -> String {
    answer(append(
        "feed_append",
        Some((index, logged)),
        notes,
        featured,
        tail.as_deref(),
        now,
    ))
}

/// The entries to append after `tail` when there is no Post index yet:
/// the Notes and featured Responses given, and no Post.
#[wasm_bindgen]
pub fn feed_append_without_index(
    notes: &str,
    featured: &str,
    tail: Option<String>,
    now: f64,
) -> String {
    answer(append(
        "feed_append_without_index",
        None,
        notes,
        featured,
        tail.as_deref(),
        now,
    ))
}

fn appended(
    entry: &str,
    list: &[AppendWire],
    path: &str,
    make: fn(ItemId, UnixSeconds) -> FeedCandidate,
) -> Result<Vec<FeedCandidate>, BindingError> {
    items(entry, path, list.len())?;
    list.iter()
        .enumerate()
        .map(|(i, a)| {
            let id = ItemId::new(&a.id).ok_or_else(|| shape(format!("{path}[{i}].id")))?;
            let at = UnixSeconds::new(a.at).ok_or_else(|| shape(format!("{path}[{i}].at")))?;
            Ok(make(id, at))
        })
        .collect()
}

fn append(
    entry: &str,
    posts: Option<(&Index, &str)>,
    notes: &str,
    featured: &str,
    tail: Option<&str>,
    now: f64,
) -> Result<Vec<FeedEntry>, BindingError> {
    if let Some((_, logged)) = posts {
        fit(entry, "logged", logged)?;
    }
    fit(entry, "notes", notes)?;
    fit(entry, "featured", featured)?;
    if let Some(t) = tail {
        fit(entry, "tail", t)?;
    }
    let now = seconds(now, "now")?;
    let notes: Vec<AppendWire> = wire(notes, "notes")?;
    let featured: Vec<AppendWire> = wire(featured, "featured")?;
    let tail = tail
        .map(|t| -> Result<(Seq, UnixSeconds), BindingError> {
            let t: TailWire = wire(t, "tail")?;
            Ok((
                Seq::new(t.seq).ok_or_else(|| shape("tail.seq"))?,
                UnixSeconds::new(t.feed_time).ok_or_else(|| shape("tail.feed_time"))?,
            ))
        })
        .transpose()?;
    let mut new = Vec::new();
    if let Some((index, logged)) = posts {
        let logged: Vec<LoggedWire> = wire(logged, "logged")?;
        items(entry, "logged", logged.len())?;
        new.extend(unlogged_posts(index, &logged)?);
    }
    new.extend(appended(entry, &notes, "notes", FeedCandidate::note)?);
    new.extend(appended(
        entry,
        &featured,
        "featured",
        FeedCandidate::featured,
    )?);
    Ok(core_feed_append(tail, new, now)?)
}

/// The index's Post candidates whose `(slug, feed_revision)` isn't in
/// `logged`. A pair the index doesn't list (another slug, or an older feed
/// revision of a listed one) or a pair given twice is refused, so `logged`
/// can only take away from the index's own Posts. The shell sends the log's
/// lines of every listed Post, so `logged` is checked against all of them,
/// those that are off included; only the candidates leave those out.
/// Checked against the candidates alone, the line of a Post turned off
/// would refuse the whole append, and no new Post would enter the Feed.
fn unlogged_posts(
    index: &Index,
    logged: &[LoggedWire],
) -> Result<Vec<FeedCandidate>, BindingError> {
    let index = index.get()?;
    let pair = |c: &FeedCandidate| match c.item() {
        FeedItem::Post {
            slug,
            feed_revision,
            ..
        } => Some((slug.as_str().to_owned(), feed_revision.get())),
        FeedItem::Note { .. } | FeedItem::Featured { .. } => None,
    };
    let listed: BTreeSet<(String, u64)> = index
        .posts()
        .iter()
        .map(|e| (e.slug().as_str().to_owned(), e.feed_revision().get()))
        .collect();
    let mut skip = BTreeSet::new();
    for (i, l) in logged.iter().enumerate() {
        let p = (l.slug.clone(), l.feed_revision);
        if !listed.contains(&p) || !skip.insert(p) {
            return Err(shape(format!("logged[{i}]")));
        }
    }
    Ok(feed_candidates(index)
        .into_iter()
        .filter(|c| pair(c).is_none_or(|p| !skip.contains(&p)))
        .collect())
}
