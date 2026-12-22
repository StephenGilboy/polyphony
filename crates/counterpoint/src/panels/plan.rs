//! Planning a Page for a Viewer (CTR-0009, D-382): which Panels it keeps,
//! in what order, and the read each kept Panel needs. A Panel the Viewer
//! can't see, whose Motif isn't live, or that isn't a listed kind with
//! arguments in bounds is skipped exactly as if it had never been written,
//! so the plan carries no trace of it.
//!
//! Planning runs inside Cadence's page read (CAD-0011): Cadence builds the
//! Viewer, holds the live components and the registry, and Overture never
//! plans and never holds a Scope set.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::args::PanelArgs;
use super::copy::panel_of;
use super::page::{MAX_PAGE_BLOCKS, PageBlock, PageBlocks, PagePlace};
use super::vocabulary::{PanelKind, PanelVocabulary};
use crate::error::CounterpointError;
use crate::health::Registry;
use crate::ids::{MotifId, ToolName};
use crate::scope::ScopeSet;

/// Whose view a page is planned for. Copies are made for the public tier
/// only (D-384), so the tier is part of every Copy's key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ViewerTier {
    /// Anyone, signed in or not: the Scope set PublicChat has.
    Public,
    /// The Owner (D-386's Owner view, OVT-0013).
    Owner,
}

/// The Viewer a page is planned for: a tier and the Scopes it can see.
///
/// Only Rust builds one, and only from a Scope set Counterpoint itself
/// holds: [`Viewer::public`] has [`ScopeSet::public`], and
/// [`Viewer::narrowed`] can only take Scopes away. No WASM export takes a
/// Scope list, so no Worker picks what a Viewer sees (D-382). The Owner's
/// Viewer comes with OVT-0013, from Fermata's answer, also built here.
///
/// ```
/// use counterpoint::{Scope, ScopeSet, Viewer, ViewerTier};
///
/// let public = Viewer::public();
/// assert_eq!(public.tier(), ViewerTier::Public);
/// assert_eq!(public.scopes(), &ScopeSet::public());
///
/// let tonic: ScopeSet = [Scope::try_from("tonic:read").unwrap()].into_iter().collect();
/// let narrow = public.narrowed(&tonic);
/// assert_eq!(narrow.scopes(), &tonic);
///
/// // Narrowing never adds a Scope the Viewer didn't have.
/// let private: ScopeSet = [Scope::try_from("fugue:read_private").unwrap()].into_iter().collect();
/// assert!(public.narrowed(&private).scopes().is_empty());
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Viewer {
    tier: ViewerTier,
    scopes: ScopeSet,
}

impl Viewer {
    /// The public Viewer: tier Public, the Public Scope set (D-82, D-386).
    pub fn public() -> Self {
        Self {
            tier: ViewerTier::Public,
            scopes: ScopeSet::public(),
        }
    }

    /// The same Viewer seeing only the Scopes it has that `keep` also
    /// holds: its tier is unchanged and no Scope is ever added.
    #[must_use]
    pub fn narrowed(&self, keep: &ScopeSet) -> Self {
        Self {
            tier: self.tier,
            scopes: self.scopes.intersection(keep),
        }
    }

    /// Its tier.
    pub fn tier(&self) -> ViewerTier {
        self.tier
    }

    /// The Scopes it can see.
    pub fn scopes(&self) -> &ScopeSet {
        &self.scopes
    }
}

/// The read a kept Motif Panel needs: its kind's one read Tool, with the
/// Panel's checked arguments.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PanelRead {
    /// The Tool to call.
    pub tool: ToolName,
    /// Its arguments, exactly the Panel's.
    pub args: PanelArgs,
}

/// One item of a planned page, in the Page's order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum PlanItem {
    /// One of the Page's own Blocks.
    Own {
        /// Its ordinal among the Page's own Blocks, from 0. Panels, kept or
        /// not, never change it.
        own: u32,
    },
    /// A kept Panel.
    Panel {
        /// Its number among the kept Panels, 1 to n with no gap. Provisional:
        /// an outcome can still drop a kept Panel, so the composer renumbers
        /// what it shows with the same rule (OVT-0010).
        section: u32,
        /// Its kind's name.
        kind: String,
        /// Its checked arguments.
        args: PanelArgs,
        /// The read to make; none for a kind that reads nothing (`site.*`).
        read: Option<PanelRead>,
    },
}

/// A page planned for a Viewer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum PagePlan {
    /// A Page under `/pages/` with no own Block and no Panel left: answered
    /// as an unknown path is.
    NotFound,
    /// The Slot `home` with nothing left: the spine-only home, never
    /// `NotFound`.
    SpineOnly,
    /// A page with at least one item.
    Page {
        /// Its items, in the Page's order.
        items: Vec<PlanItem>,
    },
}

/// Plans `page` for `viewer` with the shipped vocabulary (see
/// [`PanelVocabulary::plan_page`]).
///
/// ```
/// use counterpoint::{PageBlock, PageBlocks, PagePlace, PagePlan, Registry, Viewer, plan_page};
/// use serde_json::json;
///
/// // Fugue isn't live, so its Panel is skipped and the Page is empty.
/// let page = PageBlocks {
///     place: PagePlace::Path,
///     blocks: vec![PageBlock::Panel { kind: "fugue.read".into(), args: json!({"slug": "hello"}) }],
/// };
/// assert_eq!(plan_page(&page, &Viewer::public(), &[], &Registry::new()), Ok(PagePlan::NotFound));
/// ```
pub fn plan_page(
    page: &PageBlocks,
    viewer: &Viewer,
    live: &[MotifId],
    registry: &Registry,
) -> Result<PagePlan, CounterpointError> {
    PanelVocabulary::shipped()?.plan_page(page, viewer, live, registry)
}

/// Plans the read of a page source (D-393): a kind that reads a whole Page,
/// which [`plan_page`] never keeps. `args_json` is its arguments' JSON text.
///
/// The read, only when `kind` is listed as a source (byte for byte), its
/// arguments check, its Motif is in `live` and in the registry, and the
/// Viewer's Scopes allow its Scope: the same rule as an ordinary Panel's.
/// Everything else is `None`, so a source that is hidden, unknown or
/// malformed gives one answer. The Motif's state is not looked at.
///
/// ```
/// use counterpoint::{Registry, Viewer, plan_page_source};
///
/// // Fugue isn't live, so its Page can't be read, exactly as if there were no such kind.
/// let public = Viewer::public();
/// assert_eq!(plan_page_source("fugue.page", r#"{"slug":"about"}"#, &public, &[], &Registry::new()), None);
/// assert_eq!(plan_page_source("fugue.nope", "{}", &public, &[], &Registry::new()), None);
/// ```
pub fn plan_page_source(
    kind: &str,
    args_json: &str,
    viewer: &Viewer,
    live: &[MotifId],
    registry: &Registry,
) -> Option<PanelRead> {
    let (kind, args) = panel_of(kind, args_json).ok()?;
    if !kind.is_page_source() || !visible(kind, viewer, live, registry) {
        return None;
    }
    let tool = kind.tool()?.clone();
    Some(PanelRead { tool, args })
}

impl PanelVocabulary {
    /// Plans `page` for `viewer`, given the live Motifs (D-379) and the
    /// registry snapshot.
    ///
    /// A Panel Block is kept only when its kind is listed (byte for byte),
    /// its arguments check, and, for a Motif kind, its Motif is in `live`,
    /// the registry holds it and the Viewer's Scopes allow the kind's Scope.
    /// A `site.*` kind reads nothing and is always kept. The Motif's state
    /// is not looked at: an Offline or Disabled Motif's Panels are kept and
    /// their outcome gives the note (D-384). Every other Panel Block is
    /// skipped as if it weren't written.
    ///
    /// The only refusal is a Page over [`MAX_PAGE_BLOCKS`] Blocks
    /// (`TooManyPageBlocks`).
    pub fn plan_page(
        &self,
        page: &PageBlocks,
        viewer: &Viewer,
        live: &[MotifId],
        registry: &Registry,
    ) -> Result<PagePlan, CounterpointError> {
        if page.blocks.len() > MAX_PAGE_BLOCKS {
            return Err(CounterpointError::TooManyPageBlocks {
                count: page.blocks.len(),
            });
        }
        let mut items = Vec::new();
        let mut own: u32 = 0;
        let mut section: u32 = 0;
        for block in &page.blocks {
            match block {
                PageBlock::Own => {
                    items.push(PlanItem::Own { own });
                    own = own.saturating_add(1);
                }
                PageBlock::Panel { kind, args } => {
                    // A page source is never planned (D-393): skipped as if
                    // never written, like an unknown kind.
                    let Some(kind) = self.kind(kind).filter(|k| !k.is_page_source()) else {
                        continue;
                    };
                    let Ok(args) = kind.check_args(args) else {
                        continue;
                    };
                    if !visible(kind, viewer, live, registry) {
                        continue;
                    }
                    section = section.saturating_add(1);
                    let read = kind.tool().map(|tool| PanelRead {
                        tool: tool.clone(),
                        args: args.clone(),
                    });
                    items.push(PlanItem::Panel {
                        section,
                        kind: kind.name().to_owned(),
                        args,
                        read,
                    });
                }
            }
        }
        Ok(match (items.is_empty(), page.place) {
            (false, _) => PagePlan::Page { items },
            (true, PagePlace::Home) => PagePlan::SpineOnly,
            (true, PagePlace::Path) => PagePlan::NotFound,
        })
    }
}

/// Whether a listed kind's Panel is shown to `viewer`: always for a kind
/// that reads nothing; for a Motif kind, only when its Motif is live and in
/// the registry and the Viewer's Scopes allow the kind's Scope.
fn visible(kind: &PanelKind, viewer: &Viewer, live: &[MotifId], registry: &Registry) -> bool {
    match kind.scope() {
        None => true,
        Some(scope) => {
            live.contains(kind.motif())
                && registry.motif(kind.motif()).is_some()
                && viewer.scopes().allows(scope)
        }
    }
}
