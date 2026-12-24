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

mod after_send;
mod caps;
mod envelope;
mod owner;
mod send;
mod triage;
mod wire;

pub use after_send::{ConfirmRequest, MyMessage};
pub use caps::{Limits, limits, oversized};
pub use envelope::BindingError;
pub use owner::{Corrected, PublicChanges};
pub use send::Accepted;
pub use triage::{
    FactsWire, FloodWire, ModelWire, NotifyAnswer, PlannedWire, StandingWire, StateWire,
    TriageAnswer,
};
pub use wire::SenderWire;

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

/// Checks a new Vocabulary and says what it makes public over the one before
/// it, if any, and each form's revision ([`PublicChanges`]).
#[wasm_bindgen]
pub fn public_changes(previous: Option<String>, vocabulary: &str) -> String {
    answer(owner::public_changes(previous.as_deref(), vocabulary))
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

/// A claim to sign and the prefilled form for confirming a Message
/// ([`ConfirmRequest`]). The Worker draws `nonce` (16 random bytes, hex).
#[wasm_bindgen]
pub fn confirm_request(
    vocabulary: &str,
    message: &str,
    sender: &str,
    nonce: &str,
    now: f64,
    lifetime: f64,
) -> String {
    answer(after_send::confirm_request(
        vocabulary, message, sender, nonce, now, lifetime,
    ))
}

/// Checks a verified claim against the retried call and stores the reply, Confirmed ([`Accepted`]).
#[wasm_bindgen]
pub fn accept_confirmed(
    vocabulary: &str,
    verified_claim: &str,
    message: &str,
    reply: &str,
    sender: &str,
    now: f64,
    nonce_used: bool,
) -> String {
    answer(after_send::accept_confirmed(
        vocabulary,
        verified_claim,
        message,
        reply,
        sender,
        now,
        nonce_used,
    ))
}

/// The sender's own view of their Stored Message ([`MyMessage`]), or `NotYours`.
#[wasm_bindgen]
pub fn my_message(stored: &str, caller: &str) -> String {
    answer(after_send::my_message(stored, caller))
}

/// The minutes before which a Message is due on `today`, for SQL (`RetentionCutoffs`).
#[wasm_bindgen]
pub fn retention_cutoffs(today: f64) -> String {
    answer(after_send::retention_cutoffs(today))
}

/// The day a Message is due to be deleted (`Day`), from its minutes: when it
/// arrived, was last handled, and became Spam.
#[wasm_bindgen]
pub fn deletion_day(
    arrived: f64,
    handled: Option<f64>,
    is_handled: bool,
    spam: Option<f64>,
) -> String {
    answer(after_send::deletion_day(arrived, handled, is_handled, spam))
}

/// The closed JSON Schema the Triage model is held to, over this Vocabulary.
#[wasm_bindgen]
pub fn triage_schema(vocabulary: &str) -> String {
    answer(triage::triage_schema(vocabulary))
}

/// Decides a Stored Message's Priority from the model's answer, once ([`TriageAnswer`]).
#[wasm_bindgen]
pub fn triage(vocabulary: &str, stored: &str, model: &str, facts: &str, policy: &str) -> String {
    answer(triage::triage(vocabulary, stored, model, facts, policy))
}

/// One step of flood mode for the arrivals in the window (`FloodStep`).
#[wasm_bindgen]
pub fn flood_step(state: &str, arrivals: f64, notify: &str) -> String {
    answer(triage::flood_step(state, arrivals, notify))
}

/// The notification plan for a stored record, and the email when Immediate ([`NotifyAnswer`]).
#[wasm_bindgen]
pub fn notify(
    vocabulary: &str,
    stored: &str,
    triage: &str,
    reference: &str,
    state: &str,
    notify: &str,
    now: f64,
) -> String {
    answer(triage::notify(
        vocabulary, stored, triage, reference, state, notify, now,
    ))
}

/// The Owner's email about one stored record (`OwnerEmail`), e.g. for the Digest.
#[wasm_bindgen]
pub fn owner_email(vocabulary: &str, stored: &str, triage: &str, reference: &str) -> String {
    answer(triage::owner_email(vocabulary, stored, triage, reference))
}

/// Checks the Owner's change to a Stored Message and writes the Stored correction ([`Corrected`]).
#[wasm_bindgen]
pub fn correct(vocabulary: &str, stored: &str, previous: Option<String>, change: &str) -> String {
    answer(owner::correct(
        vocabulary,
        stored,
        previous.as_deref(),
        change,
    ))
}

/// The Priority, Category and Tags a Stored Message has now, and who set each (`InEffect`).
#[wasm_bindgen]
pub fn in_effect(stored: &str, triage: Option<String>, correction: Option<String>) -> String {
    answer(owner::in_effect(
        stored,
        triage.as_deref(),
        correction.as_deref(),
    ))
}

/// A Stored Message's row in the Owner's inbox, without the request, the Answers or the Reply contact (`InboxEntry`).
#[wasm_bindgen]
pub fn inbox_entry(stored: &str, triage: Option<String>, correction: Option<String>) -> String {
    answer(owner::inbox_entry(
        stored,
        triage.as_deref(),
        correction.as_deref(),
    ))
}

/// A Stored Message in full, for the Owner (`OwnerView`). `vocabulary` is the
/// version whose form it was answered on.
#[wasm_bindgen]
pub fn owner_view(
    vocabulary: &str,
    stored: &str,
    triage: Option<String>,
    correction: Option<String>,
) -> String {
    answer(owner::owner_view(
        vocabulary,
        stored,
        triage.as_deref(),
        correction.as_deref(),
    ))
}

/// A verified sender's `Standing` from the Owner's `Mark` and their handled Messages.
#[wasm_bindgen]
pub fn standing(mark: &str, handled: bool) -> String {
    answer(owner::standing(mark, handled))
}

/// The SubjectId a Mark set through this Stored Message is kept under, or `ChatSender`.
#[wasm_bindgen]
pub fn marked_sender(stored: &str) -> String {
    answer(owner::marked_sender(stored))
}

/// Checks the priority policy config (`PolicyConfig`).
#[wasm_bindgen]
pub fn check_policy_config(policy: &str) -> String {
    answer(triage::check_policy_config(policy))
}

/// Checks the notification config (`NotifyConfig`).
#[wasm_bindgen]
pub fn check_notify_config(notify: &str) -> String {
    answer(triage::check_notify_config(notify))
}
