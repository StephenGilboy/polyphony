//! The cap on every string an entry point copies in, and `limits()` and
//! `oversized()`, which give them to TypeScript so it refuses an oversized
//! input before copying it into WASM, with Rust's own answer.
//!
//! Text the core reads has the core's own cap (`limits::MAX_*_BYTES`). The
//! environment, a day, an id and the viewer are formats rather than limits:
//! the longest word, the day's and an id's one length, and the longest
//! viewer wire. Lists are capped by [`MAX_RECORDS_PER_CALL`] items at their
//! longest.
//! Every argument is held to its cap before any is read, in argument order,
//! so an answer never depends on whether TypeScript or Rust saw the size
//! first.

use std::collections::BTreeMap;

use repertoire_core::Rule;
use repertoire_core::limits::{MAX_CONFIG_BYTES, MAX_RECORD_BYTES};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, invalid_wire, plain, too_large};
use crate::reading::MAX_RECORDS_PER_CALL;
use crate::wire::{ID_CHARS, MAX_VIEWER_GROUPS};

/// The longest environment word, `production`.
const ENVIRONMENT_BYTES: usize = "production".len();

/// The longest viewer wire: a Visitor with every Group, each a quoted id
/// and a comma.
const VIEWER_BYTES: usize =
    r#"{"visitor":{"groups":[]}}"#.len() + MAX_VIEWER_GROUPS * (ID_CHARS + 3);

/// A list of Lesson ids: each quoted, with a comma and a space.
const IDS_BYTES: usize = 2 + MAX_RECORDS_PER_CALL * (ID_CHARS + 4);

/// A list of stored Records, each a JSON string of the bytes the core
/// wrote: escaping at most doubles a byte (`"` and `\` are the only ones
/// it touches; the core already escapes control characters), plus quotes,
/// a comma and a space.
const RECORDS_BYTES: usize = 2 + MAX_RECORDS_PER_CALL * (2 * MAX_RECORD_BYTES + 4);

/// A day, `YYYY-MM-DD`.
const DAY_BYTES: usize = "YYYY-MM-DD".len();

/// What an argument over its cap answers.
#[derive(Clone, Copy)]
enum Over {
    /// The core's own `[{path: "$", rule: "too_large"}]` for that argument.
    Core,
    /// `InvalidEnvironment`.
    Environment,
    /// `InvalidViewer`.
    Viewer,
    /// `InvalidDate`.
    Date,
    /// `InvalidWire` for this argument.
    Wire,
    /// `TooLarge` for this argument (a list).
    List,
    /// `UnknownEntry` (`oversized`'s own arguments).
    Entry,
}

type Cap = (&'static str, &'static str, usize, Over);

const CAPS: [Cap; 15] = [
    ("check_config", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "check_config",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("themes", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "themes",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("lessons", "viewer", VIEWER_BYTES, Over::Viewer),
    ("lessons", "ids", IDS_BYTES, Over::List),
    ("lessons", "records", RECORDS_BYTES, Over::List),
    ("lessons", "today", DAY_BYTES, Over::Date),
    (
        "lessons",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("lookup", "viewer", VIEWER_BYTES, Over::Viewer),
    ("lookup", "id", ID_CHARS, Over::Wire),
    ("lookup", "records", RECORDS_BYTES, Over::List),
    (
        "lookup",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("oversized", "entry", NAME_BYTES, Over::Entry),
    ("oversized", "argument", NAME_BYTES, Over::Entry),
];

/// The longest entry point or argument name, `oversized`'s own cap.
const NAME_BYTES: usize = "check_config".len();

const _: () = {
    let mut i = 0;
    while i < CAPS.len() {
        assert!(CAPS[i].0.len() <= NAME_BYTES && CAPS[i].1.len() <= NAME_BYTES);
        i += 1;
    }
};

fn find(entry: &str, argument: &str) -> Option<&'static Cap> {
    CAPS.iter()
        .find(|(e, a, _, _)| *e == entry && *a == argument)
}

fn refusal(&(_, argument, _, over): &Cap) -> BindingError {
    match over {
        Over::Core => BindingError::rule(argument, Rule::TooLarge),
        Over::Environment => BindingError::InvalidEnvironment,
        Over::Viewer => BindingError::InvalidViewer,
        Over::Date => BindingError::InvalidDate,
        Over::Wire => invalid_wire(argument),
        Over::List => too_large(argument),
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
    for (e, a, n, _) in CAPS.iter() {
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
