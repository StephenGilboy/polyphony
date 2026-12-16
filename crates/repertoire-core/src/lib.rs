//! Repertoire's pure core: the lessons library (GLOSSARY.md, Library).
//!
//! Every rule about what a Lesson, Proposal or Sketch may hold, who may see a
//! Lesson, how Lessons change over time and how they are framed for a reader
//! lives here, so the Worker can only store and return what these rules
//! accept (D-343 to D-352). Every function is pure: no IO, no clock, no
//! randomness (D-30).
//!
//! # Errors never echo
//!
//! A [`RepertoireError`] carries a JSON path and a [`Rule`], never any part
//! of the input: no sample of a value, and no key the caller wrote. A path is
//! built only from field names this crate knows and list positions, so a
//! refused credential or private term is never logged or returned.
//!
//! # Ways in
//!
//! A [`RepertoireConfig`] comes only from [`check_config`] and a
//! [`Proposal`] only from [`check_proposal`]; both take bytes, and checked
//! types have no `Deserialize`.
//!
//! ```compile_fail
//! let c: repertoire_core::RepertoireConfig = serde_json::from_str("{}").unwrap();
//! ```
//!
//! ```compile_fail
//! let p: repertoire_core::Proposal = serde_json::from_str("{}").unwrap();
//! ```
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod audience;
mod config;
mod credentials;
mod error;
mod fold;
mod ids;
mod injection;
mod json;
mod lesson;
pub mod limits;
mod pii;
mod shareable;
mod synthetic;
mod text;
mod url;

pub use audience::{Audience, Lookup, PublishedView, View, Viewer, lookup, view, visible};
pub use config::{
    Host, Licence, PrivateTerm, RepertoireConfig, ShelfName, SourceLabel, Theme, check_config,
};
pub use error::{RepertoireError, Rule};
pub use fold::fold;
pub use ids::{GroupId, ID_BITS, LessonId, ProposalRef, SketchRef};
pub use injection::{injection_net, joined_injection_net};
pub use lesson::{
    ApprovedText, Basis, Date, Evidence, Lesson, Month, NetInput, Proposal, Record, Supersede,
    SupersedeKind, WithdrawalReason, Withdrawn, check_proposal, publish, withdraw,
};
pub use shareable::{shareable_link, shareable_net};
pub use synthetic::{Environment, Synthetic, deployable};
pub use text::{
    AppliesWhen, CodeProse, Described, Line, Prose, ReviewNote, SketchTitle, Title, WhatHappened,
    WhatWeLearned,
};
pub use url::HttpsUrl;
