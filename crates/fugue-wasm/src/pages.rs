//! The Owner's Pages (FUG-0014 PR 2b, D-383, D-393): the signed Page index
//! as a handle the core accepted, a Page draft checked and made canonical,
//! its diff against the Page the index lists with the Slot changes a
//! publish would make, and the next Page index for a publish or an
//! unpublish with its exact text to sign. Every rule is the core's
//! (`check_page_draft`, `page_publish_diff`, `next_page_index`,
//! `accept_signed_page_index`); the shell signs with Web Crypto (D-25),
//! verifies the result and writes.
//!
//! As for Posts: a Page goes in as text and is checked again in every call
//! that needs one, no checked value comes back in as JSON, and the bytes to
//! sign stay in the handle.

use counterpoint::KeyId;
use fugue_core::{
    ContentHash, NextPageIndex, PageAddress, PageDiff, PageIndex, PageIndexChange, PostSlug,
    PublishQuestion, ServedPage, SignablePageIndex, SitePage, SlotChange, SlotChoice,
    accept_signed_page_index, check_page_draft, listed_page,
    page_index_at_least as core_page_index_at_least, page_publish_diff as core_page_publish_diff,
    page_signing_input as core_page_signing_input, public_page as core_public_page,
    split_signed_page_index as core_page_split, stored_page_version,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::drafts::CheckedDraft;
use crate::envelope::{BindingError, answer, shape};
use crate::owner_index::{OwnerRun, replaces};
use crate::publishing::{environment, slug};
use crate::signed::{IndexKeys, SplitIndex, floor};
use crate::wire_limits::fit;

/// A Page index the core accepted after the shell verified its signature,
/// or why not. Only `accept_signed_page_index` makes the index inside.
#[wasm_bindgen]
pub struct PageIndexHandle(Result<PageIndex, BindingError>);

/// The Page index as the core holds it, or why it was refused.
#[wasm_bindgen]
pub fn page_index_status(index: &PageIndexHandle) -> String {
    answer(index.get())
}

impl PageIndexHandle {
    pub(crate) fn get(&self) -> Result<&PageIndex, BindingError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

/// Splits a signed Page index for the shell's Web Crypto check, without
/// reading its JSON. A signed Post index is `malformed_envelope` here.
#[wasm_bindgen]
pub fn split_signed_page_index(text: &str) -> String {
    answer(fit("split_signed_page_index", "text", text).and_then(|()| {
        let p = core_page_split(text)?;
        Ok(SplitIndex {
            kid: p.kid().as_str().to_owned(),
            input_len: p.input_len(),
            signature: p.signature().to_vec(),
        })
    }))
}

/// The Page index in `text`, which the shell has verified with Web Crypto
/// over the bytes [`split_signed_page_index`] named: a known kid, the index
/// for `environment`, a generation at least the Page index's own `floor`
/// (0 for none yet).
#[wasm_bindgen]
pub fn accept_signed_page_index_handle(
    keys: &IndexKeys,
    text: &str,
    environment: &str,
    floor: f64,
) -> PageIndexHandle {
    PageIndexHandle((|| {
        fit("accept_signed_page_index_handle", "text", text)?;
        fit(
            "accept_signed_page_index_handle",
            "environment",
            environment,
        )?;
        let env = self::environment(environment, "environment")?;
        let floor = self::floor(floor)?;
        Ok(accept_signed_page_index(keys.get()?, text, env, floor)?)
    })())
}

/// A Slot argument as the shell passes it: `""` for none given (keep the
/// Slot the Page holds), `"none"` or a Slot's name.
fn slot_choice(word: &str) -> Result<SlotChoice, BindingError> {
    let argument = (!word.is_empty()).then_some(word);
    SlotChoice::parse(argument).ok_or_else(|| shape("slot"))
}

fn wire_page_draft(d: &fugue_core::PageDraft) -> Result<CheckedDraft, BindingError> {
    Ok(CheckedDraft {
        slug: d.page().slug().as_str().to_owned(),
        version: d.version().as_str().to_owned(),
        // The core prints JSON: always UTF-8.
        text: String::from_utf8(d.bytes().to_vec()).map_err(|_| shape("text"))?,
    })
}

fn page_draft(
    entry: &str,
    argument: &str,
    text: &str,
    run: &OwnerRun,
) -> Result<fugue_core::PageDraft, BindingError> {
    fit(entry, argument, text)?;
    let run = run.get()?;
    Ok(run.with_rules(|rules| check_page_draft(text.as_bytes(), rules))?)
}

/// Checks the Page document `text` as the Owner's draft with `run`'s facts:
/// the core's `check_page_draft` (every Page rule, then the credential,
/// run-credential, date and synthetic-slug nets). Its slug, version and
/// canonical text, or a refusal by path and rule with no sample.
#[wasm_bindgen]
pub fn check_page_draft_text(text: &str, run: &OwnerRun) -> String {
    answer(page_draft("check_page_draft_text", "text", text, run).and_then(|d| wire_page_draft(&d)))
}

/// The served Page under `slug` in `index`, re-read from `served_text`,
/// which must hash to the listed version; none when the index doesn't list
/// the slug (then `served_text` isn't read).
fn served_page(
    index: Option<&PageIndex>,
    slug: &PostSlug,
    served_text: &str,
) -> Result<Option<SitePage>, BindingError> {
    let Some(entry) = index.and_then(|i| i.entry(slug)) else {
        return Ok(None);
    };
    Ok(Some(stored_page_version(
        slug,
        entry.version(),
        served_text.as_bytes(),
    )?))
}

fn publish_diff(
    entry: &str,
    index: Option<&PageIndexHandle>,
    served_text: &str,
    draft_text: &str,
    slot: &str,
    run: &OwnerRun,
) -> Result<PageDiff, BindingError> {
    if index.is_some() {
        fit(entry, "served_text", served_text)?;
    }
    fit(entry, "slot", slot)?;
    let choice = slot_choice(slot)?;
    let draft = page_draft(entry, "draft_text", draft_text, run)?;
    let index = index.map(PageIndexHandle::get).transpose()?;
    if let Some(i) = index
        && i.environment() != run.get()?.environment()
    {
        // The index was accepted for another environment than this call's.
        return Err(shape("environment"));
    }
    let served = served_page(index, draft.page().slug(), served_text)?;
    Ok(core_page_publish_diff(
        index,
        served.as_ref(),
        draft.page(),
        choice,
    ))
}

/// The draft `draft_text` (checked again) against the Page `index` lists
/// under its slug, whose stored text is `served_text`, with the Slot
/// changes publishing it with `slot` would make.
#[wasm_bindgen]
pub fn page_publish_diff(
    index: &PageIndexHandle,
    served_text: &str,
    draft_text: &str,
    slot: &str,
    run: &OwnerRun,
) -> String {
    answer(publish_diff(
        "page_publish_diff",
        Some(index),
        served_text,
        draft_text,
        slot,
        run,
    ))
}

/// The draft `draft_text` when no Page index has been signed: always new,
/// and `slot: "home"` takes a Slot no Page holds.
#[wasm_bindgen]
pub fn page_publish_diff_without_index(draft_text: &str, slot: &str, run: &OwnerRun) -> String {
    answer(publish_diff(
        "page_publish_diff_without_index",
        None,
        "",
        draft_text,
        slot,
        run,
    ))
}

/// What the core decided for a Page publish or unpublish.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct NextPageIndexStatus {
    /// True when the version is already listed with the same Slot: nothing
    /// is written.
    pub unchanged: bool,
    /// The next index's generation; when unchanged, the current one.
    pub generation: u64,
    /// The Slots the next index moves against the one it replaces.
    pub slots: Vec<SlotChange>,
}

/// The next Page index the core built (or why not), with its bytes to sign.
#[wasm_bindgen]
pub struct NextPageIndexHandle(Result<(Option<SignablePageIndex>, u64), BindingError>);

impl NextPageIndexHandle {
    /// The publish's question the core built with this index.
    pub(crate) fn question(&self) -> Result<&PublishQuestion, BindingError> {
        match self.0.as_ref().map_err(Clone::clone)? {
            (Some(s), _) => s.question().ok_or_else(|| shape("question")),
            (None, _) => Err(shape("unchanged")),
        }
    }
}

/// What the core decided for `next`: unchanged, or the next generation and
/// the Slots it moves; or its refusal by path and rule.
#[wasm_bindgen]
pub fn next_page_index_status(next: &NextPageIndexHandle) -> String {
    answer(next.0.as_ref().map_err(Clone::clone).map(|(s, current)| {
        NextPageIndexStatus {
            unchanged: s.is_none(),
            generation: s
                .as_ref()
                .map_or(*current, |s| s.index().generation().get()),
            slots: s.as_ref().map(|s| s.slots().to_vec()).unwrap_or_default(),
        }
    }))
}

/// The text to sign for the key `kid`:
/// `fugue-page-index-v1.<kid>.<payload>` over the exact bytes the core
/// built into `next`. Refused for an unchanged index.
#[wasm_bindgen]
pub fn page_index_signing_input(next: &NextPageIndexHandle, kid: &str) -> String {
    answer((|| {
        fit("page_index_signing_input", "kid", kid)?;
        let kid = KeyId::try_from(kid).map_err(|_| shape("kid"))?;
        match next.0.as_ref().map_err(Clone::clone)? {
            (Some(s), _) => Ok(core_page_signing_input(&kid, s.bytes())),
            (None, _) => Err(shape("unchanged")),
        }
    })())
}

enum Change {
    Publish {
        slug: PostSlug,
        version: ContentHash,
        text: String,
        slot: SlotChoice,
    },
    Unpublish {
        slug: PostSlug,
    },
}

fn next(
    previous: Option<&PageIndexHandle>,
    replaces_n: f64,
    run: &OwnerRun,
    change: impl FnOnce() -> Result<Change, BindingError>,
) -> NextPageIndexHandle {
    NextPageIndexHandle((|| {
        let run = run.get()?;
        let replaces = replaces(replaces_n)?;
        let previous: Option<&PageIndex> = previous.map(PageIndexHandle::get).transpose()?;
        let current = previous.map_or(0, |p| p.generation().get());
        let change = change()?;
        let made = run.with_rules(|rules| {
            let change = match &change {
                Change::Publish {
                    slug,
                    version,
                    text,
                    slot,
                } => PageIndexChange::Publish {
                    slug,
                    version,
                    bytes: text.as_bytes(),
                    slot: *slot,
                },
                Change::Unpublish { slug } => PageIndexChange::Unpublish { slug },
            };
            fugue_core::next_page_index(previous, replaces, change, rules)
        })?;
        Ok(match made {
            NextPageIndex::Unchanged => (None, current),
            NextPageIndex::Next(s) => (Some(s), current),
        })
    })())
}

fn publish_change(
    entry: &str,
    slug_text: &str,
    version: &str,
    draft_text: &str,
    slot: &str,
) -> Result<Change, BindingError> {
    fit(entry, "slug", slug_text)?;
    fit(entry, "version", version)?;
    fit(entry, "draft_text", draft_text)?;
    fit(entry, "slot", slot)?;
    Ok(Change::Publish {
        slug: slug(slug_text)?,
        version: ContentHash::try_from(version).map_err(|_| shape("version"))?,
        text: draft_text.to_owned(),
        slot: slot_choice(slot)?,
    })
}

/// The next Page index after `previous` with the stored Page draft
/// `draft_text` listed under `slug` as `version` (the version the Owner
/// named) and `slot` applied (`""` keeps, `"none"` clears, `"home"` takes);
/// the core checks the draft again. `replaces` is the generation the Owner
/// read (0 for none).
#[wasm_bindgen]
pub fn publish_page_index(
    previous: &PageIndexHandle,
    slug: &str,
    version: &str,
    draft_text: &str,
    slot: &str,
    replaces: f64,
    run: &OwnerRun,
) -> NextPageIndexHandle {
    next(Some(previous), replaces, run, || {
        publish_change("publish_page_index", slug, version, draft_text, slot)
    })
}

/// The first Page index (none signed before), with the draft listed: as
/// [`publish_page_index`].
#[wasm_bindgen]
pub fn publish_first_page_index(
    slug: &str,
    version: &str,
    draft_text: &str,
    slot: &str,
    replaces: f64,
    run: &OwnerRun,
) -> NextPageIndexHandle {
    next(None, replaces, run, || {
        publish_change("publish_first_page_index", slug, version, draft_text, slot)
    })
}

/// The next Page index after `previous` without the Page listed under
/// `slug`, its Slot freed and its revision kept.
#[wasm_bindgen]
pub fn unpublish_page_index(
    previous: &PageIndexHandle,
    slug: &str,
    replaces: f64,
    run: &OwnerRun,
) -> NextPageIndexHandle {
    next(Some(previous), replaces, run, || {
        fit("unpublish_page_index", "slug", slug)?;
        Ok(Change::Unpublish {
            slug: self::slug(slug)?,
        })
    })
}

// ------------------------------------------------------------ fugue.page (PR 3)

/// Whether a Page index the shell holds is still at least the Page index's
/// own `floor`: `null`, or `index_went_back`. Run it on every call that
/// serves a cached Page index.
#[wasm_bindgen]
pub fn page_index_at_least(index: &PageIndexHandle, floor: f64) -> String {
    answer((|| -> Result<(), BindingError> {
        let f = self::floor(floor)?;
        Ok(core_page_index_at_least(index.get()?, f)?)
    })())
}

/// `fugue.page`'s address from its arguments as the shell passes them,
/// `""` for one not given: exactly one of a slug and a Slot's name.
/// Anything else is `slug` or `slot` shape, which the shell has already
/// answered `invalid_arguments`.
fn address(entry: &str, slug: &str, slot: &str) -> Result<PageAddress, BindingError> {
    fit(entry, "slug", slug)?;
    fit(entry, "slot", slot)?;
    let given = |s: &str| (!s.is_empty()).then(|| s.to_owned());
    let (slug, slot) = (given(slug), given(slot));
    PageAddress::parse(slug.as_deref(), slot.as_deref()).ok_or_else(|| {
        shape(if slot.is_some() && slug.is_none() {
            "slot"
        } else {
            "slug"
        })
    })
}

/// The Page the index lists at an address: its slug and the version whose
/// stored text the shell reads, nothing else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ListedPage {
    /// The slug.
    pub slug: String,
    /// The listed version: the SHA-256 of its stored bytes.
    pub version: String,
}

/// Which stored Page version `fugue.page` reads for `slug` or `slot`: the
/// listed one, or `null` when the index lists nothing there.
#[wasm_bindgen]
pub fn page_listing(index: &PageIndexHandle, slug: &str, slot: &str) -> String {
    answer((|| -> Result<Option<ListedPage>, BindingError> {
        let at = address("page_listing", slug, slot)?;
        Ok(listed_page(index.get()?, &at).map(|e| ListedPage {
            slug: e.slug().as_str().to_owned(),
            version: e.version().as_str().to_owned(),
        }))
    })())
}

/// What `fugue.page` read, or why not: the reader's answer
/// ([`page_answer`]) and, apart from it, whether a Panel was left out of it
/// ([`page_panel_left_out`]).
#[wasm_bindgen]
pub struct ServedPageHandle(Result<ServedPage, BindingError>);

/// `fugue.page`'s read of the Page the index lists at `slug` or `slot`, from
/// `page_text`, which must be that listed version. Refused (`not_listed`,
/// `hash_mismatch`, `slug_mismatch`, `revision_mismatch`) with no sample;
/// the shell then answers the one not-found answer.
#[wasm_bindgen]
pub fn public_page(
    index: &PageIndexHandle,
    slug: &str,
    slot: &str,
    page_text: &str,
    config: &Config,
) -> ServedPageHandle {
    ServedPageHandle((|| {
        let at = address("public_page", slug, slot)?;
        fit("public_page", "page_text", page_text)?;
        let frame = config.get()?.frame();
        Ok(core_public_page(
            index.get()?,
            &at,
            page_text.as_bytes(),
            frame,
        )?)
    })())
}

/// The public answer in `read`, or its refusal.
#[wasm_bindgen]
pub fn page_answer(read: &ServedPageHandle) -> String {
    answer(
        read.0
            .as_ref()
            .map(ServedPage::answer)
            .map_err(Clone::clone),
    )
}

/// Whether `read`'s Page holds a Panel of a kind this Fugue doesn't have,
/// left out of its answer: for the shell's log only (FU-877), never which
/// kind.
#[wasm_bindgen]
pub fn page_panel_left_out(read: &ServedPageHandle) -> String {
    answer(
        read.0
            .as_ref()
            .map(ServedPage::panel_left_out)
            .map_err(Clone::clone),
    )
}
