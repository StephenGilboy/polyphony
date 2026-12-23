//! What readers get of a Page (FUG-0014, D-383, D-393): `fugue.page`'s
//! answer, read by slug or by Slot from the signed Page index only.
//!
//! The shell finds which stored version to read with [`listed_page`]; the
//! answer is then built from those bytes only if they are the listed
//! version, under the listed slug and revision. Anything else is refused,
//! and the shell answers Fugue's one not-found answer.

use counterpoint::{PageBlocks, PagePlace};
use schemars::JsonSchema;
use serde::Serialize;

use crate::config::PublicFrame;
use crate::error::{FugueError, Rule};
use crate::ids::{PostSlug, Revision, Timestamp};
use crate::page::{PageItem, ReadPage, served_page_version};
use crate::page_index::{PageIndex, PageIndexEntry, Slot};
use crate::public::PublicAnswer;
use crate::text::Title;

/// Where `fugue.page` reads: one Page by slug, or the Page holding a Slot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PageAddress {
    /// The Page published under this slug, at `/pages/<slug>`.
    Slug(PostSlug),
    /// The Page holding this Slot.
    Slot(Slot),
}

impl PageAddress {
    /// Exactly one of `slug` and `slot`: a slug in the slug form, or a Slot
    /// from the closed list. Both, neither, or a word outside either is no
    /// address (`invalid_arguments` in the shell).
    pub fn parse(slug: Option<&str>, slot: Option<&str>) -> Option<Self> {
        match (slug, slot) {
            (Some(s), None) => PostSlug::parse(s).map(Self::Slug),
            (None, Some(s)) => Slot::parse(s).map(Self::Slot),
            _ => None,
        }
    }

    /// Where the Page is when read at this address: [`PagePlace::Home`]
    /// by the Slot `home`, [`PagePlace::Path`] by slug.
    pub fn place(&self) -> PagePlace {
        match self {
            Self::Slug(_) => PagePlace::Path,
            Self::Slot(Slot::Home) => PagePlace::Home,
        }
    }
}

/// The index entry at `at`, if the index lists one: the shell reads its
/// version's stored bytes, and nothing else.
pub fn listed_page<'a>(index: &'a PageIndex, at: &PageAddress) -> Option<&'a PageIndexEntry> {
    match at {
        PageAddress::Slug(slug) => index.entry(slug),
        PageAddress::Slot(slot) => index.holder(*slot),
    }
}

/// A Page as a reader sees it: its fields, its Blocks and Panels in order,
/// the Slot it holds if any, and its Page Blocks as Counterpoint plans
/// them at the place it was read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicPage {
    /// The slug.
    slug: PostSlug,
    /// The title.
    title: Title,
    /// When it was first published.
    published: Timestamp,
    /// When it was last updated; never before `published`.
    updated: Timestamp,
    /// The revision.
    revision: Revision,
    /// The Slot this Page holds, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    slot: Option<Slot>,
    /// Its Blocks and Panels, in order.
    blocks: Vec<PageItem>,
    /// Its Page Blocks at the place it was read, for the composer
    /// (CAD-0011, CTR-0009).
    panels: PageBlocks,
}

impl PublicPage {
    /// The slug.
    pub fn slug(&self) -> &PostSlug {
        &self.slug
    }
    /// The Slot it holds, if any.
    pub fn slot(&self) -> Option<Slot> {
        self.slot
    }
    /// Its Page Blocks.
    pub fn panels(&self) -> &PageBlocks {
        &self.panels
    }
}

/// What [`public_page`] read: the answer a reader gets, and beside it, for
/// the shell's log only, whether a Panel was left out (FU-877). It has no
/// `Serialize`, so the word can't travel with the answer: a reader sees no
/// difference (D-382).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServedPage {
    answer: PublicAnswer<PublicPage>,
    panel_left_out: bool,
}

impl ServedPage {
    /// The reader's answer.
    pub fn answer(&self) -> &PublicAnswer<PublicPage> {
        &self.answer
    }
    /// Whether the published Page holds a Panel of a kind this list doesn't
    /// have, which the answer lacks. It never says which kind.
    pub fn panel_left_out(&self) -> bool {
        self.panel_left_out
    }
}

/// `fugue.page`'s answer for the Page listed at `at`, from the stored
/// `bytes` of the version the index lists there. Refused, with no sample,
/// if the index lists nothing there (`not_listed`), or the bytes are not
/// that version (`hash_mismatch`), not a Page under its slug
/// (`slug_mismatch`, or any Page rule) or not at its revision
/// (`revision_mismatch`). A Panel of a kind this list doesn't have is left
/// out, and the rest is served (D-402); [`ServedPage::panel_left_out`] says
/// so.
pub fn public_page(
    index: &PageIndex,
    at: &PageAddress,
    bytes: &[u8],
    frame: &PublicFrame,
) -> Result<ServedPage, Vec<FugueError>> {
    let Some(entry) = listed_page(index, at) else {
        return Err(vec![FugueError::new("$", Rule::NotListed)]);
    };
    let ReadPage {
        page,
        panel_left_out,
    } = served_page_version(entry.slug(), entry.version(), bytes)?;
    if page.revision() != entry.revision() {
        return Err(vec![FugueError::new("$.revision", Rule::RevisionMismatch)]);
    }
    let panels = page.page_blocks(at.place());
    let answer = PublicAnswer::new(
        PublicPage {
            slug: page.slug().clone(),
            title: page.title().clone(),
            published: page.published().clone(),
            updated: page.updated().clone(),
            revision: page.revision(),
            slot: entry.slot(),
            blocks: page.blocks().to_vec(),
            panels,
        },
        frame,
    );
    Ok(ServedPage {
        answer,
        panel_left_out,
    })
}
