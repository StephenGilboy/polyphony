//! Pages (FUG-0014, D-383, D-393): the Owner's own pages beside Posts. A
//! Page is a slug, a title, dates, a revision and Blocks: the Post's
//! non-interactive Blocks and Panel Blocks, each a kind from Counterpoint's
//! closed list with its arguments (D-382). Which Page holds a Slot is the
//! signed Page index's business, not the Page's.
//!
//! Checked from the JSON document the Owner's agent writes, with the Post's
//! own Block rules, then made canonical as a Post draft is. Refusals carry a
//! path and a rule; a Panel Block's refusal never echoes what it wrote.

use counterpoint::{
    CounterpointError, PageBlock, PageBlocks, PagePlace, PanelArgs, PanelBlockRefusal,
    PanelVocabulary, check_page_blocks,
};
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::{Map, Number, Value, json};

use crate::block::Block;
use crate::content::TITLE_LEVEL;
use crate::diff::{BlockChange, DraftStatus, FieldChange, block_changes, block_markdown};
use crate::document::block_value;
use crate::error::{FugueError, Problems, Rule, field, index};
use crate::ids::{ContentHash, PostSlug, Revision, Timestamp};
use crate::json::{self, J};
use crate::limits::{MAX_BLOCKS, MAX_PAGE_BYTES, MAX_REVISION};
use crate::owner::{
    OwnerRules, block_strings, dates_findings, net_findings, no_sample, slug_findings,
};
use crate::post::{content_rules, plain, read_block, timestamp};

/// One part of a Page, in order: one of the Post's Blocks, or a Panel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PageItem {
    /// One of the Post's non-interactive Blocks.
    Block {
        /// The Block.
        block: Block,
    },
    /// A Panel: a listed kind and its checked arguments.
    Panel {
        /// The Panel kind's name, exactly as listed.
        kind: String,
        /// Its arguments, checked against the kind's bounds.
        args: PanelArgs,
    },
}

/// A checked Page. Only [`check_page`] (or [`check_page_draft`]) makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SitePage {
    /// The slug: lower-case letters, digits and single hyphens.
    slug: PostSlug,
    /// The title.
    title: crate::text::Title,
    /// When it was first published.
    published: Timestamp,
    /// When it was last updated; never before `published`.
    updated: Timestamp,
    /// The revision.
    revision: Revision,
    /// Its Blocks and Panels, in order.
    blocks: Vec<PageItem>,
}

impl SitePage {
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The title.
    pub fn title(&self) -> &crate::text::Title {
        &self.title
    }
    /// When it was first published.
    pub fn published(&self) -> &Timestamp {
        &self.published
    }
    /// When it was last updated.
    pub fn updated(&self) -> &Timestamp {
        &self.updated
    }
    /// The revision.
    pub fn revision(&self) -> Revision {
        self.revision
    }
    /// Its Blocks and Panels, in order.
    pub fn blocks(&self) -> &[PageItem] {
        &self.blocks
    }

    /// The Page's Blocks as Counterpoint plans them, at `place`: one `own`
    /// per Block, each Panel's kind and checked arguments, in order.
    pub fn page_blocks(&self, place: PagePlace) -> PageBlocks {
        PageBlocks {
            place,
            blocks: self
                .blocks
                .iter()
                .map(|item| match item {
                    PageItem::Block { .. } => PageBlock::Own,
                    PageItem::Panel { kind, args } => PageBlock::Panel {
                        kind: kind.clone(),
                        args: args_value(args),
                    },
                })
                .collect(),
        }
    }
}

fn args_value(args: &PanelArgs) -> Value {
    serde_json::from_str(&args.canonical_json()).unwrap_or_else(|_| json!({}))
}

/// A JSON value as `serde_json` holds it, for Counterpoint's checks. Keys
/// were already read once each (`json::read` refuses repeats).
fn to_value(v: &J) -> Value {
    match v {
        J::Null => Value::Null,
        J::Bool(b) => Value::Bool(*b),
        J::Int(i) => i64::try_from(*i)
            .map(Number::from)
            .or_else(|_| u64::try_from(*i).map(Number::from))
            .map_or(Value::Null, Value::Number),
        J::Float(f) => Number::from_f64(*f).map_or(Value::Null, Value::Number),
        J::Str(s) => Value::String(s.clone()),
        J::Arr(items) => Value::Array(items.iter().map(to_value).collect()),
        J::Obj(pairs) => Value::Object(
            pairs
                .iter()
                .map(|(k, v)| (k.clone(), to_value(v)))
                .collect::<Map<_, _>>(),
        ),
    }
}

/// Counterpoint's refusal of a Panel Block as Fugue's rule: a reason,
/// never a value.
fn panel_rule(why: PanelBlockRefusal) -> Rule {
    match why {
        PanelBlockRefusal::UnknownKind => Rule::UnknownPanelKind,
        PanelBlockRefusal::SourceKind => Rule::PanelSource,
        PanelBlockRefusal::ArgsNotObject | PanelBlockRefusal::WrongArgType => Rule::WrongType,
        PanelBlockRefusal::UnknownArg => Rule::UnknownField,
        PanelBlockRefusal::MissingArg => Rule::MissingField,
        PanelBlockRefusal::ArgTooLong => Rule::TooLong,
        PanelBlockRefusal::ArgOutsideCharset => Rule::InvalidId,
        PanelBlockRefusal::ArgOutOfRange => Rule::OutOfRange,
    }
}

/// What a Panel Block of a kind this list doesn't have does to its Page.
#[derive(Clone, Copy, PartialEq, Eq)]
enum UnknownKinds {
    /// The Page is refused: drafts, publishing and the Owner Tools.
    Refused,
    /// The Panel is left out and the rest is read: a Page already
    /// published, whose kind a rollback took from the list (D-402).
    LeftOut,
}

/// A Panel Block `{"kind": "panel", "panel": <kind>, "args": {...}}`,
/// checked against the shipped vocabulary; none if it is refused, or left
/// out.
fn read_panel(p: &mut Problems, v: &J, path: &str, unknown: UnknownKinds) -> Option<PageItem> {
    let o = json::object(p, v, path, &["kind", "panel", "args"], &[])?;
    let kind = json::string(p, o.get("panel")?, &field(path, "panel"))?;
    let args = to_value(o.get("args")?);
    let refuse = |p: &mut Problems, rule| {
        p.push(FugueError::new(path, rule));
        None
    };
    let Ok(vocabulary) = PanelVocabulary::shipped() else {
        return refuse(p, Rule::UnknownPanelKind);
    };
    let Some(k) = vocabulary.kind(kind) else {
        return match unknown {
            UnknownKinds::Refused => refuse(p, Rule::UnknownPanelKind),
            UnknownKinds::LeftOut => None,
        };
    };
    if k.is_page_source() {
        return refuse(p, Rule::PanelSource);
    }
    match k.check_args(&args) {
        Ok(args) => Some(PageItem::Panel {
            kind: k.name().to_owned(),
            args,
        }),
        Err(why) => refuse(p, panel_rule(why)),
    }
}

/// The kind word of a Block, if it has one that is a string.
fn kind_of(v: &J) -> Option<&str> {
    let J::Obj(pairs) = v else { return None };
    pairs.iter().find_map(|(k, v)| match (k.as_str(), v) {
        ("kind", J::Str(s)) => Some(s.as_str()),
        _ => None,
    })
}

/// A Page as read, and whether a Panel was left out of it
/// ([`UnknownKinds::LeftOut`] only).
pub(crate) struct ReadPage {
    pub(crate) page: SitePage,
    pub(crate) panel_left_out: bool,
}

/// The Page's items in order, and whether a Panel was left out.
fn page_items(p: &mut Problems, v: &J, unknown: UnknownKinds) -> Option<(Vec<PageItem>, bool)> {
    let items = json::array(p, v, "$.blocks", MAX_BLOCKS)?;
    if items.is_empty() {
        p.push(FugueError::new("$.blocks", Rule::TooFew));
        return None;
    }
    let before = p.seen();
    let mut out = Vec::with_capacity(items.len());
    let mut level = TITLE_LEVEL;
    for (i, item) in items.iter().enumerate() {
        let at = index("$.blocks", i);
        match kind_of(item) {
            Some("panel") => {
                if let Some(panel) = read_panel(p, item, &at, unknown) {
                    out.push(panel);
                }
            }
            Some("poll" | "prompt") => {
                p.push(FugueError::new(&at, Rule::InteractiveOnPage));
            }
            _ => {
                let Some(block) = read_block(p, item, &at) else {
                    continue;
                };
                if let Err((rule, sample)) = content_rules(&block, &mut level) {
                    p.push(FugueError::with_sample(field(&at, "text"), rule, &sample));
                }
                out.push(PageItem::Block { block });
            }
        }
    }
    // With no problem found, only a Panel left out makes the Page shorter.
    let left_out = out.len() < items.len();
    (p.seen() == before).then_some((out, left_out))
}

/// Checks a Page document: its fields, each Block by the Post's rules (no
/// Poll or Prompt), and each Panel Block against Counterpoint's closed list.
pub fn check_page(bytes: &[u8]) -> Result<SitePage, Vec<FugueError>> {
    read_page(bytes, UnknownKinds::Refused).map(|read| read.page)
}

fn read_page(bytes: &[u8], unknown: UnknownKinds) -> Result<ReadPage, Vec<FugueError>> {
    let root = json::read(bytes, MAX_PAGE_BYTES)?;
    let mut p = Problems::new();
    let read = page_fields(&mut p, &root, unknown);
    match read {
        Some(read) if p.is_empty() => {
            // Counterpoint's own check over the Page Blocks as planned, so a
            // rule added there alone still reaches a draft and a publish.
            check_page_blocks(&read.page.page_blocks(PagePlace::Path))
                .map_err(|e| vec![counterpoint_refusal(&e)])?;
            Ok(read)
        }
        _ => Err(p.into_vec()),
    }
}

/// Counterpoint's refusal of a Page's Blocks as Fugue's finding: the Block's
/// path and a fixed rule, never a value.
fn counterpoint_refusal(e: &CounterpointError) -> FugueError {
    match e {
        CounterpointError::InvalidPanelBlock { at, why } => FugueError::new(
            index("$.blocks", usize::try_from(*at).unwrap_or(usize::MAX)),
            panel_rule(*why),
        ),
        CounterpointError::TooManyPageBlocks { .. } => FugueError::new("$.blocks", Rule::TooMany),
        _ => FugueError::new("$.blocks", Rule::UnknownPanelKind),
    }
}

fn page_fields(p: &mut Problems, root: &J, unknown: UnknownKinds) -> Option<ReadPage> {
    let o = json::object(
        p,
        root,
        "$",
        &[
            "slug",
            "title",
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
    let blocks = o.get("blocks").and_then(|v| page_items(p, v, unknown));
    let (blocks, panel_left_out) = blocks?;
    Some(ReadPage {
        page: SitePage {
            slug: slug?,
            title: title?,
            published: published?,
            updated: updated?,
            revision: revision?,
            blocks,
        },
        panel_left_out,
    })
}

/// A Page's canonical document bytes: keys sorted, no white space, Blocks
/// as the Post printer writes them, Panels with their canonical arguments.
/// For every checked `p`, `check_page(&page_document(&p)) == Ok(p)`.
pub fn page_document(page: &SitePage) -> Vec<u8> {
    let blocks: Vec<Value> = page
        .blocks
        .iter()
        .map(|item| match item {
            PageItem::Block { block } => block_value(block),
            PageItem::Panel { kind, args } => {
                json!({"kind": "panel", "panel": kind, "args": args_value(args)})
            }
        })
        .collect();
    let doc = json!({
        "slug": page.slug.as_str(),
        "title": page.title.as_str(),
        "published": page.published.as_str(),
        "updated": page.updated.as_str(),
        "revision": page.revision.get(),
        "blocks": blocks,
    });
    // A `Value` always serializes; the fallback is never reached.
    serde_json::to_vec(&doc).unwrap_or_default()
}

/// A checked Page draft: the Page, its canonical bytes and their SHA-256.
/// Only [`check_page_draft`] makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageDraft {
    page: SitePage,
    bytes: Vec<u8>,
    version: ContentHash,
}

impl PageDraft {
    /// The Page.
    pub fn page(&self) -> &SitePage {
        &self.page
    }
    /// The canonical document bytes: what is stored and hashed.
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
    /// The version: the SHA-256 of [`PageDraft::bytes`].
    pub fn version(&self) -> &ContentHash {
        &self.version
    }
}

/// Every string a Page shows, with its path and whether it is a link URL.
/// A Panel shows nothing of its own: its arguments are bounded slugs.
pub(crate) fn page_strings(page: &SitePage) -> Vec<(String, String, bool)> {
    let mut out = vec![("$.title".to_owned(), page.title.as_str().to_owned(), false)];
    for (i, item) in page.blocks.iter().enumerate() {
        if let PageItem::Block { block } = item {
            block_strings(&index("$.blocks", i), block, &mut out);
        }
    }
    out
}

/// Checks a Page document as a draft and makes it canonical: [`check_page`],
/// then the credential net, the date rule and, in production, the
/// `synthetic-` slug rule, exactly as a Post draft. Every finding comes back
/// with its path and rule and no sample.
pub fn check_page_draft(
    bytes: &[u8],
    rules: &OwnerRules<'_>,
) -> Result<PageDraft, Vec<FugueError>> {
    let strip = |v: Vec<FugueError>| v.into_iter().map(no_sample).collect::<Vec<_>>();
    let page = check_page(bytes).map_err(strip)?;
    let mut findings = net_findings(page_strings(&page), rules.own_credentials);
    findings.extend(dates_findings(
        &page.published,
        &page.updated,
        rules.now,
        rules.date_skew_secs,
    ));
    findings.extend(slug_findings(&page.slug, rules.environment));
    if !findings.is_empty() {
        return Err(findings);
    }
    let canonical = page_document(&page);
    match check_page(&canonical) {
        Ok(again) if again == page => Ok(PageDraft {
            version: ContentHash::of(&canonical),
            bytes: canonical,
            page,
        }),
        Ok(_) => Err(vec![FugueError::new("$", Rule::NotCanonical)]),
        Err(e) => Err(strip(e)),
    }
}

/// A stored Page version read back: its bytes must hash to `version`
/// (`hash_mismatch`) and hold a Page under `slug` (`slug_mismatch`), checked
/// by [`check_page`]. Findings carry no sample.
pub fn stored_page_version(
    slug: &PostSlug,
    version: &ContentHash,
    bytes: &[u8],
) -> Result<SitePage, Vec<FugueError>> {
    stored_version(slug, version, bytes, UnknownKinds::Refused).map(|read| read.page)
}

/// As [`stored_page_version`], for readers: a Panel of a kind this list
/// doesn't have is left out, as D-382 says for unknown kinds, and the rest
/// is served. Every other rule holds. Without this a rollback that takes a
/// kind from the list would make a published Page not found. Whether one
/// was left out is told beside the Page (FU-877).
pub(crate) fn served_page_version(
    slug: &PostSlug,
    version: &ContentHash,
    bytes: &[u8],
) -> Result<ReadPage, Vec<FugueError>> {
    stored_version(slug, version, bytes, UnknownKinds::LeftOut)
}

fn stored_version(
    slug: &PostSlug,
    version: &ContentHash,
    bytes: &[u8],
    unknown: UnknownKinds,
) -> Result<ReadPage, Vec<FugueError>> {
    let one = |e: FugueError| vec![no_sample(e)];
    if &ContentHash::of(bytes) != version {
        return Err(one(FugueError::new("$", Rule::HashMismatch)));
    }
    let read =
        read_page(bytes, unknown).map_err(|v| v.into_iter().map(no_sample).collect::<Vec<_>>())?;
    if read.page.slug() != slug {
        return Err(one(FugueError::new("$.slug", Rule::SlugMismatch)));
    }
    Ok(read)
}

/// One Page item printed for a person to read: a Block as the Post diff
/// prints it, a Panel as `Panel <kind>` and its canonical arguments, if any.
pub fn page_item_markdown(item: &PageItem) -> String {
    match item {
        PageItem::Block { block } => block_markdown(block),
        PageItem::Panel { kind, args } if args.is_empty() => format!("Panel {kind}"),
        PageItem::Panel { kind, args } => format!("Panel {kind} {}", args.canonical_json()),
    }
}

/// A Page draft against the served Page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PageDiff {
    /// New, a revision, or the same.
    pub status: DraftStatus,
    /// The fields that differ (`title`, `published`, `updated`,
    /// `revision`), in document order.
    pub fields: Vec<FieldChange>,
    /// The Blocks and Panels added, removed or changed, each printed.
    pub blocks: Vec<BlockChange>,
    /// The Slots publishing it would move (FUG-0014 PR 2a): empty from
    /// [`page_diff`], filled by
    /// [`page_publish_diff`](crate::page_publish_diff).
    pub slots: Vec<crate::page_index::SlotChange>,
}

fn page_fields_changed(served: Option<&SitePage>, draft: &SitePage) -> Vec<FieldChange> {
    let values = |p: &SitePage| {
        [
            ("title", p.title.as_str().to_owned()),
            ("published", p.published.as_str().to_owned()),
            ("updated", p.updated.as_str().to_owned()),
            ("revision", p.revision.get().to_string()),
        ]
    };
    let before = served.map(values);
    values(draft)
        .into_iter()
        .enumerate()
        .filter_map(|(i, (field, after))| {
            let was = before
                .as_ref()
                .and_then(|b| b.get(i))
                .map(|(_, v)| v.clone());
            (was.as_ref() != Some(&after)).then(|| FieldChange {
                field: field.to_owned(),
                before: was,
                after,
            })
        })
        .collect()
}

/// `draft` against `served` (none for a Page not served): its fields, and
/// every Block and Panel added, removed or changed.
pub fn page_diff(served: Option<&SitePage>, draft: &SitePage) -> PageDiff {
    let status = match served {
        None => DraftStatus::New,
        Some(s) if s == draft => DraftStatus::Same,
        Some(_) => DraftStatus::Revision,
    };
    let empty: &[PageItem] = &[];
    let a = served.map_or(empty, SitePage::blocks);
    PageDiff {
        status,
        fields: page_fields_changed(served, draft),
        blocks: block_changes(a, draft.blocks(), &page_item_markdown),
        slots: Vec::new(),
    }
}
