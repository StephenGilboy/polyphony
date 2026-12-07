//! The notification plan, flood mode and the Owner's email (D-94, D-97).

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::{MINUTES_PER_DAY, Minute};
use crate::error::{ContactError, Problems, Rule};
use crate::form::AnswerValue;
use crate::ids::MessageRef;
use crate::json;
use crate::limits::{
    MAX_CONFIG_BYTES, MAX_CONFIG_COUNT, MAX_EMAIL_BODY_CHARS, MAX_EMAIL_REQUEST_CHARS,
    MAX_LABEL_CHARS, MAX_LONG_CHARS,
};
use crate::message::{Confirmation, Message};
use crate::text::{cut, defang};
use crate::triage::{CapBy, Decision, Priority, Reason, Triage, UntriagedWhy};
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
    let root = json::read(json, MAX_CONFIG_BYTES)?;
    let mut p = Problems::new();
    let config = walk_notify_config(&mut p, &root);
    match config {
        Some(c) if p.is_empty() => Ok(c),
        _ => Err(p.into_vec()),
    }
}

fn walk_notify_config(p: &mut Problems, v: &json::J) -> Option<NotifyConfig> {
    let obj = json::object(
        p,
        v,
        "$",
        &["flood_on", "flood_off", "urgent_daily_cap", "digest_minute"],
        &[],
    )?;
    let count = |p: &mut Problems, name: &str| {
        obj.get(name)
            .and_then(|v| json::int(p, v, &format!("$.{name}"), 0, MAX_CONFIG_COUNT))
            .and_then(|n| u32::try_from(n).ok())
    };
    let flood_on = count(p, "flood_on");
    let flood_off = count(p, "flood_off");
    let urgent_daily_cap = count(p, "urgent_daily_cap");
    let last_minute = i64::try_from(MINUTES_PER_DAY).unwrap_or(1_440) - 1;
    let digest_minute = obj
        .get("digest_minute")
        .and_then(|v| json::int(p, v, "$.digest_minute", 0, last_minute))
        .and_then(|n| u16::try_from(n).ok());
    if let (Some(on), Some(off)) = (flood_on, flood_off)
        && off > on
    {
        p.push(ContactError::with_sample(
            "$.flood_off",
            Rule::ReleaseAboveFlood,
            &off.to_string(),
        ));
        return None;
    }
    Some(NotifyConfig {
        flood_on: flood_on?,
        flood_off: flood_off?,
        urgent_daily_cap: urgent_daily_cap?,
        digest_minute: digest_minute?,
    })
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
    if !state.on {
        if arrivals_in_window > config.flood_on {
            return FloodStep {
                state: FloodState {
                    on: true,
                    alert_sent: true,
                },
                alert: Some(FloodAlert),
            };
        }
        return FloodStep {
            state: FloodState::default(),
            alert: None,
        };
    }
    if arrivals_in_window < config.flood_off {
        return FloodStep {
            state: FloodState::default(),
            alert: None,
        };
    }
    FloodStep {
        state: FloodState {
            on: true,
            alert_sent: true,
        },
        alert: (!state.alert_sent).then_some(FloodAlert),
    }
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
    let digest = PlanKind::Digest {
        at: next_digest(now, config.digest_minute),
    };
    let (kind, reason) = if state.already.is_some() {
        (PlanKind::Nothing, PlanReason::AlreadyNotified)
    } else {
        match priority {
            Priority::Spam => (PlanKind::Nothing, PlanReason::Spam),
            Priority::Low => (PlanKind::InboxOnly, PlanReason::Low),
            Priority::Normal => (digest, PlanReason::Normal),
            Priority::High | Priority::Urgent => {
                if flood.on {
                    (digest, PlanReason::FloodMode)
                } else if priority == Priority::Urgent
                    && state.urgent_sent_today >= config.urgent_daily_cap
                {
                    (digest, PlanReason::UrgentDailyCap)
                } else {
                    (PlanKind::Immediate, PlanReason::Immediate)
                }
            }
        }
    };
    Plan { kind, reason }
}

/// The first Digest minute at or after `now`.
fn next_digest(now: Minute, digest_minute: u16) -> Minute {
    let day_start = now.0 - now.0 % MINUTES_PER_DAY;
    let at = day_start + u64::from(digest_minute);
    Minute(if at < now.0 { at + MINUTES_PER_DAY } else { at })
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
    /// The decision. The sender's label (verified Visitor or chat visitor)
    /// comes from it: its cap was set from the [`Facts`](crate::Facts), so
    /// the email can't say otherwise.
    pub decision: &'a Decision,
    /// The Triage result, for the machine summary.
    pub triage: &'a Triage,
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
    let m = input.message;
    let d = input.decision;
    let category = input.vocabulary.category(m.category().as_str());
    let label = category.map_or("Unknown Category", |c| c.label().as_str());
    let subject = format!(
        "New {} Message: {}",
        title(d.priority),
        cut(label, MAX_LABEL_CHARS)
    );
    let one_line = |s: &str, max: usize| defang(&s.replace('\n', " "), max, false);
    let mut lines = vec![
        format!("Reference: {}", input.reference.as_str()),
        format!("Category: {label} (chosen by the sender)"),
    ];
    if let Some(model) = &d.model_category {
        let model_label = input
            .vocabulary
            .category(model.as_str())
            .map_or(model.as_str(), |c| c.label().as_str());
        lines.push(format!("Category suggested by Triage: {model_label}"));
    }
    lines.push(format!("Priority: {}", title(d.priority)));
    let why: Vec<String> = d.reasons.iter().map(reason).collect();
    lines.push(format!(
        "Why: {}",
        if why.is_empty() {
            "as suggested by Triage".to_owned()
        } else {
            why.join("; ")
        }
    ));
    let tags: Vec<&str> = d
        .tags
        .iter()
        .map(|t| {
            input
                .vocabulary
                .tag(t.as_str())
                .map_or(t.as_str(), |t| t.label.as_str())
        })
        .collect();
    lines.push(format!(
        "Tags: {}",
        if tags.is_empty() {
            "none".to_owned()
        } else {
            tags.join(", ")
        }
    ));
    lines.push(
        if d.cap.by == CapBy::ChatSender {
            "Sender: chat visitor (unverified)"
        } else {
            "Sender: verified Visitor"
        }
        .to_owned(),
    );
    lines.push(format!(
        "Confirmed in their own client: {}",
        match input.confirmation {
            Confirmation::Confirmed => "yes",
            Confirmation::Unconfirmed => "no",
        }
    ));
    lines.push(format!(
        "Name (stated): {}",
        one_line(m.name().stated().as_str(), 200)
    ));
    if let Some(o) = m.organisation() {
        lines.push(format!(
            "Organisation (stated): {}",
            one_line(o.stated().as_str(), 200)
        ));
    }
    if let Some(r) = m.role() {
        lines.push(format!(
            "Role (stated): {}",
            one_line(r.stated().as_str(), 200)
        ));
    }
    if let Some(r) = m.reply_to() {
        lines.push(format!(
            "Reply contact (unverified): {}",
            one_line(r.as_str(), 600)
        ));
    }
    if let Some(c) = category {
        for f in c.form().fields() {
            let Some(answer) = m.answers().get(&f.id) else {
                continue;
            };
            let value = match answer {
                AnswerValue::ShortText { value } => one_line(value.as_str(), 200),
                AnswerValue::LongText { value } => one_line(value.as_str(), MAX_LONG_CHARS),
                AnswerValue::WholeNumber { value } => value.to_string(),
                AnswerValue::MoneyRange { from, to, currency } => {
                    format!("{from} to {to} {}", currency.code())
                }
                AnswerValue::Date { value, .. } => value.clone(),
                AnswerValue::Choice { value } => option_label(f, value.as_str()),
                AnswerValue::Choices { value } => value
                    .iter()
                    .map(|v| option_label(f, v.as_str()))
                    .collect::<Vec<_>>()
                    .join(", "),
                AnswerValue::Link { value } => one_line(value.as_str(), 600),
                AnswerValue::YesNo { value } => if *value { "yes" } else { "no" }.to_owned(),
            };
            lines.push(format!("{}: {value}", f.label.as_str()));
        }
    }
    match input.triage {
        Triage::Suggested { suggestion } => lines.push(format!(
            "Summary (machine): {}",
            one_line(suggestion.summary().as_str(), 300)
        )),
        Triage::Untriaged { why, .. } => {
            lines.push(format!(
                "Summary (machine): none, Untriaged ({})",
                untriaged(*why)
            ));
        }
    }
    lines.push(String::new());
    lines.push("Message (the start, in the sender's words):".to_owned());
    lines.push(defang(m.request().as_str(), MAX_EMAIL_REQUEST_CHARS, true));
    OwnerEmail {
        subject,
        body: cut(&lines.join("\n"), MAX_EMAIL_BODY_CHARS),
    }
}

fn title(p: Priority) -> &'static str {
    match p {
        Priority::Spam => "Spam",
        Priority::Low => "Low",
        Priority::Normal => "Normal",
        Priority::High => "High",
        Priority::Urgent => "Urgent",
    }
}

fn untriaged(why: UntriagedWhy) -> &'static str {
    match why {
        UntriagedWhy::NotRun => "Triage was not run",
        UntriagedWhy::SpamSuggested => "suggestion refused: Spam is not a suggested Priority",
        UntriagedWhy::SchemaMiss => "suggestion refused: schema miss",
    }
}

fn reason(r: &Reason) -> String {
    match r {
        Reason::Untriaged { why } => format!("Untriaged, so Normal ({})", untriaged(*why)),
        Reason::RaisedByFitHint { to } => format!("raised to {} by a Fit hint", title(*to)),
        Reason::Capped { cap } => format!(
            "capped at {}: {}",
            title(cap.priority),
            match cap.by {
                CapBy::KnownSender => "Known sender",
                CapBy::RecognisedSender => "Recognised sender",
                CapBy::FirstTimeSender => "first-time sender",
                CapBy::ChatSender => "chat sender",
                CapBy::BlockedSender => "Blocked sender",
            }
        ),
        Reason::SpamFlag => "Triage flagged it as spam".to_owned(),
    }
}

fn option_label(f: &crate::form::Field, id: &str) -> String {
    f.kind
        .options()
        .iter()
        .find(|o| o.id.as_str() == id)
        .map_or_else(|| id.to_owned(), |o| o.label.as_str().to_owned())
}
