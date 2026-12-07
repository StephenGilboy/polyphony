//! Fugue's pure core for the Owner's words: Blocks, the Markdown subset,
//! Posts, Notes, the Post index and the public frame. See GLOSSARY.md
//! (Publishing).
//!
//! Nothing reaches a reader except through the checked Block tree. Every
//! function is pure: no IO, no clock, no randomness (D-03, D-30). The Note
//! length and the public frame are config passed in (D-06, D-104); the code
//! names no Owner and no licence. Readers' words (Responses, moderation,
//! Reactions, Votes, the Feed) are FUG-0013's, in this crate.
//!
//! # Ways in
//!
//! A [`Post`], [`Note`], [`PostIndex`] or [`FugueConfig`] can only be
//! obtained from [`check_post`] / [`accept_post_version`], [`check_note`],
//! [`accept_post_index`] or [`check_config`]. Each takes **bytes** and checks,
//! in this order and before any other rule: a byte cap derived from the
//! [`limits`], UTF-8, a nesting cap, strict JSON (no duplicate key, no
//! `__proto__`, `constructor` or `prototype` key, no unknown field, whole
//! numbers only) and refused characters (`counterpoint::refused`). Every
//! problem comes back with its JSON path and rule, up to
//! [`MAX_PROBLEMS`](limits::MAX_PROBLEMS).
//!
//! ```compile_fail
//! let post: fugue_core::Post = serde_json::from_str("{}").unwrap();
//! ```
//!
//! ```compile_fail
//! let config: fugue_core::FugueConfig = serde_json::from_str("{}").unwrap();
//! ```
//!
//! # Rendering
//!
//! Renderers (FUG-0008, FUG-0010, FU-209) treat the tree as data: they
//! escape every [`Inline::Text`], [`Inline::Code`] and [`Block::Code`], put
//! Code only in code elements, and never turn a bare URL into a link. Only
//! [`Inline::Link`] is a link.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod block;
mod config;
mod content;
mod digest;
mod error;
mod fold;
mod ids;
mod index;
mod json;
pub mod limits;
mod markdown;
pub mod net;
mod note;
mod post;
mod public;
mod text;
mod url;

pub use block::{Block, Choice};
pub use config::{FugueConfig, Licence, NotesConfig, PublicFrame, check_config};
pub use error::{FugueError, Rule};
pub use fold::fold;
pub use ids::{
    ChoiceId, CodeLanguage, ContentHash, Environment, PollId, PostSlug, PromptId, Revision, TagId,
    Timestamp,
};
pub use index::{IndexEntry, PostIndex, accept_post_index, accept_post_version};
pub use markdown::{Inline, Node, TextBlock, parse_text, to_subset_markdown};
pub use note::{Note, check_note};
pub use post::{Post, check_post};
pub use public::{
    NOT_FOUND_MESSAGE, NotFound, PublicAnswer, PublicNote, PublicPost, not_found, public_note,
    public_post,
};
pub use text::{
    Attribution, ChoiceLabel, CodeText, FrameText, LicenceName, PlainText, Question, Summary, Title,
};
pub use url::HttpsUrl;
