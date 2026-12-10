//! The cap on every string an entry point copies in, and `limits()` and
//! `oversized()`, which give them to TypeScript so it refuses an oversized
//! input before copying it into WASM, with Rust's own answer.
//!
//! Text the core reads has the core's own cap (`limits::MAX_*_BYTES`, and
//! `MAX_ID_CHARS` for an Option id); the held Scopes have Counterpoint's
//! `MAX_SCOPE_REQUEST_BYTES`. A Subject or Owner is a SubjectId's length, a
//! format rather than a limit (`chat` is shorter). Every argument is held to
//! its cap before any is read, in argument order, so an answer never depends
//! on whether TypeScript or Rust saw the size first.

use std::collections::BTreeMap;

use arpeggio_core::limits::{MAX_BOARD_BYTES, MAX_ID_CHARS, MAX_OPTIONS_BYTES, MAX_RUBRIC_BYTES};
use arpeggio_core::{RankingError, Rule};
use counterpoint::MAX_SCOPE_REQUEST_BYTES;
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, plain};

/// A SubjectId: an HMAC-SHA256 in unpadded base64url (Counterpoint's format).
const SUBJECT_ID_CHARS: usize = 43;

/// What an argument over its cap answers.
#[derive(Clone, Copy)]
enum Over {
    /// The core's own `[{path: "$", rule: "too_large"}]`.
    Core,
    /// `StoredBoardInvalid`.
    StoredBoard,
    Subject,
    Scopes,
    Owner,
    /// `UnknownEntry` (`oversized`'s own arguments).
    Entry,
}

type Cap = (&'static str, &'static str, usize, Over);

const CAPS: [Cap; 14] = [
    ("check_rubric", "rubric", MAX_RUBRIC_BYTES, Over::Core),
    ("check_options", "rubric", MAX_RUBRIC_BYTES, Over::Core),
    ("check_options", "options", MAX_OPTIONS_BYTES, Over::Core),
    ("check_board", "board", MAX_BOARD_BYTES, Over::Core),
    ("rank", "rubric", MAX_RUBRIC_BYTES, Over::Core),
    ("rank", "options", MAX_OPTIONS_BYTES, Over::Core),
    ("explain", "rubric", MAX_RUBRIC_BYTES, Over::Core),
    ("explain", "options", MAX_OPTIONS_BYTES, Over::Core),
    ("explain", "option", MAX_ID_CHARS, Over::Core),
    ("may_see", "board", MAX_BOARD_BYTES, Over::StoredBoard),
    ("may_see", "subject", SUBJECT_ID_CHARS, Over::Subject),
    ("may_see", "scopes", MAX_SCOPE_REQUEST_BYTES, Over::Scopes),
    ("may_see", "owner", SUBJECT_ID_CHARS, Over::Owner),
    ("publish_check", "board", MAX_BOARD_BYTES, Over::StoredBoard),
];

/// The longest entry point or argument name, `oversized`'s own cap.
const NAME_BYTES: usize = {
    let mut most = "oversized".len();
    let mut i = 0;
    while i < CAPS.len() {
        let (e, a, _, _) = CAPS[i];
        if e.len() > most {
            most = e.len();
        }
        if a.len() > most {
            most = a.len();
        }
        i += 1;
    }
    most
};

const OVERSIZED: [Cap; 2] = [
    ("oversized", "entry", NAME_BYTES, Over::Entry),
    ("oversized", "argument", NAME_BYTES, Over::Entry),
];

fn find(entry: &str, argument: &str) -> Option<&'static Cap> {
    CAPS.iter()
        .chain(OVERSIZED.iter())
        .find(|(e, a, _, _)| *e == entry && *a == argument)
}

fn refusal(&(_, argument, _, over): &Cap) -> BindingError {
    match over {
        Over::Core => BindingError::refused(
            argument,
            vec![RankingError {
                path: "$".to_owned(),
                rule: Rule::TooLarge,
                sample: None,
            }],
        ),
        Over::StoredBoard => BindingError::StoredBoardInvalid,
        Over::Subject => BindingError::InvalidSubject,
        Over::Scopes => BindingError::InvalidScopes,
        Over::Owner => BindingError::InvalidOwner,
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
    for (e, a, n, _) in CAPS.iter().chain(OVERSIZED.iter()) {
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
