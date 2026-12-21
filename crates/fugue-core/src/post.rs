//! Posts: the Owner's long-form writing, checked from the JSON document the
//! publish command writes (FUG-0004).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::{Block, Choice};
use crate::content::{TITLE_LEVEL, heading_outline, link_texts};
use crate::error::{FugueError, Problems, Rule, field, index};
use crate::fold::fold;
use crate::ids::{ChoiceId, CodeLanguage, PollId, PostSlug, PromptId, Revision, TagId, Timestamp};
use crate::json::{self, J, Obj};
use crate::limits::{
    MAX_BLOCKS, MAX_INTERACTIVE_BLOCKS, MAX_POLL_CHOICES, MAX_POST_BYTES, MAX_REVISION, MAX_TAGS,
    MIN_POLL_CHOICES,
};
use crate::markdown::{TextBlock, net_strings, parse_text};
use crate::text::{CodeText, PlainText, net};

/// A checked Post: slug, title, summary, Tags, dates, revision and Blocks.
/// Only [`check_post`] (or [`accept_post_version`](crate::accept_post_version))
/// makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Post {
    /// The slug.
    slug: PostSlug,
    /// The title.
    title: crate::text::Title,
    /// The summary.
    summary: crate::text::Summary,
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
}

impl Post {
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The title.
    pub fn title(&self) -> &crate::text::Title {
        &self.title
    }
    /// The summary.
    pub fn summary(&self) -> &crate::text::Summary {
        &self.summary
    }
    /// The Tags, in order.
    pub fn tags(&self) -> &[TagId] {
        &self.tags
    }
    /// When it was first published.
    pub fn published(&self) -> &Timestamp {
        &self.published
    }
    /// When it was last updated; never before `published`.
    pub fn updated(&self) -> &Timestamp {
        &self.updated
    }
    /// The revision.
    pub fn revision(&self) -> Revision {
        self.revision
    }
    /// The Blocks, in order.
    pub fn blocks(&self) -> &[Block] {
        &self.blocks
    }

    /// The same Post at `revision`, updated `updated` (FUG-0004's restore).
    pub(crate) fn restored(&self, revision: Revision, updated: Timestamp) -> Self {
        Self {
            revision,
            updated,
            ..self.clone()
        }
    }
}

/// A one-line plain text field.
pub(crate) fn plain<const MAX: usize>(
    p: &mut Problems,
    v: &J,
    path: &str,
) -> Option<PlainText<MAX>> {
    json::parsed(p, v, path, PlainText::<MAX>::check)
}

/// A Text field: parsed into its tree, then the email and phone net over the
/// source and over every string the tree shows.
pub(crate) fn text_block(p: &mut Problems, v: &J, path: &str) -> Option<TextBlock> {
    let s = json::string(p, v, path)?;
    let block = match parse_text(s) {
        Ok(block) => block,
        Err(e) => {
            p.push(FugueError {
                path: path.to_owned(),
                ..e
            });
            return None;
        }
    };
    let nets = std::iter::once(s.to_owned()).chain(net_strings(&block));
    for candidate in nets {
        if let Err(rule) = net(&candidate) {
            p.push(FugueError::with_sample(path, rule, &candidate));
            return None;
        }
    }
    Some(block)
}

/// An optional field; `null` is not absence, so it is a `wrong_type`.
fn opt<'a>(o: &Obj<'a>, name: &str) -> Option<&'a J> {
    o.get(name)
}

const KINDS: [&str; 5] = ["text", "code", "quote", "prompt", "poll"];

/// Reads one Block. Exposed to the Note check.
pub(crate) fn read_block(p: &mut Problems, v: &J, path: &str) -> Option<Block> {
    let J::Obj(pairs) = v else {
        p.push(json::wrong_type(v, path));
        return None;
    };
    let Some((_, kind)) = pairs.iter().find(|(k, _)| k == "kind") else {
        p.push(FugueError::new(field(path, "kind"), Rule::MissingField));
        return None;
    };
    let kind = json::word(p, kind, &field(path, "kind"), &KINDS)?;
    let f = |name: &str| field(path, name);
    match kind {
        "text" => {
            let o = json::object(p, v, path, &["kind", "text"], &[])?;
            let text = text_block(p, o.get("text")?, &f("text"))?;
            Some(Block::Text { text })
        }
        "code" => {
            let o = json::object(p, v, path, &["kind", "text"], &["language"])?;
            let language = match opt(&o, "language") {
                Some(l) => Some(json::parsed(p, l, &f("language"), |s| {
                    CodeLanguage::parse(s).ok_or(Rule::InvalidId)
                })?),
                None => None,
            };
            let text = json::parsed(p, o.get("text")?, &f("text"), CodeText::check)?;
            Some(Block::Code { language, text })
        }
        "quote" => {
            let o = json::object(p, v, path, &["kind", "text"], &["attribution"])?;
            let attribution = match opt(&o, "attribution") {
                Some(a) => Some(plain(p, a, &f("attribution"))?),
                None => None,
            };
            let text = text_block(p, o.get("text")?, &f("text"))?;
            Some(Block::Quote { text, attribution })
        }
        "prompt" => {
            let o = json::object(p, v, path, &["kind", "id", "question"], &[])?;
            let id = json::parsed(p, o.get("id")?, &f("id"), |s| {
                PromptId::parse(s).ok_or(Rule::InvalidId)
            });
            let question = plain(p, o.get("question")?, &f("question"));
            Some(Block::Prompt {
                id: id?,
                question: question?,
            })
        }
        _ => {
            let o = json::object(p, v, path, &["kind", "id", "question", "choices"], &[])?;
            let id = json::parsed(p, o.get("id")?, &f("id"), |s| {
                PollId::parse(s).ok_or(Rule::InvalidId)
            });
            let question = plain(p, o.get("question")?, &f("question"));
            let choices = poll_choices(p, o.get("choices")?, &f("choices"));
            Some(Block::Poll {
                id: id?,
                question: question?,
                choices: choices?,
            })
        }
    }
}

fn poll_choices(p: &mut Problems, v: &J, path: &str) -> Option<Vec<Choice>> {
    let items = json::array(p, v, path, MAX_POLL_CHOICES)?;
    if items.len() < MIN_POLL_CHOICES {
        p.push(FugueError::new(path, Rule::TooFew));
        return None;
    }
    let before = p.seen();
    let mut choices = Vec::with_capacity(items.len());
    let mut ids = BTreeSet::new();
    let mut labels = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index(path, i);
        let Some(o) = json::object(p, item, &at, &["id", "label"], &[]) else {
            continue;
        };
        let id = o.get("id").and_then(|v| {
            json::parsed(p, v, &field(&at, "id"), |s| {
                ChoiceId::parse(s).ok_or(Rule::InvalidId)
            })
        });
        let label = o
            .get("label")
            .and_then(|v| plain(p, v, &field(&at, "label")));
        if let Some(id) = &id
            && !ids.insert(id.clone())
        {
            p.push(FugueError::with_sample(
                field(&at, "id"),
                Rule::DuplicateId,
                id.as_str(),
            ));
        }
        if let Some(label) = &label
            && !labels.insert(fold(label.as_str()))
        {
            p.push(FugueError::with_sample(
                field(&at, "label"),
                Rule::DuplicateLabel,
                label.as_str(),
            ));
        }
        if let (Some(id), Some(label)) = (id, label) {
            choices.push(Choice { id, label });
        }
    }
    (p.seen() == before).then_some(choices)
}

/// Checks a Post document's JSON bytes: byte cap, UTF-8, depth, strict JSON
/// and refused characters first, then every field. Every problem comes back
/// with its path, up to [`MAX_PROBLEMS`](crate::limits::MAX_PROBLEMS).
pub fn check_post(bytes: &[u8]) -> Result<Post, Vec<FugueError>> {
    let root = json::read(bytes, MAX_POST_BYTES)?;
    let mut p = Problems::new();
    let post = post_fields(&mut p, &root);
    match post {
        Some(post) if p.is_empty() => Ok(post),
        _ => Err(p.into_vec()),
    }
}

fn post_fields(p: &mut Problems, root: &J) -> Option<Post> {
    let o = json::object(
        p,
        root,
        "$",
        &[
            "slug",
            "title",
            "summary",
            "tags",
            "published",
            "updated",
            "revision",
            "blocks",
        ],
        &[],
    )?;
    let slug = o.get("slug").and_then(|v| {
        json::parsed(p, v, "$.slug", |s| {
            PostSlug::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let title = o.get("title").and_then(|v| plain(p, v, "$.title"));
    let summary = o.get("summary").and_then(|v| plain(p, v, "$.summary"));
    let tags = o.get("tags").and_then(|v| tags(p, v));
    let published = o
        .get("published")
        .and_then(|v| timestamp(p, v, "$.published"));
    let updated = o.get("updated").and_then(|v| timestamp(p, v, "$.updated"));
    if let (Some(published), Some(updated)) = (&published, &updated)
        && updated < published
    {
        p.push(FugueError::with_sample(
            "$.updated",
            Rule::UpdatedBeforePublished,
            updated.as_str(),
        ));
    }
    let revision = o
        .get("revision")
        .and_then(|v| json::int(p, v, "$.revision", 1, MAX_REVISION))
        .and_then(|n| u64::try_from(n).ok())
        .map(Revision::new);
    let blocks = o.get("blocks").and_then(|v| blocks(p, v));
    Some(Post {
        slug: slug?,
        title: title?,
        summary: summary?,
        tags: tags?,
        published: published?,
        updated: updated?,
        revision: revision?,
        blocks: blocks?,
    })
}

pub(crate) fn timestamp(p: &mut Problems, v: &J, path: &str) -> Option<Timestamp> {
    json::parsed(p, v, path, |s| {
        Timestamp::parse(s).ok_or(Rule::InvalidTimestamp)
    })
}

fn tags(p: &mut Problems, v: &J) -> Option<Vec<TagId>> {
    let items = json::array(p, v, "$.tags", MAX_TAGS)?;
    let before = p.seen();
    let mut tags = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index("$.tags", i);
        if let Some(tag) = json::parsed(p, item, &at, |s| TagId::parse(s).ok_or(Rule::InvalidId)) {
            if seen.insert(tag.clone()) {
                tags.push(tag);
            } else {
                p.push(FugueError::with_sample(at, Rule::DuplicateId, tag.as_str()));
            }
        }
    }
    (p.seen() == before).then_some(tags)
}

fn blocks(p: &mut Problems, v: &J) -> Option<Vec<Block>> {
    let items = json::array(p, v, "$.blocks", MAX_BLOCKS)?;
    if items.is_empty() {
        p.push(FugueError::new("$.blocks", Rule::TooFew));
        return None;
    }
    let before = p.seen();
    let mut blocks = Vec::with_capacity(items.len());
    let mut ids: BTreeSet<String> = BTreeSet::new();
    let mut interactive = 0usize;
    let mut level = TITLE_LEVEL;
    for (i, item) in items.iter().enumerate() {
        let at = index("$.blocks", i);
        let Some(block) = read_block(p, item, &at) else {
            continue;
        };
        if let Err((rule, sample)) = content_rules(&block, &mut level) {
            p.push(FugueError::with_sample(field(&at, "text"), rule, &sample));
        }
        let id = match &block {
            Block::Prompt { id, .. } => Some(id.as_str()),
            Block::Poll { id, .. } => Some(id.as_str()),
            _ => None,
        };
        if let Some(id) = id {
            interactive += 1;
            if !ids.insert(id.to_owned()) {
                p.push(FugueError::with_sample(
                    field(&at, "id"),
                    Rule::DuplicateId,
                    id,
                ));
            }
        }
        blocks.push(block);
    }
    if interactive > MAX_INTERACTIVE_BLOCKS {
        p.push(FugueError::new("$.blocks", Rule::TooMany));
    }
    (p.seen() == before).then_some(blocks)
}

/// D-121's content rules for one Block: the heading outline runs across the
/// Post's Text and Quote Blocks, and each has its link texts checked.
pub(crate) fn content_rules(block: &Block, level: &mut u8) -> Result<(), (Rule, String)> {
    match block {
        Block::Text { text } | Block::Quote { text, .. } => {
            heading_outline(text, level)?;
            link_texts(text)
        }
        Block::Code { .. } | Block::Prompt { .. } | Block::Poll { .. } => Ok(()),
    }
}
