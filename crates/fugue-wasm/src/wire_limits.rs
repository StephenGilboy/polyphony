//! The cap on every string an entry point copies in, and `limits()` and
//! `oversized()`, which give them to TypeScript so it refuses an oversized
//! input before copying it into WASM, with Rust's own answer.
//!
//! Text the core reads has the core's own cap (`limits::MAX_*_BYTES`). Wire
//! inputs the shell builds have none in the core, so their caps are derived
//! here, with the same pattern as `fugue-core`'s `limits.rs`: every key with
//! its quotes, colon and comma, every bracket, 20 bytes per integer, and each
//! value's worst case taken from a core limit. A change to a core limit moves
//! the wire cap with it. The few fixed lengths here (a keyed hash's 43
//! characters, a sender key's tag, an item id's 64) are formats, as in
//! `limits.rs`, not limits.
//!
//! Two numbers are binding ceilings, not derived caps: [`WIRE_FEATURED_ROWS`]
//! and [`WIRE_APPEND_ITEMS`]. Both are borrowed from `MAX_PAGE_SIZE` until the
//! core has a count limit of its own (FU-357).

use std::collections::BTreeMap;

use fugue_core::limits::{
    MAX_ACCEPTED_CURSOR_KEYS, MAX_CONFIG_BYTES, MAX_COUNT_KEYS, MAX_CURSOR_CHARS,
    MAX_FEATURED_ROW_BYTES, MAX_ID_CHARS, MAX_INDEX_BYTES, MAX_INDEX_POSTS, MAX_INTERACTIVE_BLOCKS,
    MAX_KEY_ID_BYTES, MAX_NOTE_BYTES, MAX_PAGE_BYTES, MAX_PAGE_SIZE, MAX_POST_BYTES,
    MAX_RESPONSE_BYTES, MAX_SAFETY_BYTES, MAX_SEARCH_CHARS, MAX_SLOT_CHARS, MAX_SLUG_CHARS,
    MAX_SORTER_BYTES, MAX_TALLY_BYTES,
};
use fugue_core::{
    Confirmation, ContentHash, DRAFT_CODE_DIGITS, Environment, FugueError, MAX_LISTED_RESPONSES,
    MAX_SIGNED_INDEX_BYTES, MAX_SIGNED_PAGE_INDEX_BYTES, PushToFeed, Rule,
};
use schemars::JsonSchema;
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, plain};

// ------------------------------------------------------------ the pattern

const INT: usize = 20;
const BOOL: usize = 5;
/// A keyed hash (a Subject, chat session or IP hash): 43 characters.
const KEYED_HASH: usize = 43;
/// A Feed item id: 1 to 64 characters of `[A-Za-z0-9_-]` (`ItemId`).
const ITEM_ID: usize = 64;
/// The longer sender key tag, `v1:verified:`.
const SENDER_TAG: usize = 12;
/// A Feed cursor key's bytes, and the duplicate-key key's.
const KEY_BYTES: usize = 32;

/// An ASCII id or word as a JSON string: no escapes.
const fn string(bytes: usize) -> usize {
    2 + bytes
}

/// Any text as a JSON string, at its worst: every byte a `\u00XX` escape.
const fn escaped(bytes: usize) -> usize {
    2 + 6 * bytes
}

const fn field(key: &str, value: usize) -> usize {
    key.len() + 4 + value
}

const fn object(fields: usize) -> usize {
    2 + fields
}

const fn array(count: usize, each: usize) -> usize {
    2 + count * (each + 1)
}

const fn max(a: usize, b: usize) -> usize {
    if a > b { a } else { b }
}

/// `MAX_PAGE_SIZE` as a count.
const PAGE: usize = MAX_PAGE_SIZE as usize;

// --------------------------------------------------------- the wire caps

/// The run's own credential a draft check refuses: the index signing key's
/// private part, an Ed25519 JWK's `d` (43 base64url characters), or empty.
pub const WIRE_OWN_CREDENTIAL_BYTES: usize = 43;

/// A Post slug passed as a plain string.
pub const WIRE_SLUG_BYTES: usize = MAX_SLUG_CHARS;

/// The site's origin, as the publish questions take it: a host's 253
/// characters, its scheme and its port.
pub const WIRE_ORIGIN_BYTES: usize = 272;

/// A Tool's name, as `asks_first` takes it.
pub const WIRE_TOOL_BYTES: usize = 128;

/// A Page's Slot argument: `""` (keep), `none` or a Slot's name.
pub const WIRE_SLOT_BYTES: usize = max(MAX_SLOT_CHARS, fugue_core::SlotChoice::NONE.len());
/// A Poll id passed as a plain string.
pub const WIRE_POLL_BYTES: usize = MAX_ID_CHARS;
/// A secret: the unpadded base64url of 32 bytes.
pub const WIRE_SECRET_BYTES: usize = (KEY_BYTES * 4).div_ceil(3);
/// A sender key, `v1:verified:<subject>` or `v1:chat:<session>`.
pub const WIRE_SENDER_KEY_BYTES: usize = SENDER_TAG + KEYED_HASH;

/// **A binding ceiling, not a derived cap**: the most featured Response
/// rows `public_post` and `featured_list` take. Borrowed from
/// `MAX_PAGE_SIZE` until the core limits how many Responses are featured
/// (FU-357). Over it, the call is `TooLarge` and gives no answer: no row is
/// ever dropped or picked here or in the shell.
pub const WIRE_FEATURED_ROWS: usize = PAGE;
/// The most grouped Reaction counts `public_post` can take, one per
/// Reaction for verified and for web senders: over it, the core refuses
/// a side with more than `MAX_COUNT_KEYS`. A shell that reads the grouped
/// counts reads one more than this, and answers no Post when it gets it,
/// so a tally is never cut short.
pub const WIRE_REACTION_GROUPS: usize = 2 * MAX_COUNT_KEYS;
/// The most grouped Poll counts `public_post` can take: every Poll a Post
/// can hold, verified and web, each at most `MAX_COUNT_KEYS` choices. Read
/// as [`WIRE_REACTION_GROUPS`] is.
pub const WIRE_POLL_GROUPS: usize = MAX_INTERACTIVE_BLOCKS * 2 * MAX_COUNT_KEYS;
/// **A binding ceiling, not a derived cap**: the most Notes, and separately
/// the most featured Responses, one `feed_append` call takes. Borrowed from
/// `MAX_PAGE_SIZE`; the shell sends more in batches (the package README).
pub const WIRE_APPEND_ITEMS: usize = PAGE;
/// The most entries `latest_page` takes: a page and one more.
pub const WIRE_FETCHED_ITEMS: usize = PAGE + 1;

/// A limit answer's word: `allowed`, `slow_down` or `full`.
pub const WIRE_LIMIT_WORD_BYTES: usize = "slow_down".len();
/// `{"subject", "session", "ip"}`.
pub const WIRE_SENDER_BYTES: usize = object(
    field("subject", string(KEYED_HASH))
        + field("session", string(KEYED_HASH))
        + field("ip", string(KEYED_HASH)),
);
/// The counts `check_response_limits` reads.
pub const WIRE_COUNTS_BYTES: usize = object(
    field("post_hour", INT)
        + field("post_day", INT)
        + field("all_hour", INT)
        + field("all_day", INT)
        + field("ip_hour", INT)
        + field("ip_day", INT),
);
/// One side of a tally: a value's id to its count.
const TALLY_SIDE: usize = object(MAX_COUNT_KEYS * field_any(MAX_ID_CHARS, INT));
const fn field_any(key_bytes: usize, value: usize) -> usize {
    key_bytes + 4 + value
}
/// `{"verified": {...}, "web": {...}}`.
pub const WIRE_TALLY_MAP_BYTES: usize =
    object(field("verified", TALLY_SIDE) + field("web", TALLY_SIDE));
/// What `public_post` shows beside the Post: tallies per Poll, Reactions and
/// the featured rows as their stored text.
pub const WIRE_ANSWERS_BYTES: usize = object(
    field(
        "polls",
        object(MAX_INTERACTIVE_BLOCKS * field_any(MAX_ID_CHARS, WIRE_TALLY_MAP_BYTES)),
    ) + field("reactions", WIRE_TALLY_MAP_BYTES)
        + field("featured", WIRE_FEATURED_LIST_BYTES),
);
/// A Response reference: a UUID's 36 characters.
const REFERENCE: usize = 36;
/// The sender's selected Responses `my_responses` takes, at most the core's
/// `MAX_LISTED_RESPONSES`.
pub const WIRE_MY_RESPONSES_BYTES: usize = array(
    MAX_LISTED_RESPONSES,
    object(
        field("reference", string(REFERENCE))
            + field("post", string(MAX_SLUG_CHARS))
            + field("arrived", INT)
            + field("handled", BOOL),
    ),
);
/// The featured rows, each as its stored text.
pub const WIRE_FEATURED_LIST_BYTES: usize =
    array(WIRE_FEATURED_ROWS, escaped(MAX_FEATURED_ROW_BYTES));
const FLOOD: usize = object(field("on", BOOL) + field("alert_sent", BOOL));
/// Flood mode's state.
pub const WIRE_FLOOD_STATE_BYTES: usize = FLOOD;
/// The facts the shell counts before the models run.
pub const WIRE_FACTS_BYTES: usize = object(
    field("muted", BOOL)
        + field("drops_in_window", INT)
        + field("model_calls_today", INT)
        + field("flood", FLOOD),
);
/// One stored Response's retention facts.
pub const WIRE_RETENTION_BYTES: usize = object(
    field("disposition", string(9))
        + field("featured", BOOL)
        + field("arrived", INT)
        + field("handled", INT),
);
/// The feed log's last entry.
pub const WIRE_TAIL_BYTES: usize = object(field("seq", INT) + field("feed_time", INT));
const LOGGED_PAIR: usize =
    object(field("slug", string(MAX_SLUG_CHARS)) + field("feed_revision", INT));
/// The `{slug, feed_revision}` pairs already in the log: at most one per
/// listed Post.
pub const WIRE_LOGGED_BYTES: usize = array(MAX_INDEX_POSTS, LOGGED_PAIR);
/// Notes, or featured Responses, to append: `[{id, at}]`.
pub const WIRE_APPEND_BYTES: usize = array(
    WIRE_APPEND_ITEMS,
    object(field("id", string(ITEM_ID)) + field("at", INT)),
);
const FEED_ITEM: usize = max(
    object(
        field("kind", string(4))
            + field("slug", string(MAX_SLUG_CHARS))
            + field("feed_revision", INT)
            + field("generation", INT),
    ),
    object(field("kind", string(8)) + field("id", string(ITEM_ID))),
);
const FEED_ENTRY: usize =
    object(field("seq", INT) + field("feed_time", INT) + field("item", FEED_ITEM));
/// The entries the shell fetched for a page: at most a page and one more.
pub const WIRE_FETCHED_BYTES: usize = array(WIRE_FETCHED_ITEMS, FEED_ENTRY);
/// Phase one's plain query, as phase two gets it back.
pub const WIRE_QUERY_BYTES: usize = object(
    field("range", object(field("above", INT) + field("below", INT)))
        + field("limit", INT)
        + field("restarted", BOOL),
);
/// What phase two pages: phase one's query and the entries fetched for it.
pub const WIRE_PAGE_BYTES: usize =
    object(field("expected", WIRE_QUERY_BYTES) + field("fetched", WIRE_FETCHED_BYTES));
const CURSOR_KEY: usize =
    object(field("kid", string(MAX_KEY_ID_BYTES)) + field("secret", string(WIRE_SECRET_BYTES)));
/// The Feed cursor keys: the current one and the earlier ones accepted.
pub const WIRE_CURSOR_KEYS_BYTES: usize = object(
    field("current", CURSOR_KEY) + field("accepted", array(MAX_ACCEPTED_CURSOR_KEYS, CURSOR_KEY)),
);

/// **A binding ceiling, not a derived cap**: the most index verifying keys
/// in one set, borrowed from the Feed cursor keys' (a current key and the
/// earlier ones still accepted) until the core limits it.
pub const WIRE_INDEX_KEYS: usize = MAX_ACCEPTED_CURSOR_KEYS + 1;
/// The index verifying keys: `[{kid, key}]`.
pub const WIRE_INDEX_KEYS_BYTES: usize = array(
    WIRE_INDEX_KEYS,
    object(field("kid", string(MAX_KEY_ID_BYTES)) + field("key", string(WIRE_SECRET_BYTES))),
);
/// A content hash's hex: 64 characters.
const HASH: usize = 64;
/// The rows one search sync window reads, and the hits one page takes: the
/// page size at most.
pub const WIRE_SYNC_ITEMS: usize = PAGE;
/// The Post table's rows in one window: `[{slug, version}]`.
pub const WIRE_STORED_POSTS_BYTES: usize = array(
    WIRE_SYNC_ITEMS,
    object(field("slug", string(MAX_SLUG_CHARS)) + field("version", string(HASH))),
);
/// The `notes` rows' states in one window: `[{id, body_sha256, published}]`.
pub const WIRE_NOTE_STATES_BYTES: usize = array(
    WIRE_SYNC_ITEMS,
    object(
        field("id", string(ITEM_ID))
            + field("body_sha256", string(HASH))
            + field("published", BOOL),
    ),
);
/// The Note table's rows in one window: `[{id, body_sha256}]`.
pub const WIRE_INDEXED_NOTES_BYTES: usize = array(
    WIRE_SYNC_ITEMS,
    object(field("id", string(ITEM_ID)) + field("body_sha256", string(HASH))),
);
/// The matched rows: `[{kind, key, version}]`.
pub const WIRE_HITS_BYTES: usize = array(
    WIRE_SYNC_ITEMS,
    object(
        field("kind", string(4))
            + field("key", string(max(MAX_SLUG_CHARS, ITEM_ID)))
            + field("version", string(HASH)),
    ),
);
/// A reader's search words: at most `MAX_SEARCH_CHARS` characters of up to
/// 4 bytes.
pub const WIRE_SEARCH_WORDS_BYTES: usize = 4 * MAX_SEARCH_CHARS;

/// The longest of the core's names for a value, as it serializes them.
fn longest<T: Serialize>(values: &[T]) -> usize {
    values
        .iter()
        .filter_map(|v| serde_json::to_value(v).ok())
        .filter_map(|v| v.as_str().map(str::len))
        .max()
        .unwrap_or(0)
}

/// The environment's name: the longest of the core's three.
pub fn wire_environment_bytes() -> usize {
    [
        Environment::Local,
        Environment::Staging,
        Environment::Production,
    ]
    .iter()
    .map(|e| e.as_str().len())
    .max()
    .unwrap_or(0)
}

/// A Post version: a content hash's hex.
pub fn wire_version_bytes() -> usize {
    ContentHash::of(b"").as_str().len()
}

/// How a Response was confirmed, as the core names it.
pub fn wire_confirmation_bytes() -> usize {
    longest(&[
        Confirmation::PersonConfirmed,
        Confirmation::ChatSendCard,
        Confirmation::Unconfirmed,
    ])
}

/// Who sent a Response and how it was confirmed: `{"sender", "confirmation"}`.
pub fn wire_call_bytes() -> usize {
    object(
        field("sender", WIRE_SENDER_BYTES)
            + field("confirmation", string(wire_confirmation_bytes())),
    )
}

/// Whether to push a revision to the Feed, as the core names it.
pub fn wire_push_bytes() -> usize {
    longest(&[
        PushToFeed::Push,
        PushToFeed::DontPush,
        PushToFeed::UseDefault,
    ])
}

// --------------------------------------------------------- the cap table

/// What happens to a string over its cap.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Over {
    /// The core's own `too_large` refusal, with the reader hint when the core
    /// gives readers one for that text.
    Core {
        /// Whether the core refuses this text as a reader's (with a hint).
        reader: bool,
    },
    /// `TooLarge` with the argument's path only.
    Wire,
    /// Passed as missing, which is what the core does with it: a model's
    /// output is a schema miss (Held), a cursor restarts at the first page.
    Missing,
}

/// One string argument of one entry point: its cap and what over it means.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Cap {
    pub(crate) entry: &'static str,
    pub(crate) argument: &'static str,
    pub(crate) bytes: usize,
    pub(crate) over: Over,
}

const fn core(entry: &'static str, argument: &'static str, bytes: usize) -> Cap {
    Cap {
        entry,
        argument,
        bytes,
        over: Over::Core { reader: false },
    }
}

const fn reader(entry: &'static str, argument: &'static str, bytes: usize) -> Cap {
    Cap {
        entry,
        argument,
        bytes,
        over: Over::Core { reader: true },
    }
}

const fn wire(entry: &'static str, argument: &'static str, bytes: usize) -> Cap {
    Cap {
        entry,
        argument,
        bytes,
        over: Over::Wire,
    }
}

const fn missing(entry: &'static str, argument: &'static str, bytes: usize) -> Cap {
    Cap {
        entry,
        argument,
        bytes,
        over: Over::Missing,
    }
}

/// The longest entry point or argument name `oversized` takes.
fn name_bytes(caps: &[Cap]) -> usize {
    caps.iter()
        .flat_map(|c| [c.entry.len(), c.argument.len()])
        .max()
        .unwrap_or(0)
}

/// Every string argument of every entry point, by the entry point's Rust
/// name (a class's constructor by the class's) and the argument's.
pub(crate) fn caps() -> Vec<Cap> {
    let env = wire_environment_bytes();
    let mut caps = vec![
        core("Config", "text", MAX_CONFIG_BYTES),
        core("Index", "text", MAX_INDEX_BYTES),
        wire("Index", "environment", env),
        wire("Keys", "duplicate_key_secret", WIRE_SECRET_BYTES),
        wire("Keys", "cursor_keys", WIRE_CURSOR_KEYS_BYTES),
        wire("accept_post", "slug", WIRE_SLUG_BYTES),
        core("accept_post", "text", MAX_POST_BYTES),
        core("check_post", "text", MAX_POST_BYTES),
        core("check_page", "text", MAX_PAGE_BYTES),
        core("check_note", "text", MAX_NOTE_BYTES),
        wire("index_entry", "slug", WIRE_SLUG_BYTES),
        wire("index_entry", "version", wire_version_bytes()),
        core("index_entry", "post_text", MAX_POST_BYTES),
        wire("index_entry", "push", wire_push_bytes()),
        wire("first_index_entry", "slug", WIRE_SLUG_BYTES),
        wire("first_index_entry", "version", wire_version_bytes()),
        core("first_index_entry", "post_text", MAX_POST_BYTES),
        wire("first_index_entry", "push", wire_push_bytes()),
        wire("unpublish_entry", "slug", WIRE_SLUG_BYTES),
        wire("public_post", "slug", WIRE_SLUG_BYTES),
        core("public_post", "post_text", MAX_POST_BYTES),
        wire("public_post", "answers", WIRE_ANSWERS_BYTES),
        core("public_note", "text", MAX_NOTE_BYTES),
        wire("featured_list", "rows", WIRE_FEATURED_LIST_BYTES),
        reader("feature", "row", MAX_FEATURED_ROW_BYTES),
        missing("latest_query", "cursor", MAX_CURSOR_CHARS),
        wire("latest_query", "environment", env),
        missing("latest_page", "cursor", MAX_CURSOR_CHARS),
        wire("latest_page", "environment", env),
        wire("latest_page", "page", WIRE_PAGE_BYTES),
        wire("feed_append", "logged", WIRE_LOGGED_BYTES),
        wire("feed_append", "notes", WIRE_APPEND_BYTES),
        wire("feed_append", "featured", WIRE_APPEND_BYTES),
        wire("feed_append", "tail", WIRE_TAIL_BYTES),
        wire("feed_append_without_index", "notes", WIRE_APPEND_BYTES),
        wire("feed_append_without_index", "featured", WIRE_APPEND_BYTES),
        wire("feed_append_without_index", "tail", WIRE_TAIL_BYTES),
        wire("accept_response", "slug", WIRE_SLUG_BYTES),
        core("accept_response", "post_text", MAX_POST_BYTES),
        reader("accept_response", "text", MAX_RESPONSE_BYTES),
        wire("accept_response", "call", wire_call_bytes()),
        wire("call_sender", "sender_wire", WIRE_SENDER_BYTES),
        wire("limit_message", "answer_word", WIRE_LIMIT_WORD_BYTES),
        wire("my_responses", "rows", WIRE_MY_RESPONSES_BYTES),
        wire("response_limits", "sender_wire", WIRE_SENDER_BYTES),
        wire("response_limits", "counts", WIRE_COUNTS_BYTES),
        wire("tally_limits", "sender_wire", WIRE_SENDER_BYTES),
        reader("reaction_change", "previous", MAX_TALLY_BYTES),
        reader("reaction_change", "text", MAX_TALLY_BYTES),
        wire("vote_change", "slug", WIRE_SLUG_BYTES),
        core("vote_change", "post_text", MAX_POST_BYTES),
        reader("vote_change", "previous", MAX_TALLY_BYTES),
        reader("vote_change", "text", MAX_TALLY_BYTES),
        wire("reaction_tallies", "counts", WIRE_TALLY_MAP_BYTES),
        wire("poll_tallies", "slug", WIRE_SLUG_BYTES),
        core("poll_tallies", "post_text", MAX_POST_BYTES),
        wire("poll_tallies", "poll", WIRE_POLL_BYTES),
        wire("poll_tallies", "counts", WIRE_TALLY_MAP_BYTES),
        wire("reaction_answer", "slug", WIRE_SLUG_BYTES),
        wire("reaction_answer", "counts", WIRE_TALLY_MAP_BYTES),
        wire("poll_answer", "slug", WIRE_SLUG_BYTES),
        core("poll_answer", "post_text", MAX_POST_BYTES),
        wire("poll_answer", "poll", WIRE_POLL_BYTES),
        wire("poll_answer", "counts", WIRE_TALLY_MAP_BYTES),
        wire("moderation_gate", "facts", WIRE_FACTS_BYTES),
        wire("moderation_gate", "sender_key", WIRE_SENDER_KEY_BYTES),
        wire("moderate", "facts", WIRE_FACTS_BYTES),
        wire("moderate", "gate_sender_key", WIRE_SENDER_KEY_BYTES),
        wire("moderate", "sender_key", WIRE_SENDER_KEY_BYTES),
        missing("moderate", "safety", MAX_SAFETY_BYTES),
        missing("moderate", "sorter", MAX_SORTER_BYTES),
        wire("flood_step", "state", WIRE_FLOOD_STATE_BYTES),
        wire("retention", "facts", WIRE_RETENTION_BYTES),
        wire("text_markdown", "slug", WIRE_SLUG_BYTES),
        core("text_markdown", "post_text", MAX_POST_BYTES),
        core("note_markdown", "text", MAX_NOTE_BYTES),
        core("check_draft", "text", MAX_POST_BYTES),
        wire("check_draft", "environment", env),
        wire("check_draft", "own_credential", WIRE_OWN_CREDENTIAL_BYTES),
        core("post_diff", "served_text", MAX_POST_BYTES),
        core("post_diff", "draft_text", MAX_POST_BYTES),
        wire("post_diff", "environment", env),
        wire("post_diff", "own_credential", WIRE_OWN_CREDENTIAL_BYTES),
        core("post_diff_without_index", "draft_text", MAX_POST_BYTES),
        wire("post_diff_without_index", "environment", env),
        wire(
            "post_diff_without_index",
            "own_credential",
            WIRE_OWN_CREDENTIAL_BYTES,
        ),
        wire("is_owner", "subject", KEYED_HASH),
        wire("OwnerRun", "environment", env),
        wire("OwnerRun", "own_credential", WIRE_OWN_CREDENTIAL_BYTES),
        wire("publish_index", "slug", WIRE_SLUG_BYTES),
        wire("publish_index", "version", wire_version_bytes()),
        core("publish_index", "draft_text", MAX_POST_BYTES),
        wire("publish_index", "push", wire_push_bytes()),
        wire("publish_first_index", "slug", WIRE_SLUG_BYTES),
        wire("publish_first_index", "version", wire_version_bytes()),
        core("publish_first_index", "draft_text", MAX_POST_BYTES),
        wire("publish_first_index", "push", wire_push_bytes()),
        wire("unpublish_index", "slug", WIRE_SLUG_BYTES),
        wire("draft_page_host", "origin", WIRE_ORIGIN_BYTES),
        wire("next_index_question", "origin", WIRE_ORIGIN_BYTES),
        wire("next_index_question", "code", DRAFT_CODE_DIGITS),
        wire("next_page_index_question", "origin", WIRE_ORIGIN_BYTES),
        wire("next_page_index_question", "code", DRAFT_CODE_DIGITS),
        wire("next_page_index_question", "site", WIRE_ORIGIN_BYTES),
        wire("unpublish_question", "slug", WIRE_SLUG_BYTES),
        wire("unpublish_question", "version", wire_version_bytes()),
        core("unpublish_question", "stored_text", MAX_POST_BYTES),
        wire("withdraw_question", "slug", WIRE_SLUG_BYTES),
        wire("withdraw_question", "version", wire_version_bytes()),
        core("withdraw_question", "stored_text", MAX_POST_BYTES),
        wire("asks_first", "tool", WIRE_TOOL_BYTES),
        wire("index_signing_input", "kid", MAX_KEY_ID_BYTES),
        core(
            "assemble_signed_index",
            "signing_input",
            MAX_SIGNED_INDEX_BYTES,
        ),
        wire("restore_draft", "slug", WIRE_SLUG_BYTES),
        wire("restore_draft", "version", wire_version_bytes()),
        core("restore_draft", "stored_text", MAX_POST_BYTES),
        wire("restore_draft_without_index", "slug", WIRE_SLUG_BYTES),
        wire(
            "restore_draft_without_index",
            "version",
            wire_version_bytes(),
        ),
        core("restore_draft_without_index", "stored_text", MAX_POST_BYTES),
        wire("IndexKeys", "keys", WIRE_INDEX_KEYS_BYTES),
        core("split_signed_index", "text", MAX_SIGNED_INDEX_BYTES),
        core("accept_signed_index", "text", MAX_SIGNED_INDEX_BYTES),
        wire("accept_signed_index", "environment", env),
        core(
            "split_signed_page_index",
            "text",
            MAX_SIGNED_PAGE_INDEX_BYTES,
        ),
        core(
            "accept_signed_page_index_handle",
            "text",
            MAX_SIGNED_PAGE_INDEX_BYTES,
        ),
        wire("accept_signed_page_index_handle", "environment", env),
        core("check_page_draft_text", "text", MAX_PAGE_BYTES),
        core("page_publish_diff", "served_text", MAX_PAGE_BYTES),
        core("page_publish_diff", "draft_text", MAX_PAGE_BYTES),
        wire("page_publish_diff", "slot", WIRE_SLOT_BYTES),
        core(
            "page_publish_diff_without_index",
            "draft_text",
            MAX_PAGE_BYTES,
        ),
        wire("page_publish_diff_without_index", "slot", WIRE_SLOT_BYTES),
        wire("publish_page_index", "slug", WIRE_SLUG_BYTES),
        wire("publish_page_index", "version", wire_version_bytes()),
        core("publish_page_index", "draft_text", MAX_PAGE_BYTES),
        wire("publish_page_index", "slot", WIRE_SLOT_BYTES),
        wire("publish_first_page_index", "slug", WIRE_SLUG_BYTES),
        wire("publish_first_page_index", "version", wire_version_bytes()),
        core("publish_first_page_index", "draft_text", MAX_PAGE_BYTES),
        wire("publish_first_page_index", "slot", WIRE_SLOT_BYTES),
        wire("unpublish_page_index", "slug", WIRE_SLUG_BYTES),
        wire("unpublish_page_question", "slug", WIRE_SLUG_BYTES),
        core("unpublish_page_question", "stored_text", MAX_PAGE_BYTES),
        wire("unpublish_page_question", "site", WIRE_ORIGIN_BYTES),
        wire("page_index_signing_input", "kid", MAX_KEY_ID_BYTES),
        wire("page_listing", "slug", WIRE_SLUG_BYTES),
        wire("page_listing", "slot", WIRE_SLOT_BYTES),
        wire("public_page", "slug", WIRE_SLUG_BYTES),
        wire("public_page", "slot", WIRE_SLOT_BYTES),
        core("public_page", "page_text", MAX_PAGE_BYTES),
        core("search_words", "words", WIRE_SEARCH_WORDS_BYTES),
        wire("search_sync", "after", WIRE_SLUG_BYTES),
        wire("search_sync", "stored", WIRE_STORED_POSTS_BYTES),
        wire("post_search_text", "slug", WIRE_SLUG_BYTES),
        core("post_search_text", "text", MAX_POST_BYTES),
        wire("note_search_sync", "after", ITEM_ID),
        wire("note_search_sync", "notes", WIRE_NOTE_STATES_BYTES),
        wire("note_search_sync", "indexed", WIRE_INDEXED_NOTES_BYTES),
        core("note_search_row", "body", MAX_NOTE_BYTES),
        wire("note_search_row", "body_sha256", wire_version_bytes()),
        wire("page_texts_add_post", "slug", WIRE_SLUG_BYTES),
        core("page_texts_add_post", "text", MAX_POST_BYTES),
        wire("page_texts_add_note", "id", ITEM_ID),
        core("page_texts_add_note", "body", MAX_NOTE_BYTES),
        wire("page_texts_add_note", "body_sha256", wire_version_bytes()),
        wire("search_page", "hits", WIRE_HITS_BYTES),
    ];
    let names = name_bytes(&caps)
        .max("oversized".len())
        .max("argument".len());
    caps.push(wire("oversized", "entry", names));
    caps.push(wire("oversized", "argument", names));
    caps
}

/// The most items an array argument holds, by entry point and argument.
pub(crate) const ITEMS: [(&str, &str, usize); 16] = [
    ("IndexKeys", "keys", WIRE_INDEX_KEYS),
    ("search_sync", "stored", WIRE_SYNC_ITEMS),
    ("note_search_sync", "notes", WIRE_SYNC_ITEMS),
    ("note_search_sync", "indexed", WIRE_SYNC_ITEMS),
    ("search_page", "hits", WIRE_SYNC_ITEMS),
    ("public_post", "answers.featured", WIRE_FEATURED_ROWS),
    ("public_post", "answers.reactions", WIRE_REACTION_GROUPS),
    ("public_post", "answers.polls", WIRE_POLL_GROUPS),
    ("featured_list", "rows", WIRE_FEATURED_ROWS),
    ("my_responses", "rows", MAX_LISTED_RESPONSES),
    ("latest_page", "page.fetched", WIRE_FETCHED_ITEMS),
    ("feed_append", "logged", MAX_INDEX_POSTS),
    ("feed_append", "notes", WIRE_APPEND_ITEMS),
    ("feed_append", "featured", WIRE_APPEND_ITEMS),
    ("feed_append_without_index", "notes", WIRE_APPEND_ITEMS),
    ("feed_append_without_index", "featured", WIRE_APPEND_ITEMS),
];

fn find(entry: &str, argument: &str) -> Option<Cap> {
    caps()
        .into_iter()
        .find(|c| c.entry == entry && c.argument == argument)
}

/// The answer for an over-cap argument.
fn refusal(cap: &Cap) -> BindingError {
    match cap.over {
        Over::Core { reader } => BindingError::Refused {
            problems: vec![FugueError {
                path: "$".to_owned(),
                rule: Rule::TooLarge,
                sample: None,
                hint: if reader {
                    Rule::TooLarge.reader_hint().map(str::to_owned)
                } else {
                    None
                },
            }],
        },
        Over::Wire | Over::Missing => BindingError::TooLarge {
            path: cap.argument.to_owned(),
        },
    }
}

/// `s`, if within its cap; otherwise the refusal `oversized` gives. An
/// argument with no cap in the table is refused as a wire shape problem,
/// so a new entry point can't skip one unnoticed.
pub(crate) fn fit(entry: &str, argument: &str, s: &str) -> Result<(), BindingError> {
    match find(entry, argument) {
        Some(cap) if s.len() <= cap.bytes => Ok(()),
        Some(cap) => Err(refusal(&cap)),
        None => Err(crate::envelope::shape(argument)),
    }
}

/// A model output or cursor: itself within its cap, missing over it.
pub(crate) fn fit_or_missing<'a>(
    entry: &str,
    argument: &str,
    s: Option<&'a str>,
) -> Option<&'a str> {
    let cap = find(entry, argument)?;
    s.filter(|s| s.len() <= cap.bytes)
}

/// `n` items, if within the array's ceiling; otherwise `TooLarge`.
pub(crate) fn items(entry: &str, argument: &str, n: usize) -> Result<(), BindingError> {
    let most = ITEMS
        .iter()
        .find(|(e, a, _)| *e == entry && *a == argument)
        .map_or(0, |(_, _, n)| *n);
    if n <= most {
        Ok(())
    } else {
        Err(BindingError::TooLarge {
            path: argument.to_owned(),
        })
    }
}

/// Every cap, for TypeScript.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Limits {
    /// The most bytes each string argument may hold, by entry point and
    /// argument.
    pub bytes: BTreeMap<String, BTreeMap<String, usize>>,
    /// The most items each array argument may hold.
    pub items: BTreeMap<String, BTreeMap<String, usize>>,
    /// The arguments passed as missing when over their cap, by entry point.
    pub missing_over_cap: BTreeMap<String, Vec<String>>,
}

pub(crate) fn all_limits() -> Limits {
    let mut bytes: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    let mut missing: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for c in caps() {
        bytes
            .entry(c.entry.to_owned())
            .or_default()
            .insert(c.argument.to_owned(), c.bytes);
        if c.over == Over::Missing {
            missing
                .entry(c.entry.to_owned())
                .or_default()
                .push(c.argument.to_owned());
        }
    }
    let mut items: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    for (e, a, n) in ITEMS {
        items
            .entry(e.to_owned())
            .or_default()
            .insert(a.to_owned(), n);
    }
    Limits {
        bytes,
        items,
        missing_over_cap: missing,
    }
}

/// Every cap by entry point and argument, so TypeScript refuses an
/// oversized string or array before copying it in, without writing a limit
/// twice. Plain JSON (not an envelope).
#[wasm_bindgen]
pub fn limits() -> String {
    plain(&all_limits())
}

/// What `entry` answers when its `argument` is over its cap, without the
/// input being copied in: the core's own `too_large` problem for text the
/// core caps, or `TooLarge` with the argument's path for a wire input or
/// array. Always an error envelope; an unknown pair is `WireShape`.
#[wasm_bindgen]
pub fn oversized(entry: &str, argument: &str) -> String {
    let names = caps()
        .iter()
        .find(|c| c.entry == "oversized")
        .map_or(0, |c| c.bytes);
    if entry.len() > names || argument.len() > names {
        return answer::<()>(Err(BindingError::TooLarge {
            path: "entry".to_owned(),
        }));
    }
    let error = find(entry, argument).map_or_else(
        || {
            ITEMS
                .iter()
                .find(|(e, a, _)| *e == entry && *a == argument)
                .map_or_else(
                    || crate::envelope::shape("argument"),
                    |(_, a, _)| BindingError::TooLarge {
                        path: (*a).to_owned(),
                    },
                )
        },
        |c| refusal(&c),
    );
    answer::<()>(Err(error))
}
