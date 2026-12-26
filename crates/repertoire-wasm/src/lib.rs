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
pub use curation::{
    Approval, AudienceChangeAnswer, Declined, FramedProposal, Published, Rewidened, SourceCheck,
    WithdrawnRecord,
};
pub use envelope::BindingError;
pub use proposals::{
    CloseToAgents, MyProposal, MySource, NewLabelSummary, NewSiteSummary, NewThemeSummary,
    ProposalSummary, Proposed,
};
pub use reading::{FramedLookup, LessonsAnswer, MAX_RECORDS_PER_CALL, SearchWordsAnswer};
pub use shelves::{AddedSketch, SketchesAnswer};
pub use wire::{
    AgentTextWire, CallerWire, ConfirmedWire, ContextWire, EnvironmentWire, InUseWire, LabelsWire,
    MAX_CALLER_OWNER_CHARS, MAX_CONTEXT_CLIENT_ID_CHARS, MAX_CONTEXT_CLIENT_NAME_CHARS,
    MAX_TOOL_NAMES, MAX_VIEWER_GROUPS, NoFields, OriginWire, ViewerWire, VisitorWire, WideningWire,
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

/// The known Themes ([`ThemesAnswer`]) for `repertoire.themes`: `used` (a
/// JSON array of the Themes on the published Lessons the caller may see,
/// most used first), then the config's, each once. The config is refused as
/// [`check_config`] refuses it.
#[wasm_bindgen]
pub fn themes(config: &str, used: &str, environment: &str) -> String {
    answer(config::themes(config, used, environment))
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

/// The FTS5 MATCH strings for a search's words (the core's `LessonSearch`):
/// every word, and the close match to run only when that finds nothing; or
/// `Refused` naming `words` (REP-0003, FU-894).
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
/// (`YYYY-MM-DD` each): unread for more than 180 days (D-348).
#[wasm_bindgen]
pub fn sketch_expired(last_read: &str, today: &str) -> String {
    answer(shelves::sketch_expired(last_read, today))
}

/// Checks an agent's `proposal` against `config` (both nets, D-347) and
/// stores it with the reference from `context`'s random bits, today's date
/// and the label of the client that proposed it ([`Proposed`]): the bytes
/// to store, exactly, its reference and the core's security-change flag
/// over `records` (the stored Lessons it links to). `used` is an
/// [`InUseWire`] of the Lessons the caller may see: a Source label that
/// neither it nor the config holds must fit D-450's shape and not be a
/// known one spelled another way (`UseKnownLabel`), and an Evidence link to
/// a site that neither holds must fit D-451's. `context` is a
/// [`ContextWire`], and its `made_by` says whose checks these are (D-465):
/// an agent's Proposal names no Audience but `owner`, and a private term in it
/// is told apart (`private_term`), only when nothing else is wrong. A synthetic config or Proposal is refused in
/// production.
#[wasm_bindgen]
pub fn propose(config: &str, proposal: &str, records: &str, used: &str, context: &str) -> String {
    answer(proposals::propose(config, proposal, records, used, context))
}

/// One of the agents' Proposals as their own list shows it ([`MyProposal`]):
/// reference, day and Source label, the label only when `used` (an
/// [`InUseWire`] of the Lessons the caller may see) or the config holds it.
/// Never a title or other proposed text (D-420). `stored` is the exact bytes
/// [`propose`] gave, or those [`decline`] left in their place.
#[wasm_bindgen]
pub fn my_proposal(config: &str, stored: &str, used: &str, environment: &str) -> String {
    answer(proposals::my_proposal(config, stored, used, environment))
}

/// Which agents' Proposals each of `proposals`, a JSON array of an import's
/// stored ones, is close to ([`CloseToAgents`], D-465). `agents` is a JSON
/// array of `[reference, title, What we learned, Applies when]`, the newest
/// first, at most 200.
#[wasm_bindgen]
pub fn close_to_agents(proposals: &str, agents: &str, environment: &str) -> String {
    answer(proposals::close_to_agents(proposals, agents, environment))
}

/// A stored Proposal as the Owner's list shows it ([`ProposalSummary`]):
/// no title, text or review note. The security-change flag is recomputed
/// from `config` and `records` at this call; `duplicates` is a JSON array
/// of the stored Records of up to three Lessons the Worker found with
/// [`duplicate_words`], best first, which the core splits into likely
/// duplicates and closest Lessons (FU-865). `used` is an [`InUseWire`]:
/// a Theme neither it nor the config holds is new, and only counted, with
/// the known ones close to it and the Proposals of `beside` it is new on
/// too; a new Source label likewise (D-450). `beside` is a JSON array of
/// `[reference, [theme, ...], source label]`, the others in the same import
/// batch or list page (D-401).
#[wasm_bindgen]
pub fn proposal_summary(
    config: &str,
    stored: &str,
    records: &str,
    duplicates: &str,
    used: &str,
    beside: &str,
    environment: &str,
) -> String {
    answer(proposals::proposal_summary(
        config,
        stored,
        records,
        duplicates,
        used,
        beside,
        environment,
    ))
}

/// The FTS5 MATCH string that finds the Lessons closest to a stored
/// Proposal (`SearchWordsAnswer`): words from its title and its Themes, each quoted,
/// joined by `OR`. Run it against the whole full-text table, `LIMIT 3`,
/// ordered by rank then id (REP-0005).
#[wasm_bindgen]
pub fn duplicate_words(stored: &str, environment: &str) -> String {
    answer(curation::duplicate_words(stored, environment))
}

/// A stored Proposal framed for a model ([`FramedProposal`]): the
/// Proposal framing line first, then the security-change flag over
/// `config` and `records`, the proposer's review note labelled as theirs,
/// then the proposed text as labelled data (REP-0005), its new Themes,
/// Source label and Evidence sites marked (`used` is an [`InUseWire`]).
#[wasm_bindgen]
pub fn framed_proposal(
    config: &str,
    stored: &str,
    records: &str,
    used: &str,
    environment: &str,
) -> String {
    answer(curation::framed_proposal(
        config,
        stored,
        records,
        used,
        environment,
    ))
}

/// Declines a stored Proposal ([`Declined`]): its reference and the
/// Owner's reason, `not_a_lesson`, `duplicate`, `not_shareable`, `wrong`
/// or `not_now`; any other word is refused under `reason`. For
/// `not_shareable` it also answers what to keep in the text's place.
#[wasm_bindgen]
pub fn decline(stored: &str, reason: &str, environment: &str) -> String {
    answer(curation::decline(stored, reason, environment))
}

/// The Approval form for one stored Proposal (`ApprovalForm`): its exact
/// text in `message` (after three lines that say what matters where a
/// client cuts it short, Evidence links without a scheme), and only choices in `requested_schema` (publish and
/// security boxes default `false`, an Audience of `public` or `owner`
/// defaulting to the suggestion). `proposals` is a JSON array of one
/// stored Proposal as kept (more is `too_many`); `records` the stored
/// Lessons it links to, for the security flag. The item carries the SHA-256
/// of its stored bytes. `used`
/// (an [`InUseWire`]) and `public`, the same for public Lessons alone, are
/// what the form marks new Themes and labels and not yet public ones by; such
/// a label has its own box. `origin` is an [`OriginWire`]: a Proposal an agent
/// handed in is refused (`handed_in_by_agent`), and one close to an agent's
/// says so in its first line (D-465).
#[wasm_bindgen]
pub fn approval_form(
    config: &str,
    proposals: &str,
    records: &str,
    used: &str,
    public: &str,
    origin: &str,
    environment: &str,
) -> String {
    answer(curation::approval_form(
        config,
        proposals,
        records,
        used,
        public,
        origin,
        environment,
    ))
}

/// What setting a published Lesson's Audience to `audience` (`public` or
/// `owner`) needs ([`AudienceChangeAnswer`]): narrowing (or no change)
/// answers the Record to store at once; widening answers the form the
/// Owner confirms, with the hash [`rewiden`] takes. A tombstone is
/// `AlreadyWithdrawn`; a Group or person Audience `audience_not_offered`.
/// `public` is an [`InUseWire`] for public Lessons: the form names the
/// Lesson's Themes and Source label that neither it nor the config holds, and
/// has a box for each such Evidence site.
#[wasm_bindgen]
pub fn audience_change(
    config: &str,
    record: &str,
    audience: &str,
    public: &str,
    environment: &str,
) -> String {
    answer(curation::audience_change(
        config,
        record,
        audience,
        public,
        environment,
    ))
}

/// Writes a published Lesson under the wider `audience` if `confirmed` (a
/// [`WideningWire`]) holds the hash its widening form carried
/// ([`Rewidened`]); else `hash_mismatch` under `confirmed`. Each Evidence site
/// that neither `public` (an [`InUseWire`] for public Lessons, read now) nor
/// the config holds must be among the ticked ones, else `site_unconfirmed`
/// there. A tombstone is `AlreadyWithdrawn`.
#[wasm_bindgen]
pub fn rewiden(
    config: &str,
    record: &str,
    audience: &str,
    confirmed: &str,
    public: &str,
    environment: &str,
) -> String {
    answer(curation::rewiden(
        config,
        record,
        audience,
        confirmed,
        public,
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
/// `config` and `records` at this call. `labels` is a [`LabelsWire`], for
/// what the Source label needs under that Audience (D-450).
#[wasm_bindgen]
pub fn approval(
    config: &str,
    stored: &str,
    audience: &str,
    records: &str,
    labels: &str,
    environment: &str,
) -> String {
    answer(curation::approval(
        config,
        stored,
        audience,
        records,
        labels,
        environment,
    ))
}

/// Publishes a stored Proposal under `audience` if `confirmed` (a
/// [`ConfirmedWire`]) holds the hash of exactly that text ([`Published`]): the Record's bytes to store and
/// its id, from `context`'s random bits, dated `context`'s day. The core
/// recomputes the security-change flag over `config` and `records`; when
/// it is set and `confirmed` doesn't say `security`, nothing is published
/// (`security_unconfirmed`). Nor is it when the Source label needs its box by
/// `labels` (a [`LabelsWire`]) and `confirmed` doesn't say `source`
/// (`source_unconfirmed`), or is a known one spelled another way
/// (`use_known_label`). Each site that needs its box must be among
/// `confirmed`'s `sites`, in a box that said as much, else `site_unconfirmed` (D-451).
/// A Proposal that `context`'s `made_by` calls an agent's is refused under
/// `stored` (`handed_in_by_agent`, D-465).
#[wasm_bindgen]
pub fn publish(
    config: &str,
    stored: &str,
    audience: &str,
    confirmed: &str,
    records: &str,
    labels: &str,
    context: &str,
) -> String {
    answer(curation::publish(
        config, stored, audience, confirmed, records, labels, context,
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
