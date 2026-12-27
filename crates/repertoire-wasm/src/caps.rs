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
use repertoire_core::limits::{
    MAX_AGENT_TEXTS, MAX_APPLIES_WHEN_CHARS, MAX_CONFIG_BYTES, MAX_EVIDENCE, MAX_FORM_PROPOSALS,
    MAX_HOST_BYTES, MAX_IMPORT_BATCH, MAX_LIKELY_DUPLICATES, MAX_PROPOSAL_BYTES, MAX_RECORD_BYTES,
    MAX_SEARCH_CHARS, MAX_SKETCH_INPUT_BYTES, MAX_SOURCE_LABEL_CHARS, MAX_STORED_PROPOSAL_BYTES,
    MAX_STORED_SKETCH_BYTES, MAX_THEME_CHARS, MAX_THEMES, MAX_TITLE_CHARS, MAX_USED_LABELS,
    MAX_USED_SITES, MAX_USED_THEMES, MAX_WHAT_WE_LEARNED_CHARS,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, invalid_wire, plain, too_large};
use crate::reading::MAX_RECORDS_PER_CALL;
use crate::wire::{
    ID_CHARS, MAX_CALLER_OWNER_CHARS, MAX_CONTEXT_CLIENT_ID_CHARS, MAX_CONTEXT_CLIENT_NAME_CHARS,
    MAX_TOOL_NAMES, MAX_VIEWER_GROUPS, RANDOM_CHARS,
};

/// The longest environment word, `production`.
const ENVIRONMENT_BYTES: usize = "production".len();

/// The longest viewer wire: a Visitor with every Group, each a quoted id
/// and a comma.
const VIEWER_BYTES: usize =
    r#"{"visitor":{"groups":[]}}"#.len() + MAX_VIEWER_GROUPS * (ID_CHARS + 3);

/// The longest caller wire: a SubjectId (43 characters, none escaped),
/// the Owner value with every character escaped, and every Group.
const CALLER_BYTES: usize = r#"{"subject":"","owner":"","groups":[]}"#.len()
    + 43
    + MAX_CALLER_OWNER_CHARS * ESCAPED
    + MAX_VIEWER_GROUPS * (ID_CHARS + 3);

/// The longest search, in UTF-8 bytes: four per character.
const SEARCH_BYTES: usize = 4 * MAX_SEARCH_CHARS;

/// A list of Lesson ids: each quoted, with a comma and a space.
const IDS_BYTES: usize = 2 + MAX_RECORDS_PER_CALL * (ID_CHARS + 4);

/// A list of stored Records, each a JSON string of the bytes the core
/// wrote: escaping at most doubles a byte (`"` and `\` are the only ones
/// it touches; the core already escapes control characters), plus quotes,
/// a comma and a space.
const RECORDS_BYTES: usize = 2 + MAX_RECORDS_PER_CALL * (2 * MAX_RECORD_BYTES + 4);

/// A day, `YYYY-MM-DD`.
const DAY_BYTES: usize = "YYYY-MM-DD".len();

/// A list of stored Sketches, as [`RECORDS_BYTES`] for Records.
const SKETCHES_BYTES: usize = 2 + MAX_RECORDS_PER_CALL * (2 * MAX_STORED_SKETCH_BYTES + 4);

/// The longest Tool name, `<motif>.<tool>` (Counterpoint's `ToolName`).
const TOOL_NAME_CHARS: usize = 65;

/// A JSON string escape can take a character to 12 bytes (a `\u` pair for
/// a character outside the BMP), the core's own bound.
const ESCAPED: usize = 12;

/// The longest context: the keys, every Tool name quoted with a comma,
/// the client name and id with every character escaped, the random bits,
/// the day and the longest environment word. Tool names are ASCII and
/// `JSON.stringify` writes them as they are.
const CONTEXT_BYTES: usize =
    r#"{"tool_names":[],"client_name":"","client_id":"","random":"","today":"","environment":"","made_by":""}"#
        .len()
        + MAX_TOOL_NAMES * (TOOL_NAME_CHARS + 3)
        + MAX_CONTEXT_CLIENT_NAME_CHARS * ESCAPED
        + MAX_CONTEXT_CLIENT_ID_CHARS * ESCAPED
        + RANDOM_CHARS
        + DAY_BYTES
        + ENVIRONMENT_BYTES
        + MADE_BY_BYTES;

/// The longest word for which Tool made a Proposal, `propose`.
const MADE_BY_BYTES: usize = "propose".len();

/// The longest Audience word, `person:` and a Group id.
const AUDIENCE_BYTES: usize = "person:".len() + ID_CHARS;

/// A SHA-256 digest, 64 lower-case hex characters.
const HASH_BYTES: usize = 64;

/// What the Owner confirmed, as [`ConfirmedWire`](crate::ConfirmedWire).
const CONFIRMED_BYTES: usize = r#"{"hash": "", "security": false, "source": false, "sites": []}"#
    .len()
    + HASH_BYTES
    + CONFIRMED_SITES_BYTES;

/// The sites whose boxes were ticked, each an object with a comma and a space.
const CONFIRMED_SITES_BYTES: usize =
    MAX_EVIDENCE * (r#"{"site": "", "kind": "not_public"}, "#.len() + MAX_HOST_BYTES);

/// What the Owner confirmed when widening, as
/// [`WideningWire`](crate::WideningWire).
const WIDENING_BYTES: usize =
    r#"{"hash": "", "sites": []}"#.len() + HASH_BYTES + CONFIRMED_SITES_BYTES;

/// The longest Withdrawal reason, `duplicate`.
const REASON_BYTES: usize = "duplicate".len();

/// The longest decline reason, `not_shareable`.
const DECLINE_REASON_BYTES: usize = "not_shareable".len();

/// The stored Records of the closest Lessons, as [`RECORDS_BYTES`], three
/// at most.
const DUPLICATES_BYTES: usize = 2 + MAX_LIKELY_DUPLICATES * (2 * MAX_RECORD_BYTES + 4);

/// The Themes in use: each quoted, with a comma and a space.
const USED_THEMES_BYTES: usize = 2 + MAX_USED_THEMES * (MAX_THEME_CHARS + 4);

/// The Source labels in use: each quoted, every character escaped, with a
/// comma and a space.
const USED_LABELS_BYTES: usize = 2 + MAX_USED_LABELS * (MAX_SOURCE_LABEL_CHARS * ESCAPED + 4);

/// The Evidence sites in use: each quoted, with a comma and a space.
const USED_SITES_BYTES: usize = 2 + MAX_USED_SITES * (MAX_HOST_BYTES + 4);

/// Themes, Source labels and sites in use, as
/// [`InUseWire`](crate::InUseWire).
const IN_USE_BYTES: usize = r#"{"themes": , "labels": , "sites": }"#.len()
    + USED_THEMES_BYTES
    + USED_LABELS_BYTES
    + USED_SITES_BYTES;

/// Source labels and sites in use and public ones, as
/// [`LabelsWire`](crate::LabelsWire).
const LABELS_BYTES: usize = r#"{"used": , "public": , "used_sites": , "public_sites": }"#.len()
    + 2 * USED_LABELS_BYTES
    + 2 * USED_SITES_BYTES;

/// The most Proposals one is compared with: the largest import batch, which
/// is more than a list page holds.
pub(crate) const MAX_BESIDE: usize = MAX_IMPORT_BATCH;

/// The Proposals beside one: each its quoted reference (as long as a Lesson
/// id), its quoted Themes and its Source label, two pairs of brackets, commas
/// and spaces.
const BESIDE_BYTES: usize = 2 + MAX_BESIDE
    * (ID_CHARS
        + 4
        + MAX_THEMES * (MAX_THEME_CHARS + 4)
        + MAX_SOURCE_LABEL_CHARS * ESCAPED
        + 4
        + 6);

/// A list of stored Proposals for one form, as [`RECORDS_BYTES`] for
/// Records, at most [`MAX_FORM_PROPOSALS`].
const FORM_PROPOSALS_BYTES: usize = 2 + MAX_FORM_PROPOSALS * (2 * MAX_STORED_PROPOSAL_BYTES + 4);

/// The Proposals of one import, stored, as [`RECORDS_BYTES`] for Records.
const IMPORTED_BYTES: usize = 2 + MAX_IMPORT_BATCH * (2 * MAX_STORED_PROPOSAL_BYTES + 4);

/// The agents' Proposals an import is compared with: for each its quoted
/// reference and its three texts, every character escaped, with brackets,
/// quotes, commas and spaces.
const AGENTS_BYTES: usize = 2 + MAX_AGENT_TEXTS
    * (ID_CHARS
        + (MAX_TITLE_CHARS + MAX_WHAT_WE_LEARNED_CHARS + MAX_APPLIES_WHEN_CHARS) * ESCAPED
        + 4 * 4
        + 4);

/// Where a Proposal came from, as [`OriginWire`](crate::OriginWire).
const ORIGIN_BYTES: usize = r#"{"made_by": "", "agents": }"#.len() + MADE_BY_BYTES + AGENTS_BYTES;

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
    /// `StoredInvalid` for this argument, with no index (one stored value).
    Stored,
    /// The core's `invalid_audience` for this argument (a word, not text).
    Audience,
    /// `UnknownEntry` (`oversized`'s own arguments).
    Entry,
}

type Cap = (&'static str, &'static str, usize, Over);

const CAPS: [Cap; 105] = [
    ("check_config", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "check_config",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("themes", "config", MAX_CONFIG_BYTES, Over::Core),
    ("themes", "used", USED_THEMES_BYTES, Over::List),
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
    ("add_sketch", "config", MAX_CONFIG_BYTES, Over::Core),
    ("add_sketch", "draft", MAX_SKETCH_INPUT_BYTES, Over::Core),
    ("add_sketch", "context", CONTEXT_BYTES, Over::Wire),
    ("sketches", "sketches", SKETCHES_BYTES, Over::List),
    (
        "sketches",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("sketch_expired", "last_read", DAY_BYTES, Over::Date),
    ("sketch_expired", "today", DAY_BYTES, Over::Date),
    ("propose", "config", MAX_CONFIG_BYTES, Over::Core),
    ("propose", "proposal", MAX_PROPOSAL_BYTES, Over::Core),
    ("propose", "records", RECORDS_BYTES, Over::List),
    ("propose", "used", IN_USE_BYTES, Over::List),
    ("propose", "context", CONTEXT_BYTES, Over::Wire),
    ("my_proposal", "config", MAX_CONFIG_BYTES, Over::Core),
    ("my_proposal", "used", IN_USE_BYTES, Over::List),
    (
        "my_proposal",
        "stored",
        MAX_STORED_PROPOSAL_BYTES,
        Over::Stored,
    ),
    (
        "my_proposal",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("close_to_agents", "proposals", IMPORTED_BYTES, Over::List),
    ("close_to_agents", "agents", AGENTS_BYTES, Over::List),
    (
        "close_to_agents",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("proposal_summary", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "proposal_summary",
        "stored",
        MAX_STORED_PROPOSAL_BYTES,
        Over::Stored,
    ),
    ("proposal_summary", "records", RECORDS_BYTES, Over::List),
    (
        "proposal_summary",
        "duplicates",
        DUPLICATES_BYTES,
        Over::List,
    ),
    ("proposal_summary", "used", IN_USE_BYTES, Over::List),
    ("proposal_summary", "beside", BESIDE_BYTES, Over::List),
    (
        "proposal_summary",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    (
        "proposal_view",
        "stored",
        MAX_STORED_PROPOSAL_BYTES,
        Over::Stored,
    ),
    (
        "proposal_view",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("approval", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "approval",
        "stored",
        MAX_STORED_PROPOSAL_BYTES,
        Over::Stored,
    ),
    ("approval", "audience", AUDIENCE_BYTES, Over::Audience),
    ("approval", "records", RECORDS_BYTES, Over::List),
    ("approval", "labels", LABELS_BYTES, Over::List),
    (
        "approval",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("publish", "config", MAX_CONFIG_BYTES, Over::Core),
    ("publish", "stored", MAX_STORED_PROPOSAL_BYTES, Over::Stored),
    ("publish", "audience", AUDIENCE_BYTES, Over::Audience),
    ("publish", "confirmed", CONFIRMED_BYTES, Over::Wire),
    ("publish", "records", RECORDS_BYTES, Over::List),
    ("publish", "labels", LABELS_BYTES, Over::List),
    ("publish", "context", CONTEXT_BYTES, Over::Wire),
    ("withdraw", "stored_record", MAX_RECORD_BYTES, Over::Stored),
    ("withdraw", "reason", REASON_BYTES, Over::Wire),
    ("withdraw", "today", DAY_BYTES, Over::Date),
    (
        "withdraw",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("search_words", "words", SEARCH_BYTES, Over::Core),
    ("index_row", "record", MAX_RECORD_BYTES, Over::Stored),
    (
        "index_row",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("search_scope", "caller", CALLER_BYTES, Over::Viewer),
    ("framed_lessons", "config", MAX_CONFIG_BYTES, Over::Core),
    ("framed_lessons", "caller", CALLER_BYTES, Over::Viewer),
    ("framed_lessons", "ids", IDS_BYTES, Over::List),
    ("framed_lessons", "records", RECORDS_BYTES, Over::List),
    ("framed_lessons", "today", DAY_BYTES, Over::Date),
    (
        "framed_lessons",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("framed_lookup", "config", MAX_CONFIG_BYTES, Over::Core),
    ("framed_lookup", "caller", CALLER_BYTES, Over::Viewer),
    ("framed_lookup", "id", ID_CHARS, Over::Wire),
    ("framed_lookup", "records", RECORDS_BYTES, Over::List),
    ("framed_lookup", "today", DAY_BYTES, Over::Date),
    (
        "framed_lookup",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    (
        "duplicate_words",
        "stored",
        MAX_STORED_PROPOSAL_BYTES,
        Over::Stored,
    ),
    (
        "duplicate_words",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("framed_proposal", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "framed_proposal",
        "stored",
        MAX_STORED_PROPOSAL_BYTES,
        Over::Stored,
    ),
    ("framed_proposal", "records", RECORDS_BYTES, Over::List),
    ("framed_proposal", "used", IN_USE_BYTES, Over::List),
    (
        "framed_proposal",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("decline", "stored", MAX_STORED_PROPOSAL_BYTES, Over::Stored),
    ("decline", "reason", DECLINE_REASON_BYTES, Over::Wire),
    (
        "decline",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("approval_form", "config", MAX_CONFIG_BYTES, Over::Core),
    (
        "approval_form",
        "proposals",
        FORM_PROPOSALS_BYTES,
        Over::List,
    ),
    ("approval_form", "records", RECORDS_BYTES, Over::List),
    ("approval_form", "used", IN_USE_BYTES, Over::List),
    ("approval_form", "public", IN_USE_BYTES, Over::List),
    ("approval_form", "origin", ORIGIN_BYTES, Over::List),
    (
        "approval_form",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("audience_change", "config", MAX_CONFIG_BYTES, Over::Core),
    ("audience_change", "record", MAX_RECORD_BYTES, Over::Stored),
    (
        "audience_change",
        "audience",
        AUDIENCE_BYTES,
        Over::Audience,
    ),
    ("audience_change", "public", IN_USE_BYTES, Over::List),
    (
        "audience_change",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("rewiden", "config", MAX_CONFIG_BYTES, Over::Core),
    ("rewiden", "record", MAX_RECORD_BYTES, Over::Stored),
    ("rewiden", "audience", AUDIENCE_BYTES, Over::Audience),
    ("rewiden", "confirmed", WIDENING_BYTES, Over::Wire),
    ("rewiden", "public", IN_USE_BYTES, Over::List),
    (
        "rewiden",
        "environment",
        ENVIRONMENT_BYTES,
        Over::Environment,
    ),
    ("oversized", "entry", NAME_BYTES, Over::Entry),
    ("oversized", "argument", NAME_BYTES, Over::Entry),
];

/// The longest entry point or argument name, `oversized`'s own cap.
const NAME_BYTES: usize = "proposal_summary".len();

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
        Over::Stored => BindingError::StoredInvalid {
            argument: argument.to_owned(),
            index: None,
        },
        Over::Audience => BindingError::rule(argument, Rule::InvalidAudience),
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
