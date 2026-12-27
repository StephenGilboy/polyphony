//! The Page index (FUG-0014, D-383, D-393): which Pages are published, at
//! which version and revision, and which Page holds each Slot. Signed like
//! the Post index under its own envelope tag ([`crate::signed`]), and the
//! only place a Slot is written down: moving a Slot never touches a Page's
//! text.
//!
//! Slot rules, all here and nowhere else:
//! - publishing with `slot: "home"` takes the Slot; the Page that held it
//!   loses it and stays published under its slug;
//! - `slot: "none"` gives up whatever Slot the Page held, without
//!   unpublishing it;
//! - no `slot` keeps whatever Slot the Page holds now (none for a Page not
//!   listed);
//! - publishing the version the index already lists with a Slot choice that
//!   changes something signs a new generation whose only change is the
//!   Slot, with no new revision; one that changes nothing writes nothing;
//! - unpublishing a Page frees its Slot.
//!
//! [`accept_page_index`] refuses any index in which two Pages hold one Slot,
//! so at most one published Page holds each Slot in anything signed.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{FugueError, Problems, Rule, field, index};
use crate::ids::{ContentHash, Environment, Generation, PostSlug, Revision};
use crate::json::{self, J, Obj};
use crate::limits::{
    MAX_GENERATION, MAX_INDEX_PAGES, MAX_INDEX_PAGES_UNPUBLISHED, MAX_PAGE_INDEX_BYTES,
    MAX_REVISION,
};
use crate::owner::{OwnerRules, no_sample};
use crate::page::{PageDiff, SitePage, check_page_draft, page_diff};
use crate::question::{PublishQuestion, publish_page_question};

/// A named place on the site that one published Page fills. The list is
/// closed: `home` only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Slot {
    /// The site's home page, `/`.
    Home,
}

impl Slot {
    /// Every Slot, in order.
    pub const ALL: [Self; 1] = [Self::Home];
    /// Every Slot's name, in order.
    pub const WORDS: [&'static str; 1] = ["home"];

    /// The Slot's name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Home => "home",
        }
    }

    /// The Slot with this exact name, if any.
    pub fn parse(word: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == word)
    }
}

/// What a publish does with the Page's Slot: the `slot` argument of
/// `fugue.publish_page` and `fugue.show_page_draft`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotChoice {
    /// Take this Slot (`"home"`), from whichever Page holds it.
    Take(Slot),
    /// Hold no Slot (`"none"`).
    Clear,
    /// Keep whatever Slot the Page holds now (no `slot` argument).
    Keep,
}

impl SlotChoice {
    /// The word that clears a Page's Slot.
    pub const NONE: &'static str = "none";

    /// The choice an optional `slot` argument names: none is [`Keep`],
    /// `"none"` is [`Clear`], a Slot's name is [`Take`]. Anything else is
    /// no choice at all; the Tool answers `invalid_arguments`.
    ///
    /// [`Keep`]: SlotChoice::Keep
    /// [`Clear`]: SlotChoice::Clear
    /// [`Take`]: SlotChoice::Take
    pub fn parse(argument: Option<&str>) -> Option<Self> {
        match argument {
            None => Some(Self::Keep),
            Some(Self::NONE) => Some(Self::Clear),
            Some(word) => Slot::parse(word).map(Self::Take),
        }
    }
}

/// The signed list of published Pages for one environment. Only
/// [`accept_page_index`] makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PageIndex {
    /// The environment it was signed for.
    environment: Environment,
    /// One more than the last signed Page index's.
    generation: Generation,
    /// The published Pages.
    pages: Vec<PageIndexEntry>,
    /// What is kept of every Page listed once and then unpublished; never
    /// dropped, so a republished Page can't go back a revision.
    unpublished: Vec<PageUnpublishedEntry>,
}

/// One published Page: its slug, the hash of its current version's bytes,
/// that version's revision, and the Slot it holds, if any.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PageIndexEntry {
    /// The slug.
    slug: PostSlug,
    /// The SHA-256 of the current version's bytes.
    version: ContentHash,
    /// The revision.
    revision: Revision,
    /// The Slot it holds; absent for none.
    #[serde(skip_serializing_if = "Option::is_none")]
    slot: Option<Slot>,
}

impl PageIndexEntry {
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The SHA-256 of the current version's bytes.
    pub fn version(&self) -> &ContentHash {
        &self.version
    }
    /// The current version's revision.
    pub fn revision(&self) -> Revision {
        self.revision
    }
    /// The Slot it holds, if any.
    pub fn slot(&self) -> Option<Slot> {
        self.slot
    }
}

/// What the Page index keeps of an unpublished Page: its last revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PageUnpublishedEntry {
    /// The slug.
    slug: PostSlug,
    /// The last revision it was listed at.
    revision: Revision,
}

impl PageUnpublishedEntry {
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The last revision it was listed at.
    pub fn revision(&self) -> Revision {
        self.revision
    }
}

impl PageIndex {
    /// The environment it was signed for.
    pub fn environment(&self) -> Environment {
        self.environment
    }
    /// The generation.
    pub fn generation(&self) -> Generation {
        self.generation
    }
    /// The published Pages, in the index's order.
    pub fn pages(&self) -> &[PageIndexEntry] {
        &self.pages
    }
    /// The unpublished records.
    pub fn unpublished(&self) -> &[PageUnpublishedEntry] {
        &self.unpublished
    }
    /// The entry for `slug`, if published.
    pub fn entry(&self, slug: &PostSlug) -> Option<&PageIndexEntry> {
        self.pages.iter().find(|e| &e.slug == slug)
    }
    /// The unpublished record for `slug`, if any.
    pub fn unpublished_entry(&self, slug: &PostSlug) -> Option<&PageUnpublishedEntry> {
        self.unpublished.iter().find(|e| &e.slug == slug)
    }
    /// The published Page holding `slot`, if any.
    pub fn holder(&self, slot: Slot) -> Option<&PageIndexEntry> {
        self.pages.iter().find(|e| e.slot == Some(slot))
    }
    /// The last revision listed for `slug`, published or unpublished.
    pub fn last_revision(&self, slug: &PostSlug) -> Option<Revision> {
        self.entry(slug)
            .map(PageIndexEntry::revision)
            .or_else(|| self.unpublished_entry(slug).map(|u| u.revision))
    }
}

/// One Slot changing hands: which Page held it before and which holds it
/// after (none for no Page).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SlotChange {
    /// The Slot.
    pub slot: Slot,
    /// The Page that held it, if any.
    pub from: Option<PostSlug>,
    /// The Page that holds it now, if any.
    pub to: Option<PostSlug>,
}

impl SlotChange {
    /// The change for a person to read: `Slot home: from about to welcome`,
    /// `Slot home: taken by welcome` or `Slot home: given up by about`.
    pub fn markdown(&self) -> String {
        let slot = self.slot.as_str();
        match (&self.from, &self.to) {
            (Some(a), Some(b)) => format!("Slot {slot}: from {} to {}", a.as_str(), b.as_str()),
            (None, Some(b)) => format!("Slot {slot}: taken by {}", b.as_str()),
            (Some(a), None) => format!("Slot {slot}: given up by {}", a.as_str()),
            (None, None) => format!("Slot {slot}: unchanged"),
        }
    }
}

/// Who holds `slot` after `slug` is published with `choice` over `index`.
fn holder_after(
    index: Option<&PageIndex>,
    slug: &PostSlug,
    choice: SlotChoice,
    slot: Slot,
) -> Option<PostSlug> {
    let before = index.and_then(|i| i.holder(slot)).map(|e| e.slug.clone());
    match choice {
        SlotChoice::Take(taken) if taken == slot => Some(slug.clone()),
        SlotChoice::Keep => before,
        SlotChoice::Take(_) | SlotChoice::Clear => before.filter(|b| b != slug),
    }
}

/// The Slot changes publishing `slug` with `choice` over `index` would
/// make, before anything is signed: what `fugue.show_page_draft` shows.
pub fn planned_slot_changes(
    index: Option<&PageIndex>,
    slug: &PostSlug,
    choice: SlotChoice,
) -> Vec<SlotChange> {
    Slot::ALL
        .into_iter()
        .filter_map(|slot| {
            let from = index.and_then(|i| i.holder(slot)).map(|e| e.slug.clone());
            let to = holder_after(index, slug, choice, slot);
            (from != to).then_some(SlotChange { slot, from, to })
        })
        .collect()
}

/// The Slot changes between two Page indexes (none before the first).
pub fn slot_changes(before: Option<&PageIndex>, after: &PageIndex) -> Vec<SlotChange> {
    Slot::ALL
        .into_iter()
        .filter_map(|slot| {
            let from = before.and_then(|i| i.holder(slot)).map(|e| e.slug.clone());
            let to = after.holder(slot).map(|e| e.slug.clone());
            (from != to).then_some(SlotChange { slot, from, to })
        })
        .collect()
}

/// A Page draft against the served Page, with the Slot changes publishing
/// it with `choice` over `index` would make. A Page whose text is the same
/// keeps the `same` status even when its Slot moves: the Slot is the
/// index's, not the Page's.
pub fn page_publish_diff(
    index: Option<&PageIndex>,
    served: Option<&SitePage>,
    draft: &SitePage,
    choice: SlotChoice,
) -> PageDiff {
    let mut diff = page_diff(served, draft);
    diff.slots = planned_slot_changes(index, draft.slug(), choice);
    diff
}

/// Accepts a Page index whose signature the shell has already verified:
/// `{"environment", "generation", "pages": [{"slug", "version", "revision",
/// "slot"?}], "unpublished": [{"slug", "revision"}]}`, read as strictly as a
/// Post index. An index for any environment but `expected` is
/// `wrong_environment`; a slug twice in either list or in both, or a Slot
/// held by two Pages, is `duplicate_id`.
pub fn accept_page_index(
    verified_bytes: &[u8],
    expected: Environment,
) -> Result<PageIndex, Vec<FugueError>> {
    let root = json::read(verified_bytes, MAX_PAGE_INDEX_BYTES)?;
    let mut p = Problems::new();
    let index = index_fields(&mut p, &root, expected);
    match index {
        Some(index) if p.is_empty() => Ok(index),
        _ => Err(p.into_vec()),
    }
}

fn index_fields(p: &mut Problems, root: &J, expected: Environment) -> Option<PageIndex> {
    let o = json::object(
        p,
        root,
        "$",
        &["environment", "generation", "pages", "unpublished"],
        &[],
    )?;
    let environment = o
        .get("environment")
        .and_then(|v| json::word(p, v, "$.environment", &Environment::WORDS))
        .and_then(Environment::from_word);
    if let Some(environment) = environment
        && environment != expected
    {
        p.push(FugueError::with_sample(
            "$.environment",
            Rule::WrongEnvironment,
            environment.as_str(),
        ));
    }
    let generation = o
        .get("generation")
        .and_then(|v| json::int(p, v, "$.generation", 1, MAX_GENERATION))
        .and_then(|n| u64::try_from(n).ok())
        .and_then(Generation::new);
    let pages = o.get("pages").and_then(|v| entries(p, v));
    let unpublished = o.get("unpublished").and_then(|v| unpublished(p, v));
    if let (Some(pages), Some(unpublished)) = (&pages, &unpublished) {
        for (i, record) in unpublished.iter().enumerate() {
            if pages.iter().any(|e| e.slug == record.slug) {
                p.push(FugueError::with_sample(
                    field(&index("$.unpublished", i), "slug"),
                    Rule::DuplicateId,
                    record.slug.as_str(),
                ));
            }
        }
    }
    Some(PageIndex {
        environment: environment?,
        generation: generation?,
        pages: pages?,
        unpublished: unpublished?,
    })
}

fn slug_field(p: &mut Problems, o: &Obj<'_>, at: &str) -> Option<PostSlug> {
    o.get("slug").and_then(|v| {
        json::parsed(p, v, &field(at, "slug"), |s| {
            PostSlug::parse(s).ok_or(Rule::InvalidId)
        })
    })
}

fn revision_field(p: &mut Problems, o: &Obj<'_>, at: &str) -> Option<Revision> {
    o.get("revision")
        .and_then(|v| json::int(p, v, &field(at, "revision"), 1, MAX_REVISION))
        .and_then(|n| u64::try_from(n).ok())
        .and_then(Revision::from_number)
}

fn once(p: &mut Problems, seen: &mut BTreeSet<PostSlug>, slug: Option<&PostSlug>, at: &str) {
    if let Some(slug) = slug
        && !seen.insert(slug.clone())
    {
        p.push(FugueError::with_sample(
            field(at, "slug"),
            Rule::DuplicateId,
            slug.as_str(),
        ));
    }
}

fn entries(p: &mut Problems, v: &J) -> Option<Vec<PageIndexEntry>> {
    let items = json::array(p, v, "$.pages", MAX_INDEX_PAGES)?;
    let before = p.seen();
    let mut out = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    let mut held = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index("$.pages", i);
        let Some(o) = json::object(p, item, &at, &["slug", "version", "revision"], &["slot"])
        else {
            continue;
        };
        let slug = slug_field(p, &o, &at);
        let version = o.get("version").and_then(|v| {
            json::parsed(p, v, &field(&at, "version"), |s| {
                ContentHash::parse(s).ok_or(Rule::InvalidHash)
            })
        });
        let revision = revision_field(p, &o, &at);
        let slot = match o.get("slot") {
            None => Some(None),
            Some(v) => json::word(p, v, &field(&at, "slot"), &Slot::WORDS)
                .and_then(Slot::parse)
                .map(Some),
        };
        once(p, &mut seen, slug.as_ref(), &at);
        if let Some(Some(s)) = slot
            && !held.insert(s)
        {
            p.push(FugueError::with_sample(
                field(&at, "slot"),
                Rule::DuplicateId,
                s.as_str(),
            ));
        }
        if let (Some(slug), Some(version), Some(revision), Some(slot)) =
            (slug, version, revision, slot)
        {
            out.push(PageIndexEntry {
                slug,
                version,
                revision,
                slot,
            });
        }
    }
    (p.seen() == before).then_some(out)
}

fn unpublished(p: &mut Problems, v: &J) -> Option<Vec<PageUnpublishedEntry>> {
    let items = json::array(p, v, "$.unpublished", MAX_INDEX_PAGES_UNPUBLISHED)?;
    let before = p.seen();
    let mut out = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let at = index("$.unpublished", i);
        let Some(o) = json::object(p, item, &at, &["slug", "revision"], &[]) else {
            continue;
        };
        let slug = slug_field(p, &o, &at);
        let revision = revision_field(p, &o, &at);
        once(p, &mut seen, slug.as_ref(), &at);
        if let (Some(slug), Some(revision)) = (slug, revision) {
            out.push(PageUnpublishedEntry { slug, revision });
        }
    }
    (p.seen() == before).then_some(out)
}

/// What a Page publish or unpublish changes.
#[derive(Debug, Clone, Copy)]
pub enum PageIndexChange<'a> {
    /// List the stored Page draft `bytes` under `slug` as `version`, with
    /// `slot`.
    Publish {
        /// The slug the Owner named.
        slug: &'a PostSlug,
        /// The version the Owner named: the SHA-256 of the draft he read.
        version: &'a ContentHash,
        /// The draft's bytes, as stored.
        bytes: &'a [u8],
        /// What happens to the Page's Slot.
        slot: SlotChoice,
    },
    /// Take `slug` out of the list, freeing its Slot and keeping its last
    /// revision.
    Unpublish {
        /// The slug.
        slug: &'a PostSlug,
    },
}

/// The next Page index, the exact bytes to sign and the Slot changes it
/// makes. Only [`next_page_index`] makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignablePageIndex {
    index: PageIndex,
    bytes: Vec<u8>,
    slots: Vec<SlotChange>,
    question: Option<Box<PublishQuestion>>,
}

impl SignablePageIndex {
    /// The next index.
    pub fn index(&self) -> &PageIndex {
        &self.index
    }
    /// Its JSON bytes: the payload
    /// [`page_signing_input`](crate::page_signing_input) takes.
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
    /// The Slots it moves against the previous index: what
    /// `fugue.publish_page` and `fugue.unpublish_page` say they did.
    pub fn slots(&self) -> &[SlotChange] {
        &self.slots
    }
    /// What the Owner is asked before this index is signed, for a publish
    /// (FUG-0018). None for an unpublish: that Page's text isn't read here.
    pub fn question(&self) -> Option<&PublishQuestion> {
        self.question.as_deref()
    }
}

/// The next Page index, or nothing to sign.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NextPageIndex {
    /// The version is listed under its slug with the same Slot: nothing is
    /// written.
    Unchanged,
    /// The index to sign.
    Next(SignablePageIndex),
}

/// The whole next Page index after `previous` (none before the first
/// publish), for `change`. The only place a Page index is assembled.
///
/// As [`next_post_index`](crate::next_post_index): `replaces` must be
/// `previous`'s generation (`replaces_stale`, checked first); a previous
/// index for another environment is `wrong_environment`; a publish runs
/// every Page draft check again on the stored bytes, which must be
/// canonical (`not_canonical`), hash to the named version (`hash_mismatch`)
/// and carry the named slug (`slug_mismatch`); a lower revision than the
/// slug's last is `revision_went_back`; an unpublish of a slug not listed is
/// `not_listed`. Then the Slot rules in the module's notes. The result is
/// read back with [`accept_page_index`] before it is returned.
pub fn next_page_index(
    previous: Option<&PageIndex>,
    replaces: Option<Generation>,
    change: PageIndexChange<'_>,
    rules: &OwnerRules<'_>,
) -> Result<NextPageIndex, Vec<FugueError>> {
    let one = |e: FugueError| vec![no_sample(e)];
    if previous.map(PageIndex::generation) != replaces {
        return Err(one(FugueError::new("$.replaces", Rule::ReplacesStale)));
    }
    if let Some(p) = previous
        && p.environment() != rules.environment
    {
        return Err(one(FugueError::new(
            "$.environment",
            Rule::WrongEnvironment,
        )));
    }
    let mut pages: Vec<PageIndexEntry> = previous.map(|p| p.pages().to_vec()).unwrap_or_default();
    let mut unpublished = previous
        .map(|p| p.unpublished().to_vec())
        .unwrap_or_default();
    let question = match change {
        PageIndexChange::Publish {
            slug,
            version,
            bytes,
            slot,
        } => {
            let draft = check_page_draft(bytes, rules)?;
            if draft.bytes() != bytes {
                return Err(one(FugueError::new("$", Rule::NotCanonical)));
            }
            if draft.version() != version {
                return Err(one(FugueError::new("$", Rule::HashMismatch)));
            }
            if draft.page().slug() != slug {
                return Err(one(FugueError::new("$.slug", Rule::SlugMismatch)));
            }
            let planned = planned_slot_changes(previous, slug, slot);
            let listed = previous.and_then(|p| p.entry(slug));
            let same_version = listed.is_some_and(|e| e.version() == version);
            if same_version && planned.is_empty() {
                return Ok(NextPageIndex::Unchanged);
            }
            if !same_version {
                let revision = draft.page().revision();
                if previous
                    .and_then(|p| p.last_revision(slug))
                    .is_some_and(|last| revision < last)
                {
                    return Err(one(FugueError::new("$.revision", Rule::RevisionWentBack)));
                }
                let entry = PageIndexEntry {
                    slug: slug.clone(),
                    version: version.clone(),
                    revision,
                    slot: None,
                };
                unpublished.retain(|u| u.slug() != slug);
                let full = pages.len() >= MAX_INDEX_PAGES;
                match pages.iter_mut().find(|e| e.slug() == slug) {
                    Some(listed) => *listed = entry,
                    None if full => return Err(one(FugueError::new("$.pages", Rule::TooMany))),
                    None => pages.push(entry),
                }
            }
            for e in &mut pages {
                e.slot = Slot::ALL
                    .into_iter()
                    .find(|s| holder_after(previous, slug, slot, *s).as_ref() == Some(&e.slug));
            }
            Some(Box::new(publish_page_question(
                previous,
                draft.page(),
                same_version,
                &planned,
            )))
        }
        PageIndexChange::Unpublish { slug } => {
            let Some(at) = pages.iter().position(|e| e.slug() == slug) else {
                return Err(one(FugueError::new("$", Rule::NotListed)));
            };
            if unpublished.len() >= MAX_INDEX_PAGES_UNPUBLISHED {
                return Err(one(FugueError::new("$.unpublished", Rule::TooMany)));
            }
            let entry = pages.remove(at);
            unpublished.push(PageUnpublishedEntry {
                slug: entry.slug,
                revision: entry.revision,
            });
            None
        }
    };
    let generation = match previous {
        None => Generation::FIRST,
        Some(p) => Generation::new(p.generation().get().saturating_add(1))
            .ok_or_else(|| one(FugueError::new("$.generation", Rule::GenerationExhausted)))?,
    };
    let next = PageIndex {
        environment: rules.environment,
        generation,
        pages,
        unpublished,
    };
    let bytes =
        serde_json::to_vec(&next).map_err(|_| one(FugueError::new("$", Rule::MalformedJson)))?;
    let read = accept_page_index(&bytes, rules.environment)
        .map_err(|e| e.into_iter().map(no_sample).collect::<Vec<_>>())?;
    let slots = slot_changes(previous, &read);
    Ok(NextPageIndex::Next(SignablePageIndex {
        index: read,
        bytes,
        slots,
        question,
    }))
}
