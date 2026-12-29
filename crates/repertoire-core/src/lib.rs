//! Repertoire's pure core: the lessons library (GLOSSARY.md, Library).
//!
//! Every rule about what a Lesson, Proposal or Sketch may hold, who may see a
//! Lesson, how Lessons change over time and how they are framed for a reader
//! lives here, so the Worker can only store and return what these rules
//! accept (D-343 to D-352). Every function is pure: no IO, no clock, no
//! randomness (D-30).
//!
//! # Errors never echo
//!
//! A [`RepertoireError`] carries a JSON path and a [`Rule`], never any part
//! of the input: no sample of a value, and no key the caller wrote. A path is
//! built only from field names this crate knows and list positions, so a
//! refused credential or private term is never logged or returned.
//!
//! # Ways in
//!
//! A [`RepertoireConfig`] comes only from [`check_config`], a [`Proposal`]
//! only from [`check_proposal`] and a [`SketchDraft`] only from
//! [`check_sketch`]; all take bytes, and checked types have no
//! `Deserialize`. A [`ClientLabel`] comes only from
//! [`ClientLabel::from_name`]. Stored values come back only through the
//! config-free readers of the bytes the core wrote: [`read_record`],
//! [`read_stored_proposal`] (a Proposal with its reference, client and day)
//! and [`read_sketch`].
//!
//! ```compile_fail
//! let c: repertoire_core::RepertoireConfig = serde_json::from_str("{}").unwrap();
//! ```
//!
//! ```compile_fail
//! let p: repertoire_core::Proposal = serde_json::from_str("{}").unwrap();
//! ```
//!
//! ```compile_fail
//! let s: repertoire_core::SketchDraft = serde_json::from_str("{}").unwrap();
//! ```
//!
//! # Framing
//!
//! [`render_lessons`] and [`render_sketches`] open every answer with
//! [`LIBRARY_FRAMING`] or [`SKETCH_FRAMING`] (D-346).
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod audience;
mod client;
mod config;
mod credentials;
mod curation;
mod error;
mod flags;
mod fold;
mod framing;
mod handed_in;
mod ids;
mod injection;
mod json;
mod labels;
mod lesson;
pub mod limits;
mod look_alikes;
mod pii;
mod reading;
mod review;
mod shareable;
mod site_rules;
mod sites;
mod sketch;
mod stored;
mod synthetic;
mod text;
mod theme_nets;
mod themes;
mod url;

pub use audience::{Audience, Lookup, PublishedView, View, Viewer, lookup, view, visible};
pub use client::{ClientLabel, ClientName};
pub use config::{
    Host, Licence, PrivateTerm, RepertoireConfig, ShelfName, SourceLabel, Theme, check_config,
};
pub use curation::{
    APPROVAL_FRAMING, ApprovalForm, AudienceChange, DeclineReason, FormChoice, FormField, FormItem,
    FormProperties, FormRefusal, FormSchema, FormSite, NEW_THEME_LIMIT, ObjectWord,
    PROPOSAL_FRAMING, SOURCE_RULE, WIDEN_FRAMING, WidenForm, approval_form, audience_change,
    framed_proposal, link_free, rewiden, widen_form,
};
pub use error::{RepertoireError, Rule};
pub use flags::{SECURITY_WORDS, security_change, touches};
pub use fold::fold;
pub use framing::{LIBRARY_FRAMING, SKETCH_FRAMING, render_lessons, render_sketches};
pub use handed_in::{
    AgentCaps, AgentText, EmptiedProposal, MadeBy, Origin, close_to_agents, compare_key,
    read_emptied_proposal,
};
pub use ids::{GroupId, ID_BITS, LessonId, ProposalRef, SketchRef};
pub use injection::{injection_net, joined_injection_net};
pub use labels::{
    LabelCheck, LabelRefusal, LabelsInUse, NewLabel, SourceStatus, close_labels, known_labels,
    label_check, new_label, new_label_fits, source_status,
};
pub use lesson::{
    AgentProposal, ApprovedText, Basis, Date, Evidence, FlagInput, Lesson, Month, NetInput,
    Proposal, Record, Supersede, SupersedeKind, WithdrawalReason, Withdrawn, check_agent_proposal,
    check_proposal, publish, read_record, withdraw,
};
pub use reading::{
    Closest, IndexRow, LessonSearch, RecordState, SearchAudiences, SearchMatch, SearchScope,
    SearchTable, duplicate_words, index_row, licence_line, render_library, search_scope,
    search_words, split_closest, viewer_for,
};
pub use review::{
    Boxes, InUse, PublishItem, ReviewChoice, ReviewItem, SiteBox, Ticked, Why, review_item,
};
pub use shareable::{shareable_link, shareable_net};
pub use site_rules::new_sites_fit;
pub use sites::{
    BoxKind, NewSite, Site, SiteCheck, SiteKind, SitesInUse, close_sites, known_sites, new_sites,
    site_checks, widen_checks,
};
pub use sketch::{Sketch, SketchDraft, SketchText, check_sketch, sketch_expired};
pub use stored::{StoredProposal, read_sketch, read_stored_proposal};
pub use synthetic::{Environment, Synthetic, deployable};
pub use text::{
    AppliesWhen, CodeProse, Described, Line, Prose, ReviewNote, SketchTitle, Title, WhatHappened,
    WhatWeLearned,
};
pub use themes::{NewTheme, ThemesInUse, close_themes, known_themes, new_themes};
pub use url::HttpsUrl;
