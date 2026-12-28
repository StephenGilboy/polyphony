//! Fugue for Workers (FUG-0002, D-24, D-110): `fugue-core`'s rules in one
//! WASM build, so no Publishing rule is written in TypeScript. The Worker
//! (and the publish command, in Node) only reads, calls these and writes.
//!
//! Every entry point takes text, plain strings, numbers or handles, and
//! answers with one JSON envelope: `{"ok": true, "value": ...}` or
//! `{"ok": false, "error": {"type": ..., "detail": ...}}`, the error being
//! [`BindingError`]. Nothing panics on any input. The envelope is a typed
//! `Serialize` value, never spliced text, and serde_json's `raw_value` is
//! never used (RUSTSEC-2026-0649).
//!
//! - **Request text goes in as text.** A Post, Note, Post index, config,
//!   Response, Reaction, Vote, featured row, cursor or model output reaches
//!   the core's own checker as the bytes the shell was given (FU-075).
//! - **No checked value comes back in as JSON.** Long-lived ones (config,
//!   Post index, keys) are handles made by the core's own checkers; a Post is
//!   re-accepted from `(index, slug, text)` inside each call that needs one.
//! - **Wire inputs the shell builds** from what it counted or stored are
//!   strict typed forms (`*Wire`), converted only through the core's public
//!   constructors.
//! - **Every string has a cap** ([`limits`]), checked here and, before
//!   copying, in TypeScript, which asks [`oversized`] for the answer.
//!
//! These bindings are never exported from `@polyphony/fugue`, so no Worker
//! calls them directly.
//!
//! One module per area of the core, so later stories add theirs beside them
//! (FU-350).
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod config;
mod drafts;
mod envelope;
mod feed;
mod keys;
mod listing;
mod moderation;
mod owner_index;
mod pages;
mod publishing;
mod questions;
mod reading;
mod responses;
mod retention;
mod search;
mod signed;
mod tallies;
mod wire;
mod wire_limits;

pub use config::Config;
pub use drafts::{CheckedDraft, check_draft, is_owner, post_diff, post_diff_without_index};
pub use envelope::BindingError;
pub use feed::{
    AppendWire, FeedEntryWire, FeedItemWire, LoggedWire, PageQueryWire, PageWire, SeqRangeWire,
    TailWire, feed_append, feed_append_without_index, latest_page, latest_query,
};
pub use keys::{CursorKeyWire, CursorKeysWire, Keys};
pub use listing::{MyResponseWire, listing_since, my_responses, withdrawn};
pub use moderation::{
    FactsWire, FloodStateWire, GateAnswer, flood_step, moderate, moderation_gate, sorter_schema,
};
pub use owner_index::{
    NextIndex, NextIndexStatus, OwnerRun, assemble_signed_index, index_signing_input,
    next_index_status, publish_first_index, publish_index, restore_draft,
    restore_draft_without_index, unpublish_index,
};
pub use pages::{
    ListedPage, NextPageIndexHandle, NextPageIndexStatus, PageIndexHandle, ServedPageHandle,
    accept_signed_page_index_handle, check_page_draft_text, next_page_index_status, page_answer,
    page_index_at_least, page_index_signing_input, page_index_status, page_listing,
    page_panel_left_out, page_publish_diff, page_publish_diff_without_index, public_page,
    publish_first_page_index, publish_page_index, split_signed_page_index, unpublish_page_index,
};
pub use publishing::{
    Index, TextMarkdown, accept_post, check_note, check_page, check_post, first_index_entry,
    first_index_generation, index_entry, next_index_generation, note_markdown, text_markdown,
    unpublish_entry,
};
pub use questions::{
    asks_first, draft_page_host, next_index_question, next_page_index_question,
    unpublish_page_question, unpublish_question, withdraw_question,
};
pub use reading::{
    AnswersWire, FeaturedRowsWire, acknowledgement, feature, featured_list, latest_empty,
    not_found, public_note, public_post,
};
pub use responses::{
    AcceptedResponse, CallSender, CallWire, CountsWire, SenderWire, accept_response, call_sender,
    limit_message, pending_disposition, response_limits, tally_limits,
};
pub use retention::{RetentionFactsWire, drop_count_expired, duplicate_key_expired, retention};
pub use search::{
    IndexedNoteWire, NoteStateWire, PageTexts, SearchHitWire, StoredPostWire, note_search_row,
    note_search_sync, page_texts, page_texts_add_note, page_texts_add_post,
    page_texts_without_index, post_search_text, search_batch, search_page, search_sync,
    search_words,
};
pub use signed::{
    IndexKeyWire, IndexKeys, IndexKeysStatus, SplitIndex, accept_signed_index, index_at_least,
    split_signed_index,
};
pub use tallies::{
    poll_answer, poll_tallies, reaction_answer, reaction_change, reaction_tallies, vote_change,
};
pub use wire::{StrictMap, TallyCountsWire};
pub use wire_limits::*;
