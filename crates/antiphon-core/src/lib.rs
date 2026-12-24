//! Antiphon's pure core: Messages, Intake forms, Triage suggestions, the
//! priority policy, the notification plan, flood mode and retention. See
//! GLOSSARY.md (Contact).
//!
//! A stranger's words can change what a Message says about itself, never how
//! fast it reaches the Owner or what anyone is asked. Every function is pure:
//! no IO, no clock, no randomness (D-03, D-30). Today, now, Message
//! references and nonces are arguments; every threshold, cap and window is
//! config passed in (D-06).
//!
//! # Ways in
//!
//! A [`Vocabulary`], [`Message`] or [`Suggestion`] can only be obtained from
//! [`check_vocabulary`], [`check_message`] / [`check_elicited_reply`] or
//! [`check_suggestion`]. Each reads JSON strictly: a byte cap derived from
//! the [`limits`], a nesting cap, no duplicate key, no `__proto__`,
//! `constructor` or `prototype` key, no unknown field, whole numbers only,
//! text without refused characters (`counterpoint::refused`), and ids in
//! their one canonical form. Every problem comes back with its JSON path and
//! rule, up to [`MAX_PROBLEMS`](limits::MAX_PROBLEMS).
//!
//! ```compile_fail
//! let vocabulary: antiphon_core::Vocabulary = serde_json::from_str("{}").unwrap();
//! ```
//!
//! # Terms used in the docs
//!
//! - **Answers** ([`Answers`]): a Message's checked values by Field id, with
//!   the revision of the form they were checked against.
//! - **Plain text** ([`PlainText`]): one line of Owner text with no link, no
//!   email address and no refused character. Every label, help text and
//!   Closing line is plain text.
//! - **Duplicate key** ([`DuplicateKey`]): the sender and the normalised
//!   request text, hashed. Text itself is kept exactly as written (no
//!   Unicode normalisation), so composed and decomposed spellings of the
//!   same words give different keys.
//! - **Claim** ([`ConfirmClaim`]): what a `requestState` binds. The shell
//!   signs and verifies it; the core decides.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod calendar;
mod confirm;
mod correction;
mod digest;
mod error;
mod form;
mod hints;
mod ids;
mod inbox;
mod intake;
mod json;
pub mod limits;
mod mark;
mod message;
mod notify;
mod publication;
mod retention;
mod stored;
mod stored_triage;
mod text;
mod triage;
mod vocabulary;

pub use calendar::{Day, Days, MINUTES_PER_DAY, Minute, Minutes};
pub use confirm::{ClaimRefusal, ConfirmClaim, Expected, Nonce, check_claim};
pub use correction::{
    Effective, InEffect, SetBy, StoredCorrection, correct, in_effect, read_stored_correction,
};
pub use error::{ContactError, Rule};
pub use form::{AnswerValue, Answers, ChoiceOption, Currency, Field, FieldKind, IntakeForm};
pub use hints::{Condition, FitHint, HintResult, evaluate_hints};
pub use ids::{CategoryId, ChatSession, FieldId, FormRevision, MessageRef, OptionId, TagId};
pub use inbox::{
    InboxEntry, LabelledAnswer, OwnerView, SenderWords, StatedSender, TriageView, inbox_entry,
    owner_view,
};
pub use intake::{
    Acknowledgement, DELIVERED, Gap, GapKind, Intake, acknowledgement, elicitation_schema, intake,
};
pub use mark::{Mark, marked_sender, standing};
pub use message::{
    Confirmation, DuplicateKey, Message, MessageHash, Sender, Stated, check_elicited_reply,
    check_message, duplicate_key, normalised_text,
};
pub use notify::{
    EmailInput, FloodAlert, FloodState, FloodStep, NotifyConfig, NotifyState, OwnerEmail, Plan,
    PlanKind, PlanReason, Planned, check_notify_config, flood_step, plan_notification,
    render_owner_email,
};
pub use publication::{CategoryForm, PublicChange, category_forms, public_changes};
pub use retention::{
    HANDLED_KEEP_DAYS, MessageDates, RETENTION_PERIODS, RetentionCutoffs, RetentionPeriods,
    SPAM_KEEP_DAYS, UNHANDLED_KEEP_DAYS, deletion_day, retention_cutoffs,
};
pub use stored::{StoredMessage, read_stored_message, store_message};
pub use stored_triage::{StoredTriage, read_stored_triage, store_triage};
pub use text::{
    ClosingLine, EmailAddress, Help, Label, Link, LongText, PlainText, ReplyContact, RequestText,
    ShortText, Summary, Text, contains_email_address, contains_link, defang,
};
pub use triage::{
    Cap, CapBy, Decision, Facts, FirstTimeCap, PolicyConfig, Priority, Reason, Standing,
    SuggestedPriority, Suggestion, Triage, UntriagedWhy, check_policy_config, check_suggestion,
    decide_priority, priority_cap,
};
pub use vocabulary::{
    Category, PublicCategory, PublicForm, Tag, Vocabulary, check_vocabulary, public_categories,
    public_form,
};
