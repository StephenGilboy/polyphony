//! Triage suggestions, Priorities, the Priority cap and the Priority in
//! effect (D-93, D-101, D-102).

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::ContactError;
use crate::hints::HintResult;
use crate::ids::{CategoryId, TagId};
use crate::text::Summary;
use crate::vocabulary::Vocabulary;

/// How soon the Owner hears: Spam < Low < Normal < High < Urgent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    /// Stored as spam; never notified.
    Spam,
    /// In the inbox Tools only.
    Low,
    /// In the daily Digest.
    Normal,
    /// One email at once.
    High,
    /// One email at once; only a Known sender's Message can be Urgent.
    Urgent,
}

impl Priority {
    /// Every Priority, lowest first.
    pub const ALL: [Priority; 5] = [
        Self::Spam,
        Self::Low,
        Self::Normal,
        Self::High,
        Self::Urgent,
    ];

    /// The Priority's name, as it is serialised.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Spam => "spam",
            Self::Low => "low",
            Self::Normal => "normal",
            Self::High => "high",
            Self::Urgent => "urgent",
        }
    }
}

impl fmt::Display for Priority {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A Priority a suggestion, a Fit hint or a Category's default may name: Low
/// to Urgent. Spam is never suggested; it comes only from the spam flag or a
/// Blocked sender.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SuggestedPriority {
    /// Low.
    Low,
    /// Normal.
    Normal,
    /// High.
    High,
    /// Urgent.
    Urgent,
}

impl SuggestedPriority {
    /// Every suggested Priority, lowest first.
    pub const ALL: [SuggestedPriority; 4] = [Self::Low, Self::Normal, Self::High, Self::Urgent];

    /// The same level as a [`Priority`].
    pub fn priority(self) -> Priority {
        match self {
            Self::Low => Priority::Low,
            Self::Normal => Priority::Normal,
            Self::High => Priority::High,
            Self::Urgent => Priority::Urgent,
        }
    }

    pub(crate) fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.priority().as_str() == s)
    }
}

/// A checked Triage suggestion: everything in it is in the Vocabulary and
/// within limits. Obtained only from [`check_suggestion`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Suggestion {
    /// The model's Category.
    pub(crate) category: CategoryId,
    /// The model's Tags, sorted, each once.
    pub(crate) tags: Vec<TagId>,
    /// The model's suggested Priority.
    pub(crate) priority: SuggestedPriority,
    /// Whether the model thinks it is spam or abuse.
    pub(crate) spam: bool,
    /// The model's one-line summary. Machine output from a stranger's text.
    pub(crate) summary: Summary,
}

impl Suggestion {
    /// The model's Category.
    pub fn category(&self) -> &CategoryId {
        &self.category
    }
    /// The model's Tags.
    pub fn tags(&self) -> &[TagId] {
        &self.tags
    }
    /// The model's suggested Priority.
    pub fn priority(&self) -> SuggestedPriority {
        self.priority
    }
    /// The spam flag.
    pub fn spam(&self) -> bool {
        self.spam
    }
    /// The machine summary.
    pub fn summary(&self) -> &Summary {
        &self.summary
    }
}

/// Why a Message is Untriaged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum UntriagedWhy {
    /// Triage wasn't run (cap reached, model error, refusal).
    NotRun,
    /// The suggestion named Spam as its Priority; Spam is not a suggested
    /// Priority, so the whole suggestion was refused.
    SpamSuggested,
    /// The suggestion missed its schema or the Vocabulary.
    SchemaMiss,
}

/// The result of Triage: a checked suggestion, or Untriaged and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Triage {
    /// A suggestion that passed every check.
    Suggested {
        /// The suggestion.
        suggestion: Suggestion,
    },
    /// No usable suggestion.
    Untriaged {
        /// Why.
        why: UntriagedWhy,
        /// What the suggestion broke, for the Owner's eyes only.
        problems: Vec<ContactError>,
    },
}

impl Triage {
    /// Triage that wasn't run.
    pub fn not_run() -> Self {
        Self::Untriaged {
            why: UntriagedWhy::NotRun,
            problems: Vec::new(),
        }
    }
}

/// Checks a Triage suggestion's JSON against the Vocabulary. Any problem (a
/// Category or Tag not in it, a suggested Priority outside Low to Urgent,
/// too many Tags, an unknown field, a summary over its limit) makes the whole
/// suggestion invalid and the Message Untriaged.
pub fn check_suggestion(vocabulary: &Vocabulary, json: &str) -> Triage {
    let _ = (vocabulary, json);
    Triage::not_run()
}

/// The standing of a verified sender, from the Owner's lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Standing {
    /// No earlier Message handled, not Known, not Blocked.
    FirstTime,
    /// One of their earlier Messages was marked handled.
    Recognised,
    /// The Owner marked them as someone he knows.
    Known,
    /// The Owner blocked them.
    Blocked,
}

/// The facts Triage can't change. A chat sender carries no standing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(tag = "channel", rename_all = "snake_case")]
pub enum Facts {
    /// Sent through the chat's send card: at most Normal, whatever the config.
    Chat,
    /// Sent by a verified Visitor.
    Verified {
        /// The sender's standing.
        standing: Standing,
    },
}

/// The configured cap for first-time senders: Normal by default, or High.
/// Never Urgent.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema, Default,
)]
#[serde(rename_all = "snake_case")]
pub enum FirstTimeCap {
    /// Normal (the default).
    #[default]
    Normal,
    /// High.
    High,
}

/// The Owner's priority policy config.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema, Default)]
pub struct PolicyConfig {
    /// The cap for first-time verified senders.
    pub first_time_cap: FirstTimeCap,
}

/// Checks a policy config document: `{"first_time_cap": "normal" | "high"}`.
pub fn check_policy_config(json: &str) -> Result<PolicyConfig, Vec<ContactError>> {
    let _ = json;
    Err(Vec::new())
}

/// Which fact set a cap.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CapBy {
    /// A Known sender: Urgent.
    KnownSender,
    /// A Recognised sender: High.
    RecognisedSender,
    /// A first-time sender: the configured first-time cap.
    FirstTimeSender,
    /// A chat sender: Normal.
    ChatSender,
    /// A Blocked sender: Spam.
    BlockedSender,
}

/// The highest Priority a Message can have, and the fact that set it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct Cap {
    /// The highest Priority.
    pub priority: Priority,
    /// The fact that set it.
    pub by: CapBy,
}

/// The Priority cap: Urgent for a Known sender, High for a Recognised one,
/// the configured first-time cap for a first-time one, Normal for every chat
/// sender, Spam for a Blocked sender.
pub fn priority_cap(facts: Facts, config: &PolicyConfig) -> Cap {
    let _ = (facts, config);
    Cap {
        priority: Priority::Urgent,
        by: CapBy::KnownSender,
    }
}

/// One step that set or changed the Priority in effect.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "step", rename_all = "snake_case")]
pub enum Reason {
    /// Untriaged: the base is Normal.
    Untriaged {
        /// Why.
        why: UntriagedWhy,
    },
    /// A met Fit hint raised it.
    RaisedByFitHint {
        /// To this level.
        to: Priority,
    },
    /// A cap lowered it.
    Capped {
        /// The cap.
        cap: Cap,
    },
    /// The spam flag lowered it to Spam.
    SpamFlag,
}

/// The Priority in effect, with the cap, the Tags and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Decision {
    /// The Priority in effect.
    pub priority: Priority,
    /// The cap that held.
    pub cap: Cap,
    /// The suggestion's Tags and the met Fit hints' Tags, sorted, each once.
    pub tags: Vec<TagId>,
    /// Each step that changed the Priority, in order.
    pub reasons: Vec<Reason>,
    /// The Category the visitor chose: the one recorded, whose form the
    /// Answers were checked against and whose Fit hints applied.
    pub category: CategoryId,
    /// The model's Category, when it differs from the visitor's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_category: Option<CategoryId>,
}

/// The Priority in effect, by one rule in order (D-102): the valid
/// suggestion's Priority, or Normal when Untriaged; raised to the highest met
/// Fit hint of the visitor's chosen Category; lowered to the cap; Spam if the
/// spam flag is set; Spam for a Blocked sender. Confirmation is not an input.
pub fn decide_priority(
    triage: &Triage,
    hints: &HintResult,
    facts: Facts,
    config: &PolicyConfig,
    chosen: &CategoryId,
) -> Decision {
    let _ = (triage, hints, facts, config);
    Decision {
        priority: Priority::Urgent,
        cap: priority_cap(facts, config),
        tags: Vec::new(),
        reasons: Vec::new(),
        category: chosen.clone(),
        model_category: None,
    }
}
