//! Arpeggio's pure core: Rubrics, exact Rankings, Explanations and Board
//! visibility. See GLOSSARY.md (Ranking).
//!
//! The same Rubric and Options always give the same Ranking. Every place is
//! explainable Criterion by Criterion, and Must-haves always outrank Totals.
//! Every function is pure: no IO, no clock, no randomness (D-03, D-30). Which
//! Board a caller may see is decided here, not in the Worker (D-24).
//!
//! # Ways in
//!
//! A [`Rubric`], [`Options`] or [`Board`] can only be obtained from
//! [`check_rubric`], [`check_options`] or [`check_board`]. Each reads JSON
//! strictly: a byte cap derived from the [`limits`], a nesting cap, no
//! duplicate key, no `__proto__`, `constructor` or `prototype` key, no
//! unknown field, whole numbers only, text without refused characters
//! (`counterpoint::refused`), and ids in their one canonical form. Every
//! problem comes back with its JSON path and rule, up to
//! [`MAX_PROBLEMS`](limits::MAX_PROBLEMS).
//!
//! None of them has a public deserialiser or constructor, so a Rubric whose
//! weights are all 0 can't reach [`rank`]:
//!
//! ```compile_fail
//! let rubric: arpeggio_core::Rubric = serde_json::from_str("{}").unwrap();
//! ```
//!
//! ```compile_fail
//! let rubric = arpeggio_core::Rubric { criteria: Vec::new(), must_haves: Vec::new() };
//! ```
//!
//! ```compile_fail
//! let options: arpeggio_core::Options = serde_json::from_str("[]").unwrap();
//! ```
//!
//! ```compile_fail
//! let board: arpeggio_core::Board = serde_json::from_str("{}").unwrap();
//! ```
//!
//! The same calls on a type that does deserialise compile:
//!
//! ```
//! let id: arpeggio_core::CriterionId = serde_json::from_str("\"battery\"").unwrap();
//! assert_eq!(id.as_str(), "battery");
//! ```
//!
//! # Terms used in the docs
//!
//! - **Guess**: a Criterion score its setter marks as not backed by the
//!   Option's own text (`guess: true`). Counted and shown, never hidden.
//! - **Number** ([`NumberName`]): one of an Option's named whole numbers, in
//!   the unit the Rubric chooses (cents, minutes, grams).
//! - **Canonical Rubric** ([`CanonicalBytes`]): the Rubric's one byte form,
//!   which the shell hashes into a Rubric version.
//! - **Owner view** ([`BoardView::Owner`]): what the Owner sees of their own
//!   Board, notes included.
//! - **Publish check** ([`publish_check`]): the email address and phone
//!   number net over a Public view (D-51, D-71).
//!
//! # Arithmetic
//!
//! The bound on every intermediate value is stated and checked in
//! [`limits`].
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod board;
mod error;
mod ids;
mod json;
pub mod limits;
mod option;
pub mod pii;
mod rank;
mod rubric;
mod score;
mod text;

pub use board::{
    Board, BoardOption, BoardView, InvalidScopes, OwnerBoard, PublicBoard, Visibility, check_board,
    may_see, public_view, publish_check,
};
pub use error::{RankingError, Rule};
pub use ids::{BoardId, CriterionId, MustHaveId, NumberName, OptionId, new_board_id};
pub use option::{CriterionScore, Options, RankOption, SetBy, check_options};
pub use rank::{
    CriterionKindName, CriterionLine, Explanation, MustHaveLine, MustHaveResult, Ranking,
    RankingEntry, explain, rank,
};
pub use rubric::{CanonicalBytes, Criterion, MustHave, Rubric, Score, Weight, check_rubric};
pub use score::{Points, Tier, Total};
pub use text::{Evidence, FiveMeans, Label, Link, Notes, Summary, Text};
