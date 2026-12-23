//! The cap on every string an entry point copies in, and `limits()` and
//! `oversized()`, which give them to TypeScript so it refuses an oversized
//! input before copying it into WASM, with Rust's own answer.
//!
//! Text the core reads has the core's own cap (`limits::MAX_*_BYTES`, and
//! `MAX_ID_CHARS` for a Category id). A stored value has the core's stored
//! caps, and a verified claim the core's `MAX_CLAIM_BYTES`. A sender, a
//! Message reference and a nonce are formats rather than limits: the
//! longest sender wire, the reference's and the nonce's one length. Every argument is held to its cap before any is read, in
//! argument order, so an answer never depends on whether TypeScript or Rust
//! saw the size first.

use std::collections::BTreeMap;

use antiphon_core::ClaimRefusal;
use antiphon_core::Rule;
use antiphon_core::limits::{
    MAX_CHANGE_BYTES, MAX_CLAIM_BYTES, MAX_CONFIG_BYTES, MAX_ID_CHARS, MAX_MESSAGE_BYTES,
    MAX_STORED_CORRECTION_BYTES, MAX_STORED_MESSAGE_BYTES, MAX_STORED_TRIAGE_BYTES,
    MAX_SUGGESTION_BYTES, MAX_VOCABULARY_BYTES,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, invalid_wire, plain, stored_invalid};

/// A SubjectId or chat session: 43 characters of unpadded base64url.
const ID_43: usize = 43;

/// The longest sender wire: `{"verified":"<43>"}`.
const SENDER_BYTES: usize = r#"{"verified":""}"#.len() + ID_43;

/// A Message reference: `AN-` and 13 Crockford characters.
const REFERENCE_CHARS: usize = 16;

/// The model's answer as the Worker wraps it: `{"output": ...}` with the
/// output JSON-escaped. Its reason: an output at the core's cap
/// (`MAX_SUGGESTION_BYTES`, `limits().model_output`) must fit however JSON
/// escapes it, at most six bytes (`\u0001`) per byte. A longer output is
/// never copied in: the Worker sends `{"too_large": true}`.
const MODEL_BYTES: usize = r#"{"output":""}"#.len() + 6 * MAX_SUGGESTION_BYTES;

/// The facts wire: `{"standing":"first_time","today":<u32>}`.
const FACTS_BYTES: usize = 64;

/// A flood state: `{"on":false,"alert_sent":false}`.
const FLOOD_BYTES: usize = 64;

/// A notification state: the flood state, what was already planned (a
/// Digest minute) and a count.
const STATE_BYTES: usize = 192;

/// The longest Mark: `blocked`.
const MARK_CHARS: usize = "blocked".len();

/// A nonce: 16 bytes in lower-case hex.
const NONCE_CHARS: usize = 32;

/// What an argument over its cap answers.
#[derive(Clone, Copy)]
enum Over {
    /// The core's own `[{path: "$", rule: "too_large"}]` for that argument.
    Core,
    /// `InvalidSender`.
    Sender,
    /// `InvalidReference`.
    Reference,
    /// `StoredInvalid` for this argument.
    Stored,
    /// `ClaimRefused` as `malformed`.
    Claim,
    /// `InvalidNonce`.
    Nonce,
    /// `InvalidWire` for this argument.
    Wire,
    /// `UnknownEntry` (`oversized`'s own arguments).
    Entry,
}

type Cap = (&'static str, &'static str, usize, Over);

const CAPS: [Cap; 63] = [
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
    (
        "public_changes",
        "previous",
        MAX_VOCABULARY_BYTES,
        Over::Stored,
    ),
    (
        "public_changes",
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
    (
        "confirm_request",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    ("confirm_request", "message", MAX_MESSAGE_BYTES, Over::Core),
    ("confirm_request", "sender", SENDER_BYTES, Over::Sender),
    ("confirm_request", "nonce", NONCE_CHARS, Over::Nonce),
    (
        "accept_confirmed",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    (
        "accept_confirmed",
        "verified_claim",
        MAX_CLAIM_BYTES,
        Over::Claim,
    ),
    ("accept_confirmed", "message", MAX_MESSAGE_BYTES, Over::Core),
    ("accept_confirmed", "reply", MAX_MESSAGE_BYTES, Over::Core),
    ("accept_confirmed", "sender", SENDER_BYTES, Over::Sender),
    (
        "my_message",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    ("my_message", "caller", SENDER_BYTES, Over::Sender),
    (
        "retention",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    ("retention", "triage", MAX_STORED_TRIAGE_BYTES, Over::Stored),
    (
        "triage_schema",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    ("triage", "vocabulary", MAX_VOCABULARY_BYTES, Over::Core),
    ("triage", "stored", MAX_STORED_MESSAGE_BYTES, Over::Stored),
    ("triage", "model", MODEL_BYTES, Over::Wire),
    ("triage", "facts", FACTS_BYTES, Over::Wire),
    ("triage", "policy", MAX_CONFIG_BYTES, Over::Core),
    ("flood_step", "state", FLOOD_BYTES, Over::Wire),
    ("flood_step", "notify", MAX_CONFIG_BYTES, Over::Core),
    ("notify", "vocabulary", MAX_VOCABULARY_BYTES, Over::Core),
    ("notify", "stored", MAX_STORED_MESSAGE_BYTES, Over::Stored),
    ("notify", "triage", MAX_STORED_TRIAGE_BYTES, Over::Stored),
    ("notify", "reference", REFERENCE_CHARS, Over::Reference),
    ("notify", "state", STATE_BYTES, Over::Wire),
    ("notify", "notify", MAX_CONFIG_BYTES, Over::Core),
    (
        "owner_email",
        "vocabulary",
        MAX_VOCABULARY_BYTES,
        Over::Core,
    ),
    (
        "owner_email",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    (
        "owner_email",
        "triage",
        MAX_STORED_TRIAGE_BYTES,
        Over::Stored,
    ),
    ("owner_email", "reference", REFERENCE_CHARS, Over::Reference),
    (
        "check_policy_config",
        "policy",
        MAX_CONFIG_BYTES,
        Over::Core,
    ),
    (
        "check_notify_config",
        "notify",
        MAX_CONFIG_BYTES,
        Over::Core,
    ),
    ("correct", "vocabulary", MAX_VOCABULARY_BYTES, Over::Core),
    ("correct", "stored", MAX_STORED_MESSAGE_BYTES, Over::Stored),
    (
        "correct",
        "previous",
        MAX_STORED_CORRECTION_BYTES,
        Over::Stored,
    ),
    ("correct", "change", MAX_CHANGE_BYTES, Over::Core),
    (
        "in_effect",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    ("in_effect", "triage", MAX_STORED_TRIAGE_BYTES, Over::Stored),
    (
        "in_effect",
        "correction",
        MAX_STORED_CORRECTION_BYTES,
        Over::Stored,
    ),
    ("owner_view", "vocabulary", MAX_VOCABULARY_BYTES, Over::Core),
    (
        "inbox_entry",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    (
        "inbox_entry",
        "triage",
        MAX_STORED_TRIAGE_BYTES,
        Over::Stored,
    ),
    (
        "inbox_entry",
        "correction",
        MAX_STORED_CORRECTION_BYTES,
        Over::Stored,
    ),
    (
        "owner_view",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    (
        "owner_view",
        "triage",
        MAX_STORED_TRIAGE_BYTES,
        Over::Stored,
    ),
    (
        "owner_view",
        "correction",
        MAX_STORED_CORRECTION_BYTES,
        Over::Stored,
    ),
    ("standing", "mark", MARK_CHARS, Over::Wire),
    (
        "marked_sender",
        "stored",
        MAX_STORED_MESSAGE_BYTES,
        Over::Stored,
    ),
    ("oversized", "entry", NAME_BYTES, Over::Entry),
    ("oversized", "argument", NAME_BYTES, Over::Entry),
];

/// The longest entry point or argument name, `oversized`'s own cap.
const NAME_BYTES: usize = "check_notify_config".len();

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
        Over::Sender => BindingError::InvalidSender,
        Over::Reference => BindingError::InvalidReference,
        Over::Stored => stored_invalid(argument),
        Over::Claim => BindingError::ClaimRefused {
            why: ClaimRefusal::Malformed,
        },
        Over::Nonce => BindingError::InvalidNonce,
        Over::Wire => invalid_wire(argument),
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
    /// The most UTF-8 bytes of model output the Worker copies into
    /// `triage`'s model wire; for a longer output it sends
    /// `{"too_large": true}` instead.
    pub model_output: usize,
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
    plain(&Limits {
        bytes,
        model_output: MAX_SUGGESTION_BYTES,
    })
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
