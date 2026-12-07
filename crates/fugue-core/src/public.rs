//! Public answers: what a reader's agent, a page or a feed gets. Each one
//! carries the public frame by its type, so no builder can leave it out.

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::Block;
use crate::config::{Licence, PublicFrame};
use crate::ids::{PostSlug, Revision, TagId, Timestamp};
use crate::markdown::TextBlock;
use crate::note::Note;
use crate::post::Post;
use crate::text::{FrameText, Summary, Title};
use crate::url::HttpsUrl;

/// A public answer: its `body` and the frame's `licence`, `about` and
/// `source`, as fixed fields (D-103, D-104, D-119). Only
/// [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
/// [`check_config`](crate::check_config) makes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicAnswer<T> {
    body: T,
    licence: Licence,
    about: FrameText,
    source: HttpsUrl,
}

impl<T> PublicAnswer<T> {
    /// `body` in the frame.
    pub fn new(body: T, frame: &PublicFrame) -> Self {
        Self {
            body,
            licence: frame.licence().clone(),
            about: frame.about().clone(),
            source: frame.source().clone(),
        }
    }
    /// The answer's body.
    pub fn body(&self) -> &T {
        &self.body
    }
    /// The content licence.
    pub fn licence(&self) -> &Licence {
        &self.licence
    }
    /// The `about` sentence.
    pub fn about(&self) -> &FrameText {
        &self.about
    }
    /// Where the code is.
    pub fn source(&self) -> &HttpsUrl {
        &self.source
    }
}

/// A Post as a reader sees it: its fields and Blocks. FUG-0013 adds Poll
/// counts, Reaction tallies and featured Responses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicPost {
    slug: PostSlug,
    title: Title,
    summary: Summary,
    tags: Vec<TagId>,
    published: Timestamp,
    updated: Timestamp,
    revision: Revision,
    blocks: Vec<Block>,
}

impl PublicPost {
    /// The Blocks, in order.
    pub fn blocks(&self) -> &[Block] {
        &self.blocks
    }
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
}

/// A Note as a reader sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicNote {
    published: Timestamp,
    text: TextBlock,
}

impl PublicNote {
    /// The Note's Text.
    pub fn text(&self) -> &TextBlock {
        &self.text
    }
}

/// The fixed answer for anything not published: the same whether a slug
/// never existed, was unpublished or is not listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct NotFound {
    message: String,
}

/// The not-found wording. It says nothing about whether anything was ever
/// published at the address.
pub const NOT_FOUND_MESSAGE: &str = "Nothing is published here.";

/// A Post's public answer: its fields and Blocks only.
pub fn public_post(post: &Post, frame: &PublicFrame) -> PublicAnswer<PublicPost> {
    PublicAnswer::new(
        PublicPost {
            slug: post.slug().clone(),
            title: post.title().clone(),
            summary: post.summary().clone(),
            tags: post.tags().to_vec(),
            published: post.published().clone(),
            updated: post.updated().clone(),
            revision: post.revision(),
            blocks: post.blocks().to_vec(),
        },
        frame,
    )
}

/// A Note's public answer.
pub fn public_note(note: &Note, frame: &PublicFrame) -> PublicAnswer<PublicNote> {
    PublicAnswer::new(
        PublicNote {
            published: note.published().clone(),
            text: note.text().clone(),
        },
        frame,
    )
}

/// The not-found answer.
pub fn not_found(frame: &PublicFrame) -> PublicAnswer<NotFound> {
    PublicAnswer::new(
        NotFound {
            message: NOT_FOUND_MESSAGE.to_owned(),
        },
        frame,
    )
}
