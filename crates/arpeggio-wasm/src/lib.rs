//! Arpeggio for Workers (ARP-0002, D-24, D-73): `arpeggio-core`'s rules in
//! one WASM build, so no Ranking rule is written in TypeScript. The Worker
//! only reads, calls these and writes.
//!
//! Every entry point takes text and answers with one JSON envelope:
//! `{"ok": true, "value": ...}` or `{"ok": false, "error": {"type": ...,
//! "detail": ...}}`, the error being [`BindingError`]. Nothing panics on any
//! input. The envelope is a typed `Serialize` value, never spliced text, and
//! serde_json's `raw_value` is never used (RUSTSEC-2026-0649).
//!
//! - **Request text goes in as text** (FU-075). A Rubric, Options or Board
//!   reaches the core's own strict reader as the bytes the Worker was given,
//!   so a duplicate key, `-0` or `1e3` is refused, never rewritten.
//! - **No handle, no checked value crosses back in.** Every call re-checks
//!   its inputs; there is nothing to rebuild after a trap.
//! - **A stored Board that fails its check, or is over its cap, is
//!   [`BindingError::StoredBoardInvalid`]** in `may_see` and
//!   `publish_check`, with no path, rule or sample (FU-078).
//! - **Every string has a cap** ([`limits`]), checked here before anything
//!   else and, before copying, in TypeScript, which asks [`oversized`] for
//!   the answer.
//!
//! Each `#[wasm_bindgen]` item is a one-line adapter over a pure function
//! that returns a `Result`; `exports.txt` lists them all.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod board;
mod caps;
mod envelope;
mod ranking;

pub use board::Seen;
pub use caps::{Limits, limits, oversized};
pub use envelope::BindingError;
pub use ranking::CheckedRubric;

use envelope::answer;
use wasm_bindgen::prelude::wasm_bindgen;

/// Checks a Rubric: its canonical form and Rubric version ([`CheckedRubric`]).
#[wasm_bindgen]
pub fn check_rubric(rubric: &str) -> String {
    answer(ranking::check_rubric(rubric))
}

/// Checks Options against a Rubric: the checked `Options`.
#[wasm_bindgen]
pub fn check_options(rubric: &str, options: &str) -> String {
    answer(ranking::check_options(rubric, options))
}

/// Checks a Board the Owner is writing: the checked `Board`, or every problem.
#[wasm_bindgen]
pub fn check_board(board: &str) -> String {
    answer(board::check_board(board))
}

/// Ranks Options under a Rubric: the `Ranking`.
#[wasm_bindgen]
pub fn rank(rubric: &str, options: &str) -> String {
    answer(ranking::rank(rubric, options))
}

/// Explains one Option's place: the `Explanation`.
#[wasm_bindgen]
pub fn explain(rubric: &str, options: &str, option: &str) -> String {
    answer(ranking::explain(rubric, options, option))
}

/// Which view of a stored Board a caller may see ([`Seen`]).
#[wasm_bindgen]
pub fn may_see(board: &str, subject: &str, scopes: &str, owner: &str) -> String {
    answer(board::may_see(board, subject, scopes, owner))
}

/// A stored Board's Public view, checked for publishing: the `PublicBoard`.
#[wasm_bindgen]
pub fn publish_check(board: &str) -> String {
    answer(board::publish_check(board))
}
