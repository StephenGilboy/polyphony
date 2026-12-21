//! Public answers: what a reader's agent, a page or a feed gets. Each one
//! carries the public frame by its type, so no builder can leave it out.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::Block;
use crate::config::{FugueConfig, Licence, PublicFrame};
use crate::error::{FugueError, Rule};
use crate::featured::FeaturedResponse;
use crate::feed::{FeedItem, ItemId, Page};
use crate::ids::{ChoiceId, PollId};
use crate::ids::{PostSlug, Revision, TagId, Timestamp};
use crate::markdown::TextBlock;
use crate::note::Note;
use crate::post::Post;
use crate::search::{NoteRow, shown_note};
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
    /// How a person answers this Post: always [`HOW_TO_ANSWER`].
    how_to_answer: String,
}

/// The fixed sentence on every public Post saying how a person answers it.
/// It is addressed to the person reading, names no one, and tells no model
/// to do anything (D-104, D-116, B6).
pub const HOW_TO_ANSWER: &str = "To answer a Prompt in this Post, tell your agent what you would like to send; you can also react to the Post or vote in its Poll. Written answers are read before any of them is shown.";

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
            how_to_answer: HOW_TO_ANSWER.to_owned(),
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

/// One item of the latest page: what a reader needs to tell items apart,
/// never the Post index generation or the feed revision (FU-225).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LatestItem {
    /// A Post that entered the Feed.
    Post {
        /// The slug.
        slug: PostSlug,
        /// Its current title.
        title: Title,
        /// Its current summary.
        summary: Summary,
        /// When it entered the Feed.
        feed_at: Timestamp,
    },
    /// A Note.
    Note {
        /// Its id.
        id: ItemId,
        /// When it was published.
        published: Timestamp,
        /// Its one Text Block.
        text: TextBlock,
        /// When it entered the Feed.
        feed_at: Timestamp,
    },
    /// A newly featured Response.
    Featured {
        /// Its id.
        id: ItemId,
        /// When it entered the Feed.
        feed_at: Timestamp,
    },
}

/// The latest page: items newest first and the cursor for next time. No
/// cursor only before anything was ever published (FUG-0011), when there is
/// nothing a cursor could stand after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct LatestPage {
    /// The items, newest first.
    items: Vec<LatestItem>,
    /// The cursor to send next time; absent before anything was published.
    #[serde(skip_serializing_if = "Option::is_none")]
    cursor: Option<String>,
}

impl LatestPage {
    /// The items, newest first.
    pub fn items(&self) -> &[LatestItem] {
        &self.items
    }
    /// The cursor to send next time, if there is one.
    pub fn cursor(&self) -> Option<&str> {
        self.cursor.as_deref()
    }
}

/// The latest page before anything was ever published (no Post index yet,
/// floor 0): no items and no cursor, in the frame (FUG-0011). A missing
/// index above floor 0 is not this: it was lost, and the shell answers
/// unavailable.
pub fn latest_empty(frame: &PublicFrame) -> PublicAnswer<LatestPage> {
    PublicAnswer::new(
        LatestPage {
            items: Vec::new(),
            cursor: None,
        },
        frame,
    )
}

/// The latest page's public answer. Every Post entry needs its Post in
/// `posts`, accepted from the served index (a missing one is
/// `missing_version`: no page and no cursor, never a partial page). A Note
/// entry whose row is missing, unpublished, not hashing to its stored
/// SHA-256 or refused by [`check_note`](crate::check_note) is passed over,
/// as an unpublished Post's entry is.
pub fn latest_page(
    page: &Page,
    posts: &[Post],
    notes: &[NoteRow],
    config: &FugueConfig,
) -> Result<PublicAnswer<LatestPage>, FugueError> {
    let mut items = Vec::with_capacity(page.entries.len());
    for e in &page.entries {
        let feed_at = e.feed_time.to_timestamp();
        match &e.item {
            FeedItem::Post { slug, .. } => {
                let Some(post) = posts.iter().find(|p| p.slug() == slug) else {
                    return Err(FugueError::with_sample(
                        "$",
                        Rule::MissingVersion,
                        slug.as_str(),
                    ));
                };
                items.push(LatestItem::Post {
                    slug: slug.clone(),
                    title: post.title().clone(),
                    summary: post.summary().clone(),
                    feed_at,
                });
            }
            FeedItem::Note { id } => {
                let note = notes
                    .iter()
                    .find(|r| &r.id == id)
                    .and_then(|r| shown_note(r, config));
                if let Some(note) = note {
                    items.push(LatestItem::Note {
                        id: id.clone(),
                        published: note.published().clone(),
                        text: note.text().clone(),
                        feed_at,
                    });
                }
            }
            FeedItem::Featured { id } => items.push(LatestItem::Featured {
                id: id.clone(),
                feed_at,
            }),
        }
    }
    Ok(PublicAnswer::new(
        LatestPage {
            items,
            cursor: Some(page.cursor.clone()),
        },
        config.frame(),
    ))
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

/// A Post's Reaction counts, as `fugue.react` answers them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ReactionCounts {
    /// The Post.
    post: PostSlug,
    /// Its Reaction tallies, verified and web apart.
    reactions: Tallies<Reaction>,
}

/// A Poll's counts, as `fugue.vote` answers them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PollCounts {
    /// The Post.
    post: PostSlug,
    /// The Poll.
    poll: PollId,
    /// Its tallies, verified and web apart.
    tallies: Tallies<ChoiceId>,
}

/// The public answer for a Post's Reaction counts, in the frame (D-119).
pub fn reaction_counts(
    post: PostSlug,
    reactions: Tallies<Reaction>,
    frame: &PublicFrame,
) -> PublicAnswer<ReactionCounts> {
    PublicAnswer::new(ReactionCounts { post, reactions }, frame)
}

/// The public answer for a Poll's counts, in the frame (D-119).
pub fn poll_counts(
    post: PostSlug,
    poll: PollId,
    tallies: Tallies<ChoiceId>,
    frame: &PublicFrame,
) -> PublicAnswer<PollCounts> {
    PublicAnswer::new(
        PollCounts {
            post,
            poll,
            tallies,
        },
        frame,
    )
}
