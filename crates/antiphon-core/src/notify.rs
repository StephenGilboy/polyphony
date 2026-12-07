//! The notification plan, flood mode and the Owner's email (D-94, D-97).

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::Minute;
use crate::error::ContactError;
use crate::ids::MessageRef;
use crate::message::{Confirmation, Message};
use crate::triage::{Decision, Priority, Triage};
use crate::vocabulary::Vocabulary;

/// The Owner's notification config. Every value comes from config (D-06);
/// none is a constant in code. Obtained only from [`check_notify_config`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct NotifyConfig {
    /// Flood mode turns on when arrivals in the window are above this.
    pub(crate) flood_on: u32,
    /// Flood mode turns off when arrivals in the window are below this.
    pub(crate) flood_off: u32,
    /// The most immediate Urgent emails per day. 0: every Urgent Message
    /// joins the Digest.
    pub(crate) urgent_daily_cap: u32,
    /// The minute of the UTC day the Digest goes out, 0 to 1439.
    pub(crate) digest_minute: u16,
}

/// Checks a notification config: `flood_on`, `flood_off`,
/// `urgent_daily_cap` and `digest_minute`, refusing a release threshold
/// above the flood threshold and a Digest minute outside the day.
pub fn check_notify_config(json: &str) -> Result<NotifyConfig, Vec<ContactError>> {
    let _ = json;
    Err(Vec::new())
}

/// Flood mode's state, kept by the shell between calls.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, JsonSchema)]
pub struct FloodState {
    /// Whether flood mode is on.
    pub on: bool,
    /// Whether this flood's alert was planned. Stays true until flood mode
    /// turns off.
    pub alert_sent: bool,
}

/// The one alert to the Owner that a flood began.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct FloodAlert;

/// What one flood step decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct FloodStep {
    /// The new state.
    pub state: FloodState,
    /// The alert to send, at most one per flood.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alert: Option<FloodAlert>,
}

/// One flood step, given the arrivals across all senders in the window
/// (counted by the shell): on above `flood_on`, with one alert per flood;
/// off below `flood_off`.
pub fn flood_step(state: FloodState, arrivals_in_window: u32, config: &NotifyConfig) -> FloodStep {
    let _ = (arrivals_in_window, config);
    FloodStep { state, alert: None }
}

/// A Notification already planned for a Message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Planned {
    /// One email at once.
    Immediate,
    /// A line in the Digest at this minute.
    Digest {
        /// When the Digest goes out.
        at: Minute,
    },
}

/// The notification state the shell passes in for one Message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, JsonSchema)]
pub struct NotifyState {
    /// The Message's prior Notification record, if any.
    pub already: Option<Planned>,
    /// Immediate Urgent emails sent today (only sent emails count).
    pub urgent_sent_today: u32,
}

/// What to do about one Message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlanKind {
    /// One email at once.
    Immediate,
    /// A line in the next Digest.
    Digest {
        /// When the Digest goes out.
        at: Minute,
    },
    /// In the inbox Tools only.
    InboxOnly,
    /// Nothing.
    Nothing,
}

/// Why the plan is what it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PlanReason {
    /// The Message was already notified; retries never notify twice.
    AlreadyNotified,
    /// Spam is never notified.
    Spam,
    /// Low is in the inbox Tools only.
    Low,
    /// Normal joins the daily Digest.
    Normal,
    /// High and Urgent are sent at once.
    Immediate,
    /// Flood mode moved an immediate email into the Digest.
    FloodMode,
    /// The Urgent daily cap moved an immediate email into the Digest.
    UrgentDailyCap,
}

/// The notification plan for one Message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct Plan {
    /// What to do.
    pub kind: PlanKind,
    /// Why.
    pub reason: PlanReason,
}

impl Plan {
    /// The Notification to record, when the plan is one.
    pub fn planned(&self) -> Option<Planned> {
        match self.kind {
            PlanKind::Immediate => Some(Planned::Immediate),
            PlanKind::Digest { at } => Some(Planned::Digest { at }),
            PlanKind::InboxOnly | PlanKind::Nothing => None,
        }
    }
}

/// The notification plan: a Message already notified gets nothing;
/// otherwise Urgent and High are sent at once, Normal joins the next Digest
/// at or after `now`, Low is inbox only and Spam gets nothing. Flood mode and
/// the Urgent daily cap only move an immediate email into the Digest.
pub fn plan_notification(
    priority: Priority,
    now: Minute,
    flood: &FloodState,
    state: &NotifyState,
    config: &NotifyConfig,
) -> Plan {
    let _ = (priority, now, flood, state, config);
    Plan {
        kind: PlanKind::Immediate,
        reason: PlanReason::Immediate,
    }
}

/// Everything an Owner email about one Message shows.
#[derive(Debug, Clone, Copy)]
pub struct EmailInput<'a> {
    /// The Vocabulary, for labels.
    pub vocabulary: &'a Vocabulary,
    /// The Message.
    pub message: &'a Message,
    /// Its reference.
    pub reference: &'a MessageRef,
    /// The decision.
    pub decision: &'a Decision,
    /// The Triage result, for the machine summary.
    pub triage: &'a Triage,
    /// Whether the sender is a verified Visitor (or a chat visitor).
    pub verified: bool,
    /// Whether the sender confirmed it.
    pub confirmation: Confirmation,
}

/// A plain-text email to the Owner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct OwnerEmail {
    /// Fixed wording, the Priority and the Category label only.
    pub subject: String,
    /// Plain text, defanged, capped.
    pub body: String,
}

/// Renders the Owner's email about one Message.
pub fn render_owner_email(input: &EmailInput<'_>) -> OwnerEmail {
    let _ = input;
    OwnerEmail {
        subject: String::new(),
        body: String::new(),
    }
}
