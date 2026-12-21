//! The Post document printer (FUG-0004): a checked [`Post`] back to the JSON
//! input form [`check_post`](crate::check_post) reads, in one canonical
//! form. These bytes are what Fugue stores and hashes, so a Post version is
//! the same version however its draft was written.
//!
//! Canonical: keys in sorted order, no white space, serde_json's string
//! escaping, Text and Quote as the core's own Markdown subset print
//! ([`to_subset_markdown`]). For every checked `p`,
//! `check_post(&post_document(&p)) == Ok(p)`.

use serde_json::{Map, Value, json};

use crate::block::Block;
use crate::markdown::to_subset_markdown;
use crate::post::Post;

/// One Block as the document writes it. Posts and Pages share it.
pub(crate) fn block_value(b: &Block) -> Value {
    let mut o = Map::new();
    let mut put = |k: &str, v: Value| {
        o.insert(k.to_owned(), v);
    };
    match b {
        Block::Text { text } => {
            put("kind", json!("text"));
            put("text", json!(to_subset_markdown(text.nodes())));
        }
        Block::Code { language, text } => {
            put("kind", json!("code"));
            if let Some(language) = language {
                put("language", json!(language.as_str()));
            }
            put("text", json!(text.as_str()));
        }
        Block::Quote { text, attribution } => {
            put("kind", json!("quote"));
            put("text", json!(to_subset_markdown(text.nodes())));
            if let Some(a) = attribution {
                put("attribution", json!(a.as_str()));
            }
        }
        Block::Prompt { id, question } => {
            put("kind", json!("prompt"));
            put("id", json!(id.as_str()));
            put("question", json!(question.as_str()));
        }
        Block::Poll {
            id,
            question,
            choices,
        } => {
            put("kind", json!("poll"));
            put("id", json!(id.as_str()));
            put("question", json!(question.as_str()));
            put(
                "choices",
                Value::Array(
                    choices
                        .iter()
                        .map(|c| json!({"id": c.id.as_str(), "label": c.label.as_str()}))
                        .collect(),
                ),
            );
        }
    }
    Value::Object(o)
}

/// The Post's canonical document bytes.
pub fn post_document(post: &Post) -> Vec<u8> {
    let doc = json!({
        "slug": post.slug().as_str(),
        "title": post.title().as_str(),
        "summary": post.summary().as_str(),
        "tags": post.tags().iter().map(|t| t.as_str()).collect::<Vec<_>>(),
        "published": post.published().as_str(),
        "updated": post.updated().as_str(),
        "revision": post.revision().get(),
        "blocks": post.blocks().iter().map(block_value).collect::<Vec<_>>(),
    });
    // A `Value` always serializes; the fallback is never reached.
    serde_json::to_vec(&doc).unwrap_or_default()
}
