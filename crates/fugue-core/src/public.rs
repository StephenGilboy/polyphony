//! Public answers: what a reader's agent, a page or a feed gets. Each one
//! carries the public frame by its type, so no builder can leave it out.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::Block;
use crate::config::{Licence, PublicFrame};
use crate::featured::FeaturedResponse;
use crate::feed::{FeedItem, Page};
use crate::ids::{ChoiceId, PollId};
use crate::ids::{PostSlug, Revision, TagId, Timestamp};
use crate::markdown::TextBlock;
use crate::note::Note;
use crate::post::Post;
use crate::tally::{Reaction, Tallies};
use crate::text::{FrameText, Summary, Title};
use crate::url::HttpsUrl;

/// A public answer: its `body` and the frame's `licence`, `about` and
/// `source`, as fixed fields (D-103, D-104, D-119). Only
/// [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
/// [`check_config`](crate::check_config) makes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicAnswer<T> {
    /// The answer's body.
    body: T,
    /// The content licence.
    licence: Licence,
    /// The `about` sentence.
    about: FrameText,
    /// Where the code that serves this is.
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

/// A Post as a reader sees it: its fields and Blocks, and, when there are
/// any, its Poll tallies, Reaction tallies and featured Responses. Empty
/// answers add no keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicPost {
    /// The slug.
    slug: PostSlug,
    /// The title.
    title: Title,
    /// The summary.
    summary: Summary,
    /// The Tags, in order.
    tags: Vec<TagId>,
    /// When it was first published.
    published: Timestamp,
    /// When it was last updated; never before `published`.
    updated: Timestamp,
    /// The revision.
    revision: Revision,
    /// The Blocks, in order.
    blocks: Vec<Block>,
    /// Each Poll's tallies, verified and web apart.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    polls: BTreeMap<PollId, Tallies<ChoiceId>>,
    /// The Reaction tallies, verified and web apart.
    #[serde(skip_serializing_if = "Tallies::is_empty")]
    reactions: Tallies<Reaction>,
    /// The featured Responses, each labelled as a reader's words.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    featured: Vec<FeaturedResponse>,
}

/// What readers did with a Post: Poll and Reaction tallies and featured
/// Responses, from the shell's reads.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PostAnswers {
    /// Each Poll's tallies.
    pub polls: BTreeMap<PollId, Tallies<ChoiceId>>,
    /// The Reaction tallies.
    pub reactions: Tallies<Reaction>,
    /// The featured Responses.
    pub featured: Vec<FeaturedResponse>,
}

impl PostAnswers {
    /// No answers: the public Post is its fields and Blocks only.
    pub fn none() -> Self {
        Self::default()
    }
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
    /// When it was first published.
    published: Timestamp,
    /// Its one Text Block.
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
    /// The fixed wording.
    message: String,
}

/// The not-found wording. It says nothing about whether anything was ever
/// published at the address.
pub const NOT_FOUND_MESSAGE: &str = "Nothing is published here.";

/// A Post's public answer: its fields and Blocks, and its readers' answers.
pub fn public_post(
    post: &Post,
    answers: &PostAnswers,
    frame: &PublicFrame,
) -> PublicAnswer<PublicPost> {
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
            polls: answers.polls.clone(),
            reactions: answers.reactions.clone(),
            featured: answers.featured.clone(),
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

/// One item of the latest page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct LatestItem {
    /// What it is.
    item: FeedItem,
    /// When it entered the Feed.
    feed_at: Timestamp,
}

/// The latest page: items newest first and the cursor for next time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct LatestPage {
    /// The items, newest first.
    items: Vec<LatestItem>,
    /// The cursor to send next time.
    cursor: String,
}

/// The latest page's public answer.
pub fn latest_page(page: &Page, frame: &PublicFrame) -> PublicAnswer<LatestPage> {
    PublicAnswer::new(
        LatestPage {
            items: page
                .entries
                .iter()
                .map(|e| LatestItem {
                    item: e.item.clone(),
                    feed_at: e.feed_time.to_timestamp(),
                })
                .collect(),
            cursor: page.cursor.clone(),
        },
        frame,
    )
}

/// Featured Responses, each labelled as a reader's words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FeaturedList {
    /// The featured Responses.
    featured: Vec<FeaturedResponse>,
}

/// The featured Responses' public answer.
pub fn featured(list: &[FeaturedResponse], frame: &PublicFrame) -> PublicAnswer<FeaturedList> {
    PublicAnswer::new(
        FeaturedList {
            featured: list.to_vec(),
        },
        frame,
    )
}

/// The acknowledgement a sender gets for any Response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Acknowledgement {
    /// The fixed wording.
    message: String,
}

/// The acknowledgement wording: the same whatever moderation made of the
/// Response.
pub const ACKNOWLEDGEMENT_MESSAGE: &str =
    "Thank you. Your Response was received; the Owner reads Responses before any is shown.";

/// The acknowledgement's public answer. It takes nothing but the frame, so a
/// Dropped, muted, flood-Held and Collected Response get the same answer.
pub fn acknowledgement(frame: &PublicFrame) -> PublicAnswer<Acknowledgement> {
    PublicAnswer::new(
        Acknowledgement {
            message: ACKNOWLEDGEMENT_MESSAGE.to_owned(),
        },
        frame,
    )
}
