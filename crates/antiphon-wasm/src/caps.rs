//! The cap on every string an entry point copies in, and `limits()` and
//! `oversized()`, which give them to TypeScript so it refuses an oversized
//! input before copying it into WASM, with Rust's own answer.
//!
//! Text the core reads has the core's own cap (`limits::MAX_*_BYTES`, and
//! `MAX_ID_CHARS` for a Category id). A sender and a Message reference are
//! formats rather than limits: the longest sender wire and the reference's
//! one length. Every argument is held to its cap before any is read, in
//! argument order, so an answer never depends on whether TypeScript or Rust
//! saw the size first.

use std::collections::BTreeMap;

use antiphon_core::Rule;
use antiphon_core::limits::{MAX_ID_CHARS, MAX_MESSAGE_BYTES, MAX_VOCABULARY_BYTES};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, plain};

/// A SubjectId or chat session: 43 characters of unpadded base64url.
const ID_43: usize = 43;

/// The longest sender wire: `{"verified":"<43>"}`.
const SENDER_BYTES: usize = r#"{"verified":""}"#.len() + ID_43;

/// A Message reference: `AN-` and 13 Crockford characters.
const REFERENCE_CHARS: usize = 16;

/// What an argument over its cap answers.
#[derive(Clone, Copy)]
enum Over {
    /// The core's own `[{path: "$", rule: "too_large"}]` for that argument.
    Core,
    /// `InvalidSender`.
    Sender,
    /// `InvalidReference`.
    Reference,
    /// `UnknownEntry` (`oversized`'s own arguments).
    Entry,
}

type Cap = (&'static str, &'static str, usize, Over);

const CAPS: [Cap; 11] = [
    (
        "check_vocabulary",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    (
        "public_categories",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    ("intake", "vocabulary", MAX_VOCABULARY_BYTES, Over::Core),
    ("intake", "partial", MAX_MESSAGE_BYTES, Over::Core),
    (
        "accept_message",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    ("accept_message", "message", MAX_MESSAGE_BYTES, Over::Core),
    ("accept_message", "sender", SENDER_BYTES, Over::Sender),
    (
        "acknowledgement",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    ("acknowledgement", "category", MAX_ID_CHARS, Over::Core),
    (
        "acknowledgement",
        "reference",
        REFERENCE_CHARS,
        Over::Reference,
    ),
    // `limits` takes nothing; listed so the table names every export.
    ("oversized", "entry", NAME_BYTES, Over::Entry),
];

/// The longest entry point or argument name, `oversized`'s own cap.
const NAME_BYTES: usize = "public_categories".len();

const OVERSIZED_ARGUMENT: Cap = ("oversized", "argument", NAME_BYTES, Over::Entry);

const _: () = {
    let mut i = 0;
    while i < CAPS.len() {
        assert!(CAPS[i].0.len() <= NAME_BYTES && CAPS[i].1.len() <= NAME_BYTES);
        i += 1;
    }
};

fn find(entry: &str, argument: &str) -> Option<&'static Cap> {
    CAPS.iter()
        .chain(std::iter::once(&OVERSIZED_ARGUMENT))
        .find(|(e, a, _, _)| *e == entry && *a == argument)
}

fn refusal(&(_, argument, _, over): &Cap) -> BindingError {
    match over {
        Over::Core => BindingError::rule(argument, Rule::TooLarge),
        Over::Sender => BindingError::InvalidSender,
        Over::Reference => BindingError::InvalidReference,
        Over::Entry => BindingError::UnknownEntry,
    }
}

/// Every argument within its cap, in order; the first over it gives the
/// answer `oversized` gives. An argument with no cap is `UnknownEntry`, so
/// a new entry point can't skip one unnoticed.
pub(crate) fn fit(entry: &str, args: &[(&str, &str)]) -> Result<(), BindingError> {
    for (argument, text) in args {
        match find(entry, argument) {
            Some(cap) if text.len() <= cap.2 => {}
            Some(cap) => return Err(refusal(cap)),
            None => return Err(BindingError::UnknownEntry),
        }
    }
    Ok(())
}

/// Every cap, for TypeScript.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Limits {
    /// The most UTF-8 bytes each string argument may hold, by entry point
    /// and argument.
    pub bytes: BTreeMap<String, BTreeMap<String, usize>>,
}

/// Every cap by entry point and argument, so TypeScript refuses an
/// oversized string before copying it in, without writing a limit twice.
/// Plain JSON (not an envelope).
#[wasm_bindgen]
pub fn limits() -> String {
    let mut bytes: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    for (e, a, n, _) in CAPS.iter().chain(std::iter::once(&OVERSIZED_ARGUMENT)) {
        bytes
            .entry((*e).to_owned())
            .or_default()
            .insert((*a).to_owned(), *n);
    }
    plain(&Limits { bytes })
}

/// What `entry` answers when its `argument` is over its cap, without the
/// input being copied in. Always an error envelope; an unknown pair is
/// `UnknownEntry`.
#[wasm_bindgen]
pub fn oversized(entry: &str, argument: &str) -> String {
    let error = fit("oversized", &[("entry", entry), ("argument", argument)])
        .err()
        .or_else(|| {
            find(entry, argument)
                .filter(|c| c.0 != "oversized")
                .map(refusal)
        })
        .unwrap_or(BindingError::UnknownEntry);
    answer::<()>(Err(error))
}
