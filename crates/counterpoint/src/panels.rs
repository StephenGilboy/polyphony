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
//! - A page is planned for a Viewer inside Cadence's page read
//!   ([`plan_page`]), and a page source, which reads a whole Page, is
//!   planned on its own ([`plan_page_source`]); each kept Panel's answer is checked against its kind
//!   ([`check_panel_answer`]) and its outcome decided from the read, its
//!   Copy, Lockdown and its Motif's state ([`panel_outcome`]).

mod answer;
mod args;
mod copy;
mod outcome;
mod page;
mod plan;
mod policy;
pub(crate) mod unique;
mod vocabulary;

pub use answer::{
    MAX_PANEL_ANSWER_DEPTH, PanelAnswer, PanelAnswerCheck, PanelAnswerRefusal, check_panel_answer,
};
pub use args::{ArgValue, PanelArgs, PanelBlockRefusal};
pub use copy::{COPY_KEY_PREFIX, CopyKey, copy_key, copy_key_of};
pub use outcome::{CopyAge, PanelOn, PanelOutcome, PanelOutcomeInput, ReadResult, panel_outcome};
pub use page::{
    MAX_PAGE_BLOCKS, MAX_PAGE_BLOCKS_BYTES, PageBlock, PageBlocks, PagePlace, check_page_blocks,
};
pub use plan::{PagePlan, PanelRead, PlanItem, Viewer, ViewerTier, plan_page, plan_page_source};
pub use policy::{PanelPolicy, PanelPolicyFields};
pub use vocabulary::{PanelKind, PanelVocabulary};
