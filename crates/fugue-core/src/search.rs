//! Search (FUG-0003): the words a reader searches with, the plain text of
//! Posts and Notes for the full-text index, keeping that index in step with
//! the Post index and the published Notes, and the page of hits a reader
//! gets.
//!
//! The full-text index (an FTS5 table in Fugue's D1) is never trusted: every
//! hit is checked here against the Post index being served and the Note's
//! own row, so a lagging or tampered row can't show what isn't published.
//! The words become one FTS5 MATCH string here, each word quoted, and the
//! shell binds it as one parameter: no FTS5 or SQL syntax in the words is
//! ever read as such.

use std::collections::{BTreeMap, BTreeSet};

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::Block;
use crate::config::FugueConfig;
use crate::error::{FugueError, Rule};
use crate::feed::ItemId;
use crate::ids::{ContentHash, PostSlug, Timestamp};
use crate::index::PostIndex;
use crate::limits::{MAX_SEARCH_CHARS, MAX_SEARCH_TEXT_BYTES, MAX_SEARCH_WORDS};
use crate::markdown::{Inline, Node, TextBlock};
use crate::note::{Note, check_note};
use crate::post::Post;
use crate::public::PublicAnswer;
use crate::text::{Summary, Title};

/// The FTS5 MATCH string for a reader's words: each word a quoted FTS5
/// string (`"` doubled inside), the words joined by spaces (all must
/// match). Only [`search_words`] makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchMatch(String);

impl SearchMatch {
    /// The MATCH string, to bind as one parameter.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The words a reader searches with, as an FTS5 MATCH string. Refused: only
/// whitespace (`empty`), more than [`MAX_SEARCH_CHARS`] characters
/// (`too_long`), more than [`MAX_SEARCH_WORDS`] words (`too_many`), or a
/// control or other refused character (`refused_character`). No sample is
/// kept: a reader's words are never logged (D-118).
pub fn search_words(text: &str) -> Result<SearchMatch, FugueError> {
    if text.trim().is_empty() {
        return Err(FugueError::new("$", Rule::Empty));
    }
    if text.chars().count() > MAX_SEARCH_CHARS {
        return Err(FugueError::new("$", Rule::TooLong));
    }
    let refused = |c: char| c.is_control() || counterpoint::refused::is_refused(c);
    if text.chars().any(|c| c != ' ' && refused(c)) {
        return Err(FugueError::new("$", Rule::RefusedCharacter));
    }
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.len() > MAX_SEARCH_WORDS {
        return Err(FugueError::new("$", Rule::TooMany));
    }
    let quoted: Vec<String> = words
        .iter()
        .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
        .collect();
    Ok(SearchMatch(quoted.join(" ")))
}

/// Appends an inline tree's words: text, code and link text, never a URL.
fn inline_text(out: &mut String, content: &[Inline]) {
    for i in content {
        match i {
            Inline::Text { text } | Inline::Code { text } => out.push_str(text),
            Inline::Emphasis { content }
            | Inline::Strong { content }
            | Inline::Link { content, .. } => inline_text(out, content),
            Inline::SoftBreak => out.push(' '),
        }
    }
}

fn text_block(out: &mut String, text: &TextBlock) {
    for node in text.nodes() {
        match node {
            Node::Paragraph { content } | Node::Heading { content, .. } => {
                inline_text(out, content);
                out.push('\n');
            }
            Node::List { items, .. } => {
                for item in items {
                    inline_text(out, item);
                    out.push('\n');
                }
            }
        }
    }
}

/// `s` cut to at most [`MAX_SEARCH_TEXT_BYTES`] bytes, at a character
/// boundary: the full-text row stays under D1's row size whatever the Post.
fn capped(mut s: String) -> String {
    if s.len() > MAX_SEARCH_TEXT_BYTES {
        let mut end = MAX_SEARCH_TEXT_BYTES;
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        s.truncate(end);
    }
    s
}

/// A Post's words for the full-text index, as plain text: its title,
/// summary, Text and Quote Blocks (link text but never a URL), attributions,
/// Prompt and Poll questions, choice labels and Code. At most
/// [`MAX_SEARCH_TEXT_BYTES`].
pub fn post_search_text(post: &Post) -> String {
    let mut out = String::new();
    out.push_str(post.title().as_str());
    out.push('\n');
    out.push_str(post.summary().as_str());
    out.push('\n');
    for b in post.blocks() {
        match b {
            Block::Text { text } => text_block(&mut out, text),
            Block::Quote { text, attribution } => {
                text_block(&mut out, text);
                if let Some(a) = attribution {
                    out.push_str(a.as_str());
                    out.push('\n');
                }
            }
            Block::Code { text, .. } => {
                out.push_str(text.as_str());
                out.push('\n');
            }
            Block::Prompt { question, .. } => {
                out.push_str(question.as_str());
                out.push('\n');
            }
            Block::Poll {
                question, choices, ..
            } => {
                out.push_str(question.as_str());
                out.push('\n');
                for c in choices {
                    out.push_str(c.label.as_str());
                    out.push('\n');
                }
            }
        }
    }
    capped(out)
}

/// A Note's words for the full-text index: its Text, as plain text.
pub fn note_search_text(note: &Note) -> String {
    let mut out = String::new();
    text_block(&mut out, note.text());
    capped(out)
}

/// A `notes` row as the shell read it: the Note's id, its stored JSON, the
/// SHA-256 stored beside it and whether it is published.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteRow {
    /// Its id.
    pub id: ItemId,
    /// The Note's JSON bytes as stored.
    pub body: Vec<u8>,
    /// The SHA-256 stored with it.
    pub body_sha256: ContentHash,
    /// Whether it is published (not unpublished).
    pub published: bool,
}

/// The Note in `row`, if it may be shown or indexed: published, its body
/// hashing to its stored SHA-256, and passing [`check_note`]. Anything else
/// is passed over, as an unpublished Note is: never shown, never indexed.
pub fn shown_note(row: &NoteRow, config: &FugueConfig) -> Option<Note> {
    if !row.published || ContentHash::of(&row.body) != row.body_sha256 {
        return None;
    }
    check_note(&row.body, config).ok()
}

/// A Note's full-text row text: its body must hash to `body_sha256`
/// (`hash_mismatch`) and pass [`check_note`]; a Note that fails isn't
/// indexed.
pub fn note_search_row(
    body: &[u8],
    body_sha256: &ContentHash,
    config: &FugueConfig,
) -> Result<String, Vec<FugueError>> {
    if &ContentHash::of(body) != body_sha256 {
        return Err(vec![FugueError::new("$", Rule::HashMismatch)]);
    }
    Ok(note_search_text(&check_note(body, config)?))
}

/// One window of the search sync: what to remove from and add to the
/// full-text index, by key, and where the next window starts (`None`: from
/// the beginning again).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SearchSync {
    /// Keys whose rows to delete (a changed one is also in `add`).
    pub remove: Vec<String>,
    /// Keys to index now, in key order, at most one batch.
    pub add: Vec<String>,
    /// The key the next window starts after; `None` wraps to the start.
    pub next_after: Option<String>,
}

/// The rows a window covers, after `after`, read in key order at most
/// `batch` at a time: strictly ascending and after `after`, or the shell is
/// at fault (`sync_out_of_order`).
fn window_rows<'a, K: Ord + 'a>(
    after: Option<&K>,
    rows: impl Iterator<Item = &'a K>,
    batch: usize,
) -> Result<(usize, Option<&'a K>), FugueError> {
    let mut last: Option<&K> = after;
    let mut n = 0;
    let mut first_last = None;
    for k in rows {
        if last.is_some_and(|l| k <= l) {
            return Err(FugueError::new("$", Rule::SyncOutOfOrder));
        }
        last = Some(k);
        first_last = Some(k);
        n += 1;
    }
    if n > batch {
        return Err(FugueError::new("$", Rule::SyncOutOfOrder));
    }
    Ok((n, first_last))
}

/// The diff of one window: `target` is what should be indexed (key to
/// version), `stored` what is; both already cut to the window.
fn diff(
    target: &BTreeMap<String, String>,
    stored: &BTreeMap<String, String>,
    upper: Option<&str>,
    batch: usize,
) -> SearchSync {
    let remove: Vec<String> = stored
        .iter()
        .filter(|(k, v)| target.get(*k) != Some(*v))
        .map(|(k, _)| k.clone())
        .collect();
    let pending: Vec<&String> = target
        .iter()
        .filter(|(k, v)| stored.get(*k) != Some(*v))
        .map(|(k, _)| k)
        .collect();
    let add: Vec<String> = pending.iter().take(batch).map(|k| (*k).clone()).collect();
    let next_after = if pending.len() > batch {
        add.last().cloned()
    } else {
        upper.map(str::to_owned)
    };
    SearchSync {
        remove,
        add,
        next_after,
    }
}

/// One window of the Post sync: the index's listed Posts after `after`
/// against the `stored` rows of the full-text index's Post table read after
/// `after` (key order, `LIMIT batch`). A full read (`batch` rows) ends the
/// window at its last slug; a short one runs it to the end. Rows not listed
/// at that version are removed; listed Posts not stored at their version are
/// added, at most `batch`. A Post that is off counts as not listed.
pub fn search_sync(
    index: &PostIndex,
    after: Option<&PostSlug>,
    stored: &[(PostSlug, ContentHash)],
    batch: usize,
) -> Result<SearchSync, FugueError> {
    let (n, last) = window_rows(after, stored.iter().map(|(s, _)| s), batch)?;
    let upper = if n == batch { last } else { None };
    let in_window = |s: &PostSlug| after.is_none_or(|a| s > a) && upper.is_none_or(|u| s <= u);
    let target: BTreeMap<String, String> = index
        .posts()
        .iter()
        .filter(|e| e.discoverable() && in_window(e.slug()))
        .map(|e| {
            (
                e.slug().as_str().to_owned(),
                e.version().as_str().to_owned(),
            )
        })
        .collect();
    let stored: BTreeMap<String, String> = stored
        .iter()
        .map(|(s, v)| (s.as_str().to_owned(), v.as_str().to_owned()))
        .collect();
    Ok(diff(&target, &stored, upper.map(PostSlug::as_str), batch))
}

/// A Note's state in `notes`, as the sync reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteState {
    /// Its id.
    pub id: ItemId,
    /// The SHA-256 stored with it.
    pub body_sha256: ContentHash,
    /// Whether it is published.
    pub published: bool,
}

/// One window of the Note sync: the `notes` rows and the indexed Notes, each
/// read after `after` in id order (`LIMIT batch`). The window ends at the
/// smaller last id of a full read, or runs to the end when both are short.
/// Indexed Notes that are no longer published, or were indexed at another
/// hash, are removed; published Notes not indexed at their hash are added,
/// at most `batch`.
pub fn note_search_sync(
    after: Option<&ItemId>,
    notes: &[NoteState],
    indexed: &[(ItemId, ContentHash)],
    batch: usize,
) -> Result<SearchSync, FugueError> {
    let (n1, last1) = window_rows(after, notes.iter().map(|n| &n.id), batch)?;
    let (n2, last2) = window_rows(after, indexed.iter().map(|(i, _)| i), batch)?;
    let ends = [
        (n1 == batch).then_some(last1).flatten(),
        (n2 == batch).then_some(last2).flatten(),
    ];
    let upper = ends.into_iter().flatten().min();
    let in_window = |i: &ItemId| upper.is_none_or(|u| i <= u);
    let target: BTreeMap<String, String> = notes
        .iter()
        .filter(|n| n.published && in_window(&n.id))
        .map(|n| (n.id.as_str().to_owned(), n.body_sha256.as_str().to_owned()))
        .collect();
    let stored: BTreeMap<String, String> = indexed
        .iter()
        .filter(|(i, _)| in_window(i))
        .map(|(i, h)| (i.as_str().to_owned(), h.as_str().to_owned()))
        .collect();
    Ok(diff(&target, &stored, upper.map(ItemId::as_str), batch))
}

/// A row the full-text search matched, as the shell read it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SearchHit {
    /// A Post's row: its slug and the version it was indexed at.
    Post {
        /// The slug.
        slug: PostSlug,
        /// The version indexed.
        version: ContentHash,
    },
    /// A Note's row: its id and the hash it was indexed at.
    Note {
        /// The id.
        id: ItemId,
        /// The body hash indexed.
        body_sha256: ContentHash,
    },
}

/// One search result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SearchItem {
    /// A Post.
    Post {
        /// The slug.
        slug: PostSlug,
        /// The title.
        title: Title,
        /// The summary.
        summary: Summary,
    },
    /// A Note.
    Note {
        /// Its id.
        id: ItemId,
        /// When it was published.
        published: Timestamp,
        /// Its one Text Block.
        text: TextBlock,
    },
}

/// The search results, best match first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SearchPage {
    /// The results, best match first.
    items: Vec<SearchItem>,
}

impl SearchPage {
    /// The results.
    pub fn items(&self) -> &[SearchItem] {
        &self.items
    }
}

/// The search page from the matched rows, in rank order, at most the page
/// size: a Post hit only if `index` (the one being served) lists that slug
/// at that version, discoverable (the sync works in windows, so the row of a
/// Post just turned off can still be there), and its Post is in `posts` at
/// the listed revision; a Note
/// hit only if its row is published, hashes to what it was indexed at and
/// passes [`check_note`]. Every other hit, and a key already shown, is dropped.
pub fn search_page(
    hits: &[SearchHit],
    index: Option<&PostIndex>,
    posts: &[Post],
    notes: &[NoteRow],
    config: &FugueConfig,
) -> PublicAnswer<SearchPage> {
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    for hit in hits {
        if items.len() >= config.feed().page_size() {
            break;
        }
        let item = match hit {
            SearchHit::Post { slug, version } => {
                if seen.contains(&(0, slug.as_str().to_owned())) {
                    continue;
                }
                let Some(entry) = index.and_then(|i| i.entry(slug)) else {
                    continue;
                };
                if entry.version() != version || !entry.discoverable() {
                    continue;
                }
                let Some(post) = posts
                    .iter()
                    .find(|p| p.slug() == slug && p.revision() == entry.revision())
                else {
                    continue;
                };
                SearchItem::Post {
                    slug: slug.clone(),
                    title: post.title().clone(),
                    summary: post.summary().clone(),
                }
            }
            SearchHit::Note { id, body_sha256 } => {
                if seen.contains(&(1, id.as_str().to_owned())) {
                    continue;
                }
                let Some(row) = notes.iter().find(|r| &r.id == id) else {
                    continue;
                };
                if &row.body_sha256 != body_sha256 {
                    continue;
                }
                let Some(note) = shown_note(row, config) else {
                    continue;
                };
                SearchItem::Note {
                    id: id.clone(),
                    published: note.published().clone(),
                    text: note.text().clone(),
                }
            }
        };
        let key = match &item {
            SearchItem::Post { slug, .. } => (0, slug.as_str().to_owned()),
            SearchItem::Note { id, .. } => (1, id.as_str().to_owned()),
        };
        seen.insert(key);
        items.push(item);
    }
    PublicAnswer::new(SearchPage { items }, config.frame())
}
