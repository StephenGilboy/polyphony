//! Repertoire for Workers (REP-0002, D-24, D-30): `repertoire-core`'s rules
//! in one WASM build, so no Library rule is written in TypeScript. The
//! Worker only reads, calls these and writes.
//!
//! Every entry point takes text and answers with one JSON envelope:
//! `{"ok": true, "value": ...}` or `{"ok": false, "error": {"type": ...,
//! "detail": ...}}`, the error being [`BindingError`]. Nothing panics on any
//! input. The envelope is a typed `Serialize` value, never spliced text, and
//! serde_json's `raw_value` is never used (RUSTSEC-2026-0649).
//!
//! - **Input goes in as text.** The config reaches the core's own strict
//!   reader as the bytes the Worker was given, so a duplicate key, `-0` or
//!   `1e3` is refused, never rewritten. No checked value is built in
//!   TypeScript.
//! - **Errors name nothing from the input.** `Refused` carries the core's
//!   paths and rules, which never hold a sample.
//! - **The environment is the Worker's own** (D-349): `local`, `staging`
//!   or `production`, as the word itself, from the Worker's deploy
//!   variable, never a caller's value. A synthetic value is refused in
//!   production.
//! - **Stored values come back only through the core's readers**: a
//!   JSON array of the exact bytes the core wrote, each read strictly. The
//!   viewer is the one trust-bearing value the Worker builds
//!   ([`ViewerWire`]).
//! - **Every string has a cap** ([`limits`]), checked here before anything
//!   else and, before copying, in TypeScript, which asks [`oversized`] for
//!   the answer.
//!
//! Each `#[wasm_bindgen]` item is a one-line adapter over a pure function
//! that returns a `Result`; `exports.txt` lists them all.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod caps;
mod config;
mod curation;
mod envelope;
mod proposals;
mod reading;
mod shelves;
mod wire;

pub use caps::{Limits, limits, oversized};
pub use config::ThemesAnswer;
pub use curation::{Approval, Published, WithdrawnRecord};
pub use envelope::BindingError;
pub use proposals::{MyProposal, ProposalSummary, Proposed};
pub use reading::{FramedLookup, LessonsAnswer, MAX_RECORDS_PER_CALL, SearchWordsAnswer};
pub use shelves::{AddedSketch, SketchesAnswer};
pub use wire::{
    CallerWire, ContextWire, EnvironmentWire, MAX_CALLER_OWNER_CHARS, MAX_CONTEXT_CLIENT_ID_CHARS,
    MAX_CONTEXT_CLIENT_NAME_CHARS, MAX_TOOL_NAMES, MAX_VIEWER_GROUPS, NoFields, ViewerWire,
    VisitorWire,
};

use envelope::answer;
use wasm_bindgen::prelude::wasm_bindgen;

/// Checks the Owner's Library config for `environment`: the checked
/// `RepertoireConfig`, or every problem. A synthetic config is refused in
/// production.
#[wasm_bindgen]
pub fn check_config(config: &str, environment: &str) -> String {
    answer(config::check_config(config, environment))
}

/// The configured Theme vocabulary, in the config's order ([`ThemesAnswer`]),
/// for `repertoire.themes`. Refused as [`check_config`] refuses.
#[wasm_bindgen]
pub fn themes(config: &str, environment: &str) -> String {
    answer(config::themes(config, environment))
}

/// The Lessons `ids` as `viewer` may see them, in that order, and their
/// framed text ([`LessonsAnswer`]). `records` holds the stored Lessons and
/// those linked to or from them; a hidden or missing id is left out of
/// both. `today` (`YYYY-MM-DD`) gives each Lesson's age.
#[wasm_bindgen]
pub fn lessons(viewer: &str, ids: &str, records: &str, today: &str, environment: &str) -> String {
    answer(reading::lessons(viewer, ids, records, today, environment))
}

/// Lesson `id` as `viewer` may see it (`Lookup`): `not_found` for a hidden
/// Lesson exactly as for a missing one.
#[wasm_bindgen]
pub fn lookup(viewer: &str, id: &str, records: &str, environment: &str) -> String {
    answer(reading::lookup(viewer, id, records, environment))
}

/// The FTS5 MATCH string for a search's words: `SearchWordsAnswer`, or
/// `Refused` naming `words` (REP-0003).
#[wasm_bindgen]
pub fn search_words(words: &str) -> String {
    answer(reading::search_words(words))
}

/// What one stored Record puts in the Library's tables: `IndexRow`
/// (REP-0003).
#[wasm_bindgen]
pub fn index_row(record: &str, environment: &str) -> String {
    answer(reading::index_row(record, environment))
}

/// Which full-text table and Audiences the caller's search may look at:
/// `SearchScope` (REP-0003).
#[wasm_bindgen]
pub fn search_scope(caller: &str) -> String {
    answer(reading::search_scope(caller))
}

/// The Lessons `ids` as the caller may see them, framed with the content
/// licence: `LessonsAnswer` (REP-0003).
#[wasm_bindgen]
pub fn framed_lessons(
    config: &str,
    caller: &str,
    ids: &str,
    records: &str,
    today: &str,
    environment: &str,
) -> String {
    answer(reading::framed_lessons(
        config,
        caller,
        ids,
        records,
        today,
        environment,
    ))
}

/// Lesson `id` as the caller may see it, framed with the content licence,
/// or `not_found`: `FramedLookup` (REP-0003).
#[wasm_bindgen]
pub fn framed_lookup(
    config: &str,
    caller: &str,
    id: &str,
    records: &str,
    today: &str,
    environment: &str,
) -> String {
    answer(reading::framed_lookup(
        config,
        caller,
        id,
        records,
        today,
        environment,
    ))
}

/// Checks an agent's Sketch `draft` against `config` (both nets, D-346,
/// D-347) and makes it with the id from `context`'s random bits, today's
/// date and the label of the client that wrote it ([`AddedSketch`]): the
/// bytes to store, exactly, and its reference. `context` is a
/// [`ContextWire`]. A synthetic config or draft is refused in production.
#[wasm_bindgen]
pub fn add_sketch(config: &str, draft: &str, context: &str) -> String {
    answer(shelves::add_sketch(config, draft, context))
}

/// Stored Sketches as readers see them, and their framed text
/// ([`SketchesAnswer`]): `SKETCH_FRAMING` first, each naming the client
/// that wrote it. No Sketches: the framing alone.
#[wasm_bindgen]
pub fn sketches(sketches: &str, environment: &str) -> String {
    answer(shelves::sketches(sketches, environment))
}

/// Whether a Sketch last read on `last_read` has expired by `today`
/// (`YYYY-MM-DD` each): unread for more than the config's
/// `shelf_expiry_days` (D-348).
#[wasm_bindgen]
pub fn sketch_expired(last_read: &str, today: &str, config: &str, environment: &str) -> String {
    answer(shelves::sketch_expired(
        last_read,
        today,
        config,
        environment,
    ))
}

/// Checks an agent's `proposal` against `config` (both nets, D-347) and
/// stores it with the reference from `context`'s random bits, today's date
/// and the label of the client that proposed it ([`Proposed`]): the bytes
/// to store, exactly, its reference and the core's security-change flag
/// over `records` (the stored Lessons it links to). `context` is a
/// [`ContextWire`]. A synthetic config or Proposal is refused in
/// production.
#[wasm_bindgen]
pub fn propose(config: &str, proposal: &str, records: &str, context: &str) -> String {
    answer(proposals::propose(config, proposal, records, context))
}

/// A stored Proposal as the proposer's own list shows it ([`MyProposal`]):
/// reference, title and day. `stored` is the exact bytes [`propose`] gave.
#[wasm_bindgen]
pub fn my_proposal(stored: &str, environment: &str) -> String {
    answer(proposals::my_proposal(stored, environment))
}

/// A stored Proposal as the Owner's list shows it ([`ProposalSummary`]):
/// no title, text or review note. The security-change flag is recomputed
/// from `config` and `records` at this call.
#[wasm_bindgen]
pub fn proposal_summary(config: &str, stored: &str, records: &str, environment: &str) -> String {
    answer(proposals::proposal_summary(
        config,
        stored,
        records,
        environment,
    ))
}

/// A stored Proposal in full, for the Owner's app-only view
/// (`StoredProposal`): reference, client, day and every field the agent
/// wrote, review note included. Never for a model's context.
#[wasm_bindgen]
pub fn proposal_view(stored: &str, environment: &str) -> String {
    answer(curation::proposal_view(stored, environment))
}

/// What the Owner confirms at Approval ([`Approval`]): the stored
/// Proposal's text under `audience` (`public`, `owner`, `group:G-…`,
/// `person:G-…`), its hash, and the core's security-change flag over
/// `config` and `records` at this call.
#[wasm_bindgen]
pub fn approval(
    config: &str,
    stored: &str,
    audience: &str,
    records: &str,
    environment: &str,
) -> String {
    answer(curation::approval(
        config,
        stored,
        audience,
        records,
        environment,
    ))
}

/// Publishes a stored Proposal under `audience` if `confirmed` is the hash
/// of exactly that text ([`Published`]): the Record's bytes to store and
/// its id, from `context`'s random bits, dated `context`'s day. The core
/// recomputes the security-change flag over `config` and `records`; when
/// it is set and `security_confirmed` isn't `true`, nothing is published
/// (`security_unconfirmed`). `security_confirmed` is `true` or `false`.
#[wasm_bindgen]
pub fn publish(
    config: &str,
    stored: &str,
    audience: &str,
    confirmed: &str,
    records: &str,
    security_confirmed: &str,
    context: &str,
) -> String {
    answer(curation::publish(
        config,
        stored,
        audience,
        confirmed,
        records,
        security_confirmed,
        context,
    ))
}

/// Withdraws a stored published Lesson ([`WithdrawnRecord`]): the
/// tombstone's bytes to store in its place, the text gone (D-344).
/// `reason` is `privacy`, `harmful`, `mistaken` or `duplicate`; `today`
/// is `YYYY-MM-DD`. An already withdrawn Lesson is `AlreadyWithdrawn`.
#[wasm_bindgen]
pub fn withdraw(stored_record: &str, reason: &str, today: &str, environment: &str) -> String {
    answer(curation::withdraw(
        stored_record,
        reason,
        today,
        environment,
    ))
}
