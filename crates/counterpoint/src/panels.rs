//! Panel rules (CTR-0009, D-381 to D-386): the closed list of Panel kinds
//! and the checks on a Page's Panel Blocks. Cadence's page read, Fugue's
//! Pages and Overture's composer only call these, so every one of them
//! applies the same list.
//!
//! - The vocabulary (`data/panels.json`, built into the crate) names, per
//!   kind, its Motif, the one read Tool it calls, that Tool's arguments with
//!   their bounds, the answer's shape and caps, and how many items the Panel
//!   shows. `site.*` kinds are Overture's own and call nothing.
//! - A Panel Block names a kind and its arguments, exactly: nothing is
//!   clamped, trimmed, case-folded or normalised, and a refusal names the
//!   Block's position and a fixed reason, never the Page's text.
//!
//! Planning a page for a Viewer, checking a Panel's answer and its outcome
//! come with the chain's later PRs.

mod args;
mod copy;
mod page;
mod plan;
mod unique;
mod vocabulary;

pub use args::{ArgValue, PanelArgs, PanelBlockRefusal};
pub use copy::{COPY_KEY_PREFIX, CopyKey, copy_key, copy_key_of};
pub use page::{
    MAX_PAGE_BLOCKS, MAX_PAGE_BLOCKS_BYTES, PageBlock, PageBlocks, PagePlace, check_page_blocks,
};
pub use plan::{PagePlan, PanelRead, PlanItem, Viewer, ViewerTier, plan_page};
pub use vocabulary::{PanelKind, PanelVocabulary};
