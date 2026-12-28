//! Fugue's pure core: the Owner's words (Blocks, the Markdown subset, Posts,
//! Notes, the Post index and the public frame) and readers' words
//! (Responses, the Disposition rule, featuring, limits, Reactions, Votes,
//! the Feed and retention). See GLOSSARY.md (Publishing).
//!
//! Nothing reaches a reader except through the checked Block tree. Every
//! function is pure: no IO, no clock, no randomness (D-03, D-30). The Note
//! length and the public frame are config passed in (D-06, D-104); the code
//! names no Owner and no licence. Every threshold, cap, window and the drop
//! set for readers' words is config too; keys and the time are arguments.
//!
//! A stranger's words can change at most their own Response's Disposition
//! between Held and Collected, and reach another reader only through
//! [`feature`] (B15, B16). Reader refusals carry a fixed hint and never echo
//! what the reader wrote (D-118).
//!
//! # Ways in
//!
//! A [`Post`], [`Note`], [`PostIndex`] or [`FugueConfig`] can only be
//! obtained from [`check_post`] / [`accept_post_version`], [`check_note`],
//! [`accept_post_index`] or [`check_config`]. Each takes **bytes** and checks,
//! in this order and before any other rule: a byte cap derived from the
//! [`limits`], UTF-8, a nesting cap, strict JSON (no duplicate key, no
//! `__proto__`, `constructor` or `prototype` key, no unknown field, whole
//! numbers only) and refused characters (`counterpoint::refused`). Every
//! problem comes back with its JSON path and rule, up to
//! [`MAX_PROBLEMS`](limits::MAX_PROBLEMS).
//!
//! ```compile_fail
//! let post: fugue_core::Post = serde_json::from_str("{}").unwrap();
//! ```
//!
//! ```compile_fail
//! let config: fugue_core::FugueConfig = serde_json::from_str("{}").unwrap();
//! ```
//!
//! # Rendering
//!
//! Renderers (FUG-0008, FUG-0010, FU-209) treat the tree as data: they
//! escape every [`Inline::Text`], [`Inline::Code`] and [`Block::Code`], put
//! Code only in code elements, and never turn a bare URL into a link. Only
//! [`Inline::Link`] is a link.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod block;
mod config;
mod content;
mod credentials;
mod diff;
mod digest;
mod document;
mod error;
mod featured;
mod feed;
mod fold;
mod hints;
mod ids;
mod index;
mod json;
mod keyed;
pub mod limits;
mod listing;
mod markdown;
mod moderation;
mod name_letters;
pub mod net;
mod note;
mod owner;
mod page;
mod page_index;
mod page_public;
mod post;
mod public;
mod question;
mod rate;
mod reader_text;
mod response;
mod retention;
mod search;
mod sender;
mod signed;
mod tally;
mod text;
mod url;

pub use block::{Block, Choice};
pub use config::{
    FeedConfig, FloodConfig, FugueConfig, Licence, LimitsConfig, ModerationConfig, NotesConfig,
    OwnerConfig, ProtectedName, PublicFrame, ReadersConfig, RetentionConfig, check_config,
};
pub use diff::{BlockChange, DraftStatus, FieldChange, PostDiff, block_markdown, post_diff};
pub use document::post_document;
pub use error::{FugueError, Rule};
pub use featured::{
    A_READER, FeaturedName, FeaturedResponse, LINK_REMOVED, READERS_WORDS_LABEL, ReadersWords,
    feature,
};
pub use feed::{
    FeedCandidate, FeedCursorKey, FeedCursorKeys, FeedEntry, FeedItem, ItemId, Page, PageQuery,
    Seq, SeqRange, feed_append, feed_candidates, next_page, read_cursor,
};
pub use fold::fold;
pub use ids::{
    ChatSession, ChoiceId, CodeLanguage, ContentHash, Day, Environment, Generation, IpHash, PollId,
    PostSlug, PromptId, ResponseKind, Revision, TagId, Timestamp, UnixSeconds,
};
pub use index::{
    IndexEntry, PostIndex, PreviousEntry, PushToFeed, UnpublishedEntry, accept_post_index,
    accept_post_version, index_entry, next_index_generation, unpublish_entry,
};
pub use listing::{
    MAX_LISTED_RESPONSES, MyResponse, MyResponseRow, MyResponseState, MyResponses,
    WITHDRAWN_MESSAGE, Withdrawn, listing_since, listing_window_passed, my_responses, withdrawn,
};
pub use markdown::{Inline, Node, TextBlock, parse_text, to_subset_markdown};
pub use moderation::{
    DROP_FLOOR, Decision, Disposition, DropSet, FloodState, FloodStep, Gate, ModelsAllowed,
    ModerationFacts, PENDING_DISPOSITION, Reason, SafetyCode, SafetyOutcome, SorterOutcome,
    SorterOutput, SorterSchema, SorterSummary, before_models, check_safety, check_sorter, decide,
    flood_step, moderate,
};
pub use note::{Note, check_note};
pub use owner::{
    Draft, IndexChange, NextIndex, OwnerRules, SYNTHETIC_SLUG_PREFIX, SignableIndex, check_draft,
    date_findings, next_post_index, restored_draft, secret_findings, stored_version,
};
pub use page::{
    PageDiff, PageDraft, PageItem, SitePage, check_page, check_page_draft, page_diff,
    page_document, page_item_markdown, stored_page_version,
};
pub use page_index::{
    NextPageIndex, PageIndex, PageIndexChange, PageIndexEntry, PageUnpublishedEntry,
    SignablePageIndex, Slot, SlotChange, SlotChoice, accept_page_index, next_page_index,
    page_publish_diff, planned_slot_changes, slot_changes,
};
pub use page_public::{PageAddress, PublicPage, ServedPage, listed_page, public_page};
pub use post::{Post, check_post};
pub use public::{
    ACKNOWLEDGEMENT_MESSAGE, Acknowledgement, FeaturedList, HOW_TO_ANSWER, LatestItem, LatestPage,
    NOT_FOUND_MESSAGE, NotFound, PollCounts, PostAnswers, PublicAnswer, PublicNote, PublicPost,
    ReactionCounts, acknowledgement, featured, latest_empty, latest_page, not_found, poll_counts,
    public_note, public_post, reaction_counts,
};
pub use question::{
    DRAFT_CODE_DIGITS, DraftMark, MAX_QUESTION_TITLE_CHARS, PublishQuestion, SiteHost, asks_first,
    draft_host, publish_question, unpublish_page_question, unpublish_question, withdraw_question,
};
pub use rate::{
    INBOX_FULL_MESSAGE, LimitAnswer, SLOW_DOWN_MESSAGE, SenderCounts, check_response_limits,
    check_tally_limits,
};
pub use reader_text::{
    DisplayName, ReaderText, contains_legacy_entity, contains_link_like, name_skeleton,
};
pub use response::{
    DuplicateKey, DuplicateKeyKey, FeatureConsent, Response, check_response, duplicate_key,
};
pub use retention::{
    Retention, RetentionFacts, drop_count_expired, duplicate_key_expired, retention,
};
pub use search::{
    NoteRow, NoteState, SearchHit, SearchItem, SearchMatch, SearchPage, SearchSync,
    note_search_row, note_search_sync, note_search_text, post_search_text, search_page,
    search_sync, search_words, shown_note,
};
pub use sender::{Confirmation, IpKey, Sender, SenderKey, SenderKind, ip_key, sender_key};
pub use signed::{
    INDEX_ENVELOPE_TAG, IndexVerifyingKeys, MAX_SIGNED_INDEX_BYTES, MAX_SIGNED_PAGE_INDEX_BYTES,
    PAGE_INDEX_ENVELOPE_TAG, SignedIndexParts, accept_signed_page_index, accept_signed_post_index,
    assemble, index_at_least, page_index_at_least, page_signing_input, signing_input,
    split_signed_index, split_signed_page_index, verify_signed_index, verify_signed_page_index,
};
pub use tally::{
    Change, Reaction, Tallies, Vote, check_reaction, check_vote, poll_tallies, reaction_tallies,
    served_poll_tallies, set, tally,
};
pub use text::{
    Attribution, ChoiceLabel, CodeText, FrameText, LicenceName, PlainText, Question, Summary, Title,
};
pub use url::HttpsUrl;
