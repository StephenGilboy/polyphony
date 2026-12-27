//! The Owner's words: the Post index (a handle made by the core's
//! `accept_post_index`), Post versions re-accepted from the index in every
//! call that needs one, Notes, the publish command's index rules and the
//! Markdown twins. No checked Post, Note or index goes into Rust as JSON.

use fugue_core::{
    Block, ContentHash, Environment, IndexEntry, Note, Post, PostIndex, PostSlug, PushToFeed,
    UnpublishedEntry, accept_post_index, accept_post_version, index_entry as core_index_entry,
    next_index_generation as core_next_generation, to_subset_markdown,
    unpublish_entry as core_unpublish_entry,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, shape};
use crate::wire_limits::fit;

/// The environment named `s`, by the core's own names.
pub(crate) fn environment(s: &str, path: &str) -> Result<Environment, BindingError> {
    [
        Environment::Local,
        Environment::Staging,
        Environment::Production,
    ]
    .into_iter()
    .find(|e| e.as_str() == s)
    .ok_or_else(|| shape(path))
}

/// The value of `T` the core serializes as the word `s`.
pub(crate) fn word<T: Serialize + Copy>(
    values: &[T],
    s: &str,
    path: &str,
) -> Result<T, BindingError> {
    values
        .iter()
        .copied()
        .find(|v| {
            serde_json::to_value(v)
                .ok()
                .as_ref()
                .and_then(|w| w.as_str())
                == Some(s)
        })
        .ok_or_else(|| shape(path))
}

/// A slug the shell passes: its shape refused without echoing it.
pub(crate) fn slug(s: &str) -> Result<PostSlug, BindingError> {
    PostSlug::try_from(s).map_err(|_| shape("slug"))
}

/// A Post index the core accepted, or why it didn't. Only
/// `accept_post_index` makes the index inside; its text must already have
/// been verified against the signing key by the shell (D-112).
#[wasm_bindgen]
pub struct Index(Result<PostIndex, BindingError>);

#[wasm_bindgen]
impl Index {
    /// Accepts the verified `text` of a Post index signed for `environment`.
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str, environment: &str) -> Index {
        Index(accept(text, environment))
    }

    /// The index as the core holds it, or why it was refused.
    pub fn status(&self) -> String {
        answer(self.get())
    }
}

fn accept(text: &str, env: &str) -> Result<PostIndex, BindingError> {
    fit("Index", "text", text)?;
    fit("Index", "environment", env)?;
    let env = environment(env, "environment")?;
    Ok(accept_post_index(text.as_bytes(), env)?)
}

impl Index {
    /// A handle for an index accepted (or refused) elsewhere in the binding.
    pub(crate) fn from_result(r: Result<PostIndex, BindingError>) -> Index {
        Index(r)
    }

    pub(crate) fn get(&self) -> Result<&PostIndex, BindingError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

/// The Post `text` as the index lists it under `slug`, re-accepted by the
/// core (`accept_post_version`), with `entry`'s caps on the slug and text.
pub(crate) fn listed_post(
    entry: &str,
    index: &Index,
    slug_text: &str,
    text: &str,
    text_argument: &str,
) -> Result<Post, BindingError> {
    fit(entry, "slug", slug_text)?;
    fit(entry, text_argument, text)?;
    let index = index.get()?;
    let slug = slug(slug_text)?;
    Ok(accept_post_version(index, &slug, text.as_bytes())?)
}

/// The Post the index lists under `slug`, if `text` is that version.
#[wasm_bindgen]
pub fn accept_post(index: &Index, slug: &str, text: &str) -> String {
    answer(listed_post("accept_post", index, slug, text, "text"))
}

/// Checks a Post document (the publish command's own copy).
#[wasm_bindgen]
pub fn check_post(text: &str) -> String {
    answer(
        fit("check_post", "text", text).and_then(|()| Ok(fugue_core::check_post(text.as_bytes())?)),
    )
}

/// Checks a Page document, as [`check_post`] does a Post: the checked Page,
/// its Text and Quotes as the tree a renderer draws (FUG-0019).
#[wasm_bindgen]
pub fn check_page(text: &str) -> String {
    answer(
        fit("check_page", "text", text).and_then(|()| Ok(fugue_core::check_page(text.as_bytes())?)),
    )
}

/// Checks a Note.
#[wasm_bindgen]
pub fn check_note(text: &str, config: &Config) -> String {
    answer(note("check_note", text, config))
}

fn note(entry: &str, text: &str, config: &Config) -> Result<Note, BindingError> {
    fit(entry, "text", text)?;
    Ok(fugue_core::check_note(text.as_bytes(), config.get()?)?)
}

/// The index entry for the Post `post_text`, stored as `version` under
/// `slug`, given the last signed index `previous` and whether to push it to
/// the Feed (`push`, `dont_push` or `use_default`).
#[wasm_bindgen]
pub fn index_entry(
    previous: &Index,
    slug: &str,
    version: &str,
    post_text: &str,
    push: &str,
    config: &Config,
) -> String {
    answer(entry(
        "index_entry",
        Some(previous),
        slug,
        version,
        post_text,
        push,
        config,
    ))
}

/// The index entry for the Post `post_text` when no index was signed
/// before (the first publish).
#[wasm_bindgen]
pub fn first_index_entry(
    slug: &str,
    version: &str,
    post_text: &str,
    push: &str,
    config: &Config,
) -> String {
    answer(entry(
        "first_index_entry",
        None,
        slug,
        version,
        post_text,
        push,
        config,
    ))
}

fn entry(
    name: &str,
    previous: Option<&Index>,
    slug_text: &str,
    version: &str,
    post_text: &str,
    push: &str,
    config: &Config,
) -> Result<IndexEntry, BindingError> {
    fit(name, "slug", slug_text)?;
    fit(name, "version", version)?;
    fit(name, "post_text", post_text)?;
    fit(name, "push", push)?;
    let slug = slug(slug_text)?;
    let version = ContentHash::try_from(version).map_err(|_| shape("version"))?;
    let push = word(
        &[
            PushToFeed::Push,
            PushToFeed::DontPush,
            PushToFeed::UseDefault,
        ],
        push,
        "push",
    )?;
    let post = fugue_core::check_post(post_text.as_bytes())?;
    let config = config.get()?;
    let previous = previous.map(Index::get).transpose()?;
    let prior = previous.and_then(|i| i.previous(&slug));
    Ok(core_index_entry(
        prior,
        &slug,
        version,
        &post,
        push,
        config.feed(),
    )?)
}

/// The record kept when the Post listed under `slug` in `previous` is
/// unpublished. A slug the index doesn't list is the core's `not_listed`.
#[wasm_bindgen]
pub fn unpublish_entry(previous: &Index, slug: &str) -> String {
    answer(unpublished(previous, slug))
}

fn unpublished(previous: &Index, slug_text: &str) -> Result<UnpublishedEntry, BindingError> {
    fit("unpublish_entry", "slug", slug_text)?;
    let index = previous.get()?;
    let slug = slug(slug_text)?;
    match index.entry(&slug) {
        Some(e) => Ok(core_unpublish_entry(e)),
        // The core's own refusal for a slug the index doesn't list.
        None => Err(accept_post_version(index, &slug, b"")
            .err()
            .unwrap_or_default()
            .into()),
    }
}

/// The generation of the next index to sign after `previous`.
#[wasm_bindgen]
pub fn next_index_generation(previous: &Index) -> String {
    answer(
        previous
            .get()
            .and_then(|p| Ok(core_next_generation(Some(p))?)),
    )
}

/// The generation of the first index to sign.
#[wasm_bindgen]
pub fn first_index_generation() -> String {
    answer(core_next_generation(None).map_err(BindingError::from))
}

/// One Text Block's Markdown twin.
#[derive(Debug, Serialize, JsonSchema)]
pub struct TextMarkdown {
    /// The Block's position in the Post.
    pub block: usize,
    /// The Block in the Markdown subset, printed by the core.
    pub markdown: String,
}

/// Each Text Block of the Post listed under `slug`, printed by the core's
/// `to_subset_markdown` (provisional: FU-352).
#[wasm_bindgen]
pub fn text_markdown(index: &Index, slug: &str, post_text: &str) -> String {
    answer(
        listed_post("text_markdown", index, slug, post_text, "post_text").map(|post| {
            post.blocks()
                .iter()
                .enumerate()
                .filter_map(|(block, b)| match b {
                    Block::Text { text } => Some(TextMarkdown {
                        block,
                        markdown: to_subset_markdown(text.nodes()),
                    }),
                    _ => None,
                })
                .collect::<Vec<_>>()
        }),
    )
}

/// A Note printed by the core's `to_subset_markdown`.
#[wasm_bindgen]
pub fn note_markdown(text: &str, config: &Config) -> String {
    answer(note("note_markdown", text, config).map(|n| to_subset_markdown(n.text().nodes())))
}
