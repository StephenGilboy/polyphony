//! Search (FUG-0003): the reader's words as an FTS5 MATCH string, the
//! search sync's windows for Posts and Notes, the text of each row it adds,
//! and the page of hits. Plus [`PageTexts`], the Post and Note texts a
//! latest or search page needs, each re-accepted or checked in Rust.

use fugue_core::{
    ContentHash, ItemId, NoteRow, NoteState, Post, PostIndex, PostSlug, PublicAnswer, SearchHit,
    SearchPage, SearchSync, accept_post_version, note_search_row as core_note_row,
    note_search_sync as core_note_sync, post_search_text as core_post_text,
    search_page as core_search_page, search_sync as core_search_sync,
    search_words as core_search_words,
};
use schemars::JsonSchema;
use serde::Deserialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, shape, wire};
use crate::publishing::{Index, listed_post, slug};
use crate::wire_limits::{WIRE_FETCHED_ITEMS, fit, items};

/// The words as an FTS5 MATCH string, to bind as one parameter.
#[wasm_bindgen]
pub fn search_words(words: &str) -> String {
    answer(
        fit("search_words", "words", words)
            .and_then(|()| Ok(core_search_words(words)?.as_str().to_owned())),
    )
}

/// How many rows the search sync reads and adds per window, and how many
/// hits a page shows: the config's page size.
#[wasm_bindgen]
pub fn search_batch(config: &Config) -> String {
    answer(config.get().map(|c| c.feed().page_size()))
}

/// A row of the full-text index's Post table.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StoredPostWire {
    /// The slug.
    pub slug: String,
    /// The version indexed.
    pub version: String,
}

fn hash(s: &str, path: &str) -> Result<ContentHash, BindingError> {
    ContentHash::try_from(s).map_err(|_| shape(path))
}

fn after<T>(
    entry: &str,
    after: Option<&str>,
    parse: impl Fn(&str) -> Option<T>,
) -> Result<Option<T>, BindingError> {
    after
        .map(|a| {
            fit(entry, "after", a)?;
            parse(a).ok_or_else(|| shape("after"))
        })
        .transpose()
}

/// One window of the Post sync: `stored` is the Post table's rows after
/// `after`, read in slug order with `LIMIT` the batch.
#[wasm_bindgen]
pub fn search_sync(index: &Index, after: Option<String>, stored: &str, config: &Config) -> String {
    answer((|| -> Result<SearchSync, BindingError> {
        fit("search_sync", "stored", stored)?;
        let start = self::after("search_sync", after.as_deref(), |a| {
            PostSlug::try_from(a).ok()
        })?;
        let rows: Vec<StoredPostWire> = wire(stored, "stored")?;
        items("search_sync", "stored", rows.len())?;
        let rows = rows
            .iter()
            .enumerate()
            .map(|(i, r)| {
                Ok((
                    PostSlug::try_from(r.slug.as_str())
                        .map_err(|_| shape(format!("stored[{i}].slug")))?,
                    hash(&r.version, &format!("stored[{i}].version"))?,
                ))
            })
            .collect::<Result<Vec<_>, BindingError>>()?;
        let batch = config.get()?.feed().page_size();
        Ok(core_search_sync(
            index.get()?,
            start.as_ref(),
            &rows,
            batch,
        )?)
    })())
}

/// The full-text text of the Post the index lists under `slug`, if `text`
/// is that version.
#[wasm_bindgen]
pub fn post_search_text(index: &Index, slug: &str, text: &str) -> String {
    answer(listed_post("post_search_text", index, slug, text, "text").map(|p| core_post_text(&p)))
}

/// A `notes` row's state, as the sync reads it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NoteStateWire {
    /// Its id.
    pub id: String,
    /// The SHA-256 stored with it.
    pub body_sha256: String,
    /// Whether it is published.
    pub published: bool,
}

/// A row of the full-text index's Note table.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct IndexedNoteWire {
    /// Its id.
    pub id: String,
    /// The hash it was indexed at.
    pub body_sha256: String,
}

fn item_id(s: &str, path: &str) -> Result<ItemId, BindingError> {
    ItemId::new(s).ok_or_else(|| shape(path))
}

/// One window of the Note sync: `notes` and `indexed` are each read after
/// `after` in id order with `LIMIT` the batch.
#[wasm_bindgen]
pub fn note_search_sync(
    after: Option<String>,
    notes: &str,
    indexed: &str,
    config: &Config,
) -> String {
    answer((|| -> Result<SearchSync, BindingError> {
        fit("note_search_sync", "notes", notes)?;
        fit("note_search_sync", "indexed", indexed)?;
        let start = self::after("note_search_sync", after.as_deref(), ItemId::new)?;
        let n: Vec<NoteStateWire> = wire(notes, "notes")?;
        items("note_search_sync", "notes", n.len())?;
        let x: Vec<IndexedNoteWire> = wire(indexed, "indexed")?;
        items("note_search_sync", "indexed", x.len())?;
        let n = n
            .iter()
            .enumerate()
            .map(|(i, r)| {
                Ok(NoteState {
                    id: item_id(&r.id, &format!("notes[{i}].id"))?,
                    body_sha256: hash(&r.body_sha256, &format!("notes[{i}].body_sha256"))?,
                    published: r.published,
                })
            })
            .collect::<Result<Vec<_>, BindingError>>()?;
        let x = x
            .iter()
            .enumerate()
            .map(|(i, r)| {
                Ok((
                    item_id(&r.id, &format!("indexed[{i}].id"))?,
                    hash(&r.body_sha256, &format!("indexed[{i}].body_sha256"))?,
                ))
            })
            .collect::<Result<Vec<_>, BindingError>>()?;
        let batch = config.get()?.feed().page_size();
        Ok(core_note_sync(start.as_ref(), &n, &x, batch)?)
    })())
}

/// The full-text text of a Note, if its body hashes to `body_sha256` and
/// the core accepts it.
#[wasm_bindgen]
pub fn note_search_row(body: &str, body_sha256: &str, config: &Config) -> String {
    answer((|| -> Result<String, BindingError> {
        fit("note_search_row", "body", body)?;
        fit("note_search_row", "body_sha256", body_sha256)?;
        let h = hash(body_sha256, "body_sha256")?;
        Ok(core_note_row(body.as_bytes(), &h, config.get()?)?)
    })())
}

/// The Post and Note texts one page needs, each checked as it is added: a
/// Post re-accepted from the index the handle was made with, a Note kept
/// with its stored hash and state for the core to check. At most a page and
/// one more of each.
#[wasm_bindgen]
pub struct PageTexts {
    index: Result<Option<PostIndex>, BindingError>,
    posts: Vec<Post>,
    notes: Vec<NoteRow>,
}

/// Texts checked against `index`. A function, not a constructor: the
/// handle has no `status` of its own, each add answers for itself.
#[wasm_bindgen]
pub fn page_texts(index: &Index) -> PageTexts {
    PageTexts {
        index: index.get().map(|i| Some(i.clone())),
        posts: Vec::new(),
        notes: Vec::new(),
    }
}

impl PageTexts {
    pub(crate) fn index(&self) -> Result<Option<&PostIndex>, BindingError> {
        self.index
            .as_ref()
            .map(Option::as_ref)
            .map_err(Clone::clone)
    }
    pub(crate) fn posts(&self) -> &[Post] {
        &self.posts
    }
    pub(crate) fn notes(&self) -> &[NoteRow] {
        &self.notes
    }
}

/// Texts for a page with no Post index: Notes only.
#[wasm_bindgen]
pub fn page_texts_without_index() -> PageTexts {
    PageTexts {
        index: Ok(None),
        posts: Vec::new(),
        notes: Vec::new(),
    }
}

/// Adds the Post the handle's index lists under `slug`, if `text` is that
/// version; otherwise the core's refusal, and nothing is added.
#[wasm_bindgen]
pub fn page_texts_add_post(texts: &mut PageTexts, slug: &str, text: &str) -> String {
    answer((|| -> Result<(), BindingError> {
        fit("page_texts_add_post", "slug", slug)?;
        fit("page_texts_add_post", "text", text)?;
        if texts.posts.len() >= WIRE_FETCHED_ITEMS {
            return Err(BindingError::TooLarge {
                path: "texts".to_owned(),
            });
        }
        let Some(index) = texts.index()? else {
            return Err(shape("texts"));
        };
        let post = accept_post_version(index, &self::slug(slug)?, text.as_bytes())?;
        texts.posts.push(post);
        Ok(())
    })())
}

/// Adds a `notes` row: its id, stored body, stored hash and state. The core
/// checks it when the page is made.
#[wasm_bindgen]
pub fn page_texts_add_note(
    texts: &mut PageTexts,
    id: &str,
    body: &str,
    body_sha256: &str,
    published: bool,
) -> String {
    answer((|| -> Result<(), BindingError> {
        fit("page_texts_add_note", "id", id)?;
        fit("page_texts_add_note", "body", body)?;
        fit("page_texts_add_note", "body_sha256", body_sha256)?;
        if texts.notes.len() >= WIRE_FETCHED_ITEMS {
            return Err(BindingError::TooLarge {
                path: "texts".to_owned(),
            });
        }
        texts.notes.push(NoteRow {
            id: item_id(id, "id")?,
            body: body.as_bytes().to_vec(),
            body_sha256: hash(body_sha256, "body_sha256")?,
            published,
        });
        Ok(())
    })())
}

/// A row the full-text search matched.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SearchHitWire {
    /// `post` or `note`.
    pub kind: String,
    /// The slug or the Note id.
    pub key: String,
    /// The version or body hash it was indexed at.
    pub version: String,
}

/// The search page from the matched rows in rank order, every hit checked
/// against the handle's index (if any) and its Post and Note texts.
#[wasm_bindgen]
pub fn search_page(hits: &str, texts: &PageTexts, config: &Config) -> String {
    answer((|| -> Result<PublicAnswer<SearchPage>, BindingError> {
        fit("search_page", "hits", hits)?;
        let h: Vec<SearchHitWire> = wire(hits, "hits")?;
        items("search_page", "hits", h.len())?;
        let hits = h
            .iter()
            .enumerate()
            .map(|(i, w)| {
                let at = |f: &str| format!("hits[{i}].{f}");
                let version = hash(&w.version, &at("version"))?;
                match w.kind.as_str() {
                    "post" => Ok(SearchHit::Post {
                        slug: PostSlug::try_from(w.key.as_str()).map_err(|_| shape(at("key")))?,
                        version,
                    }),
                    "note" => Ok(SearchHit::Note {
                        id: item_id(&w.key, &at("key"))?,
                        body_sha256: version,
                    }),
                    _ => Err(shape(at("kind"))),
                }
            })
            .collect::<Result<Vec<_>, BindingError>>()?;
        Ok(core_search_page(
            &hits,
            texts.index()?,
            texts.posts(),
            texts.notes(),
            config.get()?,
        ))
    })())
}
