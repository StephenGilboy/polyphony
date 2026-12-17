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
//! A [`RepertoireConfig`] comes only from [`check_config`], which takes
//! bytes; checked types have no `Deserialize`.
//!
//! ```compile_fail
//! let c: repertoire_core::RepertoireConfig = serde_json::from_str("{}").unwrap();
//! ```
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod config;
mod error;
mod ids;
mod json;
pub mod limits;
mod synthetic;
mod text;

pub use config::{
    Host, Licence, PrivateTerm, RepertoireConfig, ShelfName, SourceLabel, Theme, check_config,
};
pub use error::{RepertoireError, Rule};
pub use ids::{ID_BITS, LessonId, ProposalRef, SketchRef};
pub use synthetic::{Environment, Synthetic, deployable};
pub use text::{
    AppliesWhen, CodeProse, Described, Line, Prose, ReviewNote, SketchTitle, Title, WhatHappened,
    WhatWeLearned,
};
