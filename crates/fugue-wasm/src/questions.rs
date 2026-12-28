//! The Confirmation question (FUG-0018, D-462), as the core words it: for a
//! publish it comes with the next index the core built, so the words can't
//! be about another draft than the one to be signed.

use fugue_core::{
    ContentHash, DraftMark, Post, PostSlug, SiteHost, Slot, draft_host, stored_page_version,
    stored_version,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, shape};
use crate::owner_index::NextIndex;
use crate::pages::{NextPageIndexHandle, PageIndexHandle};
use crate::publishing::slug;
use crate::wire_limits::fit;

/// How the Owner can tell the draft's page: both empty while there is no
/// draft page to read (no origin configured), or both given. One alone, or
/// one that isn't an origin or a draft code, is refused, never left out.
fn mark(entry: &str, origin: &str, code: &str) -> Result<Option<DraftMark>, BindingError> {
    fit(entry, "origin", origin)?;
    fit(entry, "code", code)?;
    if origin.is_empty() && code.is_empty() {
        return Ok(None);
    }
    draft_host(origin).ok_or_else(|| shape("origin"))?;
    DraftMark::new(origin, code)
        .map(Some)
        .ok_or_else(|| shape("code"))
}

/// The site a published Page is on, for its address: none if `site`, the
/// configured origin, is empty. One that isn't an origin is refused.
fn site_host(entry: &str, site: &str) -> Result<Option<SiteHost>, BindingError> {
    fit(entry, "site", site)?;
    if site.is_empty() {
        return Ok(None);
    }
    SiteHost::new(site).map(Some).ok_or_else(|| shape("site"))
}

/// The host of `origin` as a question names it (FUG-0019), or a refusal: a
/// configured origin that can't be named must stop Fugue, not lose the line.
#[wasm_bindgen]
pub fn draft_page_host(origin: &str) -> String {
    answer(
        fit("draft_page_host", "origin", origin)
            .and_then(|()| draft_host(origin).ok_or_else(|| shape("origin"))),
    )
}

/// What the Owner is asked before `next` is signed. Only a publish's index
/// has one: an unpublish's or an unchanged one is refused. `origin` and
/// `code` name the draft's page (FUG-0019), or are both empty.
#[wasm_bindgen]
pub fn next_index_question(next: &NextIndex, origin: &str, code: &str) -> String {
    answer((|| {
        let mark = mark("next_index_question", origin, code)?;
        Ok(next.question()?.words(mark.as_ref(), None))
    })())
}

/// The slug, the version and the Post `stored_text` is, if it is that
/// version of that slug. A text that is missing (empty) or damaged gives no
/// Post, never a refusal: the Owner must still be able to take it down.
fn stored(
    entry: &str,
    slug_text: &str,
    version: &str,
    stored_text: &str,
) -> Result<(PostSlug, ContentHash, Option<Post>), BindingError> {
    fit(entry, "slug", slug_text)?;
    fit(entry, "version", version)?;
    fit(entry, "stored_text", stored_text)?;
    let slug = slug(slug_text)?;
    let version = ContentHash::try_from(version).map_err(|_| shape("version"))?;
    let post = stored_version(&slug, &version, stored_text.as_bytes()).ok();
    Ok((slug, version, post))
}

/// What the Owner is asked before the Post listed under `slug` as `version`
/// is taken down; `stored_text` is that version's text, or empty.
#[wasm_bindgen]
pub fn unpublish_question(slug: &str, version: &str, stored_text: &str) -> String {
    answer(
        stored("unpublish_question", slug, version, stored_text)
            .map(|(slug, _, post)| fugue_core::unpublish_question(&slug, post.as_ref())),
    )
}

/// What the Owner is asked before the stored `version` of `slug` is
/// deleted; `stored_text` is its text, or empty.
#[wasm_bindgen]
pub fn withdraw_question(slug: &str, version: &str, stored_text: &str) -> String {
    answer(
        stored("withdraw_question", slug, version, stored_text).map(|(slug, version, post)| {
            fugue_core::withdraw_question(&slug, &version, post.as_ref())
        }),
    )
}

/// What the Owner is asked before the Page index `next` is signed. Only a
/// publish's index has one, as for [`next_index_question`]; one that only
/// moves a Slot names no code, whatever is given. `site` is the site's
/// origin, or empty: a Page that is public now is named by its address.
#[wasm_bindgen]
pub fn next_page_index_question(
    next: &NextPageIndexHandle,
    origin: &str,
    code: &str,
    site: &str,
) -> String {
    answer((|| {
        let mark = mark("next_page_index_question", origin, code)?;
        let site = site_host("next_page_index_question", site)?;
        Ok(next.question()?.words(mark.as_ref(), site.as_ref()))
    })())
}

/// What the Owner is asked before the Page that `index` lists under `slug`
/// is taken down; `stored_text` is the listed version's text, or empty. One
/// that is missing or damaged gives a question without its title. `site` is
/// the site's origin, for the Page's address, or empty.
#[wasm_bindgen]
pub fn unpublish_page_question(
    index: &PageIndexHandle,
    slug: &str,
    stored_text: &str,
    site: &str,
) -> String {
    answer((|| {
        fit("unpublish_page_question", "slug", slug)?;
        fit("unpublish_page_question", "stored_text", stored_text)?;
        let site = site_host("unpublish_page_question", site)?;
        let slug = self::slug(slug)?;
        let entry = index.get()?.entry(&slug).ok_or_else(|| shape("slug"))?;
        let page = stored_page_version(&slug, entry.version(), stored_text.as_bytes()).ok();
        Ok(fugue_core::unpublish_page_question(
            &slug,
            entry.slot() == Some(Slot::Home),
            page.as_ref(),
            site.as_ref(),
        ))
    })())
}

/// Whether the Tool `tool` asks the Owner first: `true`, `false`, or `null`
/// for a Tool in neither of the core's lists.
#[wasm_bindgen]
pub fn asks_first(tool: &str) -> String {
    answer(fit("asks_first", "tool", tool).map(|()| fugue_core::asks_first(tool)))
}
