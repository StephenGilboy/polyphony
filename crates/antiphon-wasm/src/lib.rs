//! Antiphon for Workers (ANT-0002, D-24, D-93): `antiphon-core`'s rules in
//! one WASM build, so no rule of the switchboard is written in TypeScript.
//! The Worker only reads, calls these and writes.
//!
//! Every entry point takes text and answers with one JSON envelope:
//! `{"ok": true, "value": ...}` or `{"ok": false, "error": {"type": ...,
//! "detail": ...}}`, the error being [`BindingError`]. Nothing panics on any
//! input. The envelope is a typed `Serialize` value, never spliced text, and
//! serde_json's `raw_value` is never used (RUSTSEC-2026-0649).
//!
//! - **Request text goes in as text** (FU-075). A Vocabulary, partial or
//!   sent Message reaches the core's own strict reader as the bytes the
//!   Worker was given, so a duplicate key, `-0` or `1e3` is refused, never
//!   rewritten.
//! - **No value is built in TypeScript.** A send comes back as the Stored
//!   Message's bytes, which the Worker keeps and hands back as given; later
//!   entry points read them with the core's strict reader.
//! - **Errors name nothing from the input** but the core's own escaped,
//!   capped samples in `Refused` (D-99). A bad sender or reference says only
//!   that.
//! - **Every string has a cap** ([`limits`]), checked here before anything
//!   else and, before copying, in TypeScript, which asks [`oversized`] for
//!   the answer.
//!
//! Each `#[wasm_bindgen]` item is a one-line adapter over a pure function
//! that returns a `Result`; `exports.txt` lists them all.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod caps;
mod envelope;
mod send;
mod wire;

pub use caps::{Limits, limits, oversized};
pub use envelope::BindingError;
pub use send::Accepted;

use envelope::answer;
use wasm_bindgen::prelude::wasm_bindgen;

/// Checks the Owner's Vocabulary: the checked `Vocabulary`, or every problem.
#[wasm_bindgen]
pub fn check_vocabulary(vocabulary: &str) -> String {
    answer(send::check_vocabulary(vocabulary))
}

/// The Categories a visitor may choose from: a list of `PublicCategory`.
#[wasm_bindgen]
pub fn public_categories(vocabulary: &str) -> String {
    answer(send::public_categories(vocabulary))
}

/// Checks a partial Message: the Categories to choose from, or the chosen
/// Category's form and its open gaps (`Intake`). Stores nothing.
#[wasm_bindgen]
pub fn intake(vocabulary: &str, partial: &str) -> String {
    answer(send::intake(vocabulary, partial))
}

/// Checks a sent Message from `sender`: the Stored Message and its keys ([`Accepted`]).
#[wasm_bindgen]
pub fn accept_message(vocabulary: &str, message: &str, sender: &str) -> String {
    answer(send::accept_message(vocabulary, message, sender))
}

/// The fixed answer to a send of `category` with `reference` (`Acknowledgement`).
#[wasm_bindgen]
pub fn acknowledgement(vocabulary: &str, category: &str, reference: &str) -> String {
    answer(send::acknowledgement(vocabulary, category, reference))
}
