//! Triage and notification (ANT-0004, ANT-0005's calls). `triage` decides
//! once and answers the Stored triage record; every later export reads it
//! back bound to its Stored Message, so no Priority is built or re-derived
//! in TypeScript (D-93, D-102).

use antiphon_core::limits::{MAX_SUGGESTED_TAGS, MAX_SUMMARY_CHARS};
use antiphon_core::{
    Decision, EmailInput, Facts, FloodState, FloodStep, MessageRef, Minute, NotifyConfig,
    NotifyState, OwnerEmail, Plan, PlanKind, Planned, PolicyConfig, Sender, Standing,
    StoredMessage, StoredTriage, Triage, check_suggestion, evaluate_hints, read_stored_message,
    read_stored_triage, render_owner_email, store_triage,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::caps::fit;
use crate::envelope::{BindingError, invalid_wire, stored_invalid, whole, written};
use crate::send::vocabulary;

/// What `triage` answers: the record's own Triage result (an Untriaged one
/// without problems, so no model text), its Decision, and the record's
/// bytes to store as given.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct TriageAnswer {
    /// The Triage result as stored.
    pub triage: Triage,
    /// The Decision: the Priority in effect, cap, Tags and reasons. For
    /// display and filtering only; nothing reads it back into a rule.
    pub decision: Decision,
    /// The Stored triage record's canonical bytes (UTF-8 JSON text).
    pub stored_triage: String,
}

/// What `notify` answers: the plan, and the email only when it is
/// Immediate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct NotifyAnswer {
    /// The notification plan.
    pub plan: Plan,
    /// The Owner's email, for an Immediate plan only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<OwnerEmail>,
}

/// The model's answer: `{"output": text}`, `{"not_run": true}`, or
/// `{"too_large": true}` for an output over `limits().model_output`, which
/// the Worker doesn't copy in.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ModelWire {
    output: Option<String>,
    not_run: Option<bool>,
    too_large: Option<bool>,
}

/// The facts the Worker counted: the sender's standing (verified senders
/// only) and today's day.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FactsWire {
    standing: Option<String>,
    today: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FloodWire {
    on: bool,
    alert_sent: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum PlannedWire {
    Immediate,
    Digest { at: u64 },
}

/// What the Worker counted for one notification.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StateWire {
    flood: FloodWire,
    already: Option<PlannedWire>,
    urgent_sent_today: u32,
}

fn wire<T: for<'de> Deserialize<'de>>(text: &str, argument: &str) -> Result<T, BindingError> {
    serde_json::from_str(text).map_err(|_| invalid_wire(argument))
}

fn flood(w: &FloodWire) -> FloodState {
    FloodState {
        on: w.on,
        alert_sent: w.alert_sent,
    }
}

fn standing(word: &str) -> Option<Standing> {
    match word {
        "first_time" => Some(Standing::FirstTime),
        "recognised" => Some(Standing::Recognised),
        "known" => Some(Standing::Known),
        "blocked" => Some(Standing::Blocked),
        _ => None,
    }
}

fn policy(text: &str) -> Result<PolicyConfig, BindingError> {
    antiphon_core::check_policy_config(text).map_err(|p| BindingError::refused("policy", p))
}

fn notify_config(text: &str) -> Result<NotifyConfig, BindingError> {
    antiphon_core::check_notify_config(text).map_err(|p| BindingError::refused("notify", p))
}

fn stored(text: &str) -> Result<StoredMessage, BindingError> {
    read_stored_message(text.as_bytes()).map_err(|_| stored_invalid("stored"))
}

fn record(text: &str, s: &StoredMessage) -> Result<StoredTriage, BindingError> {
    read_stored_triage(text.as_bytes(), s).map_err(|_| stored_invalid("triage"))
}

fn reference(text: &str) -> Result<MessageRef, BindingError> {
    MessageRef::try_from(text).map_err(|_| BindingError::InvalidReference)
}

pub(crate) fn triage_schema(v: &str) -> Result<Value, BindingError> {
    fit("triage_schema", &[("vocabulary", v)])?;
    let vocabulary = vocabulary(v)?;
    let categories: Vec<&str> = vocabulary
        .categories()
        .iter()
        .map(|c| c.id().as_str())
        .collect();
    let tags: Vec<&str> = vocabulary.tags().iter().map(|t| t.id.as_str()).collect();
    // Closed over the Vocabulary: what check_suggestion accepts, Low to
    // Urgent only (FU-099).
    Ok(json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["category", "tags", "priority", "spam", "summary"],
        "properties": {
            "category": {"type": "string", "enum": categories},
            "tags": {
                "type": "array",
                "items": {"type": "string", "enum": tags},
                "maxItems": MAX_SUGGESTED_TAGS,
                "uniqueItems": true
            },
            "priority": {"type": "string", "enum": ["low", "normal", "high", "urgent"]},
            "spam": {"type": "boolean"},
            "summary": {"type": "string", "minLength": 1, "maxLength": MAX_SUMMARY_CHARS}
        }
    }))
}

pub(crate) fn triage(
    v: &str,
    stored_text: &str,
    model: &str,
    facts: &str,
    policy_text: &str,
) -> Result<TriageAnswer, BindingError> {
    fit(
        "triage",
        &[
            ("vocabulary", v),
            ("stored", stored_text),
            ("model", model),
            ("facts", facts),
            ("policy", policy_text),
        ],
    )?;
    let model: ModelWire = wire(model, "model")?;
    let facts: FactsWire = wire(facts, "facts")?;
    let standing = match facts.standing.as_deref() {
        None => None,
        Some(word) => Some(standing(word).ok_or_else(|| invalid_wire("facts"))?),
    };
    let vocabulary = vocabulary(v)?;
    let policy = policy(policy_text)?;
    let s = stored(stored_text)?;
    let facts_now = match (s.sender(), standing) {
        (Sender::Chat(_), None) => Facts::Chat,
        (Sender::Verified(_), Some(standing)) => Facts::Verified { standing },
        _ => return Err(BindingError::InvalidStanding),
    };
    let result = match (model.output, model.not_run, model.too_large) {
        // An output over the core's cap that reaches here anyway is refused
        // by check_suggestion as too large: Untriaged, nothing of it kept.
        (Some(output), None, None) => check_suggestion(&vocabulary, &output),
        (None, Some(true), None) => Triage::not_run(),
        (None, None, Some(true)) => Triage::too_large(),
        _ => return Err(invalid_wire("model")),
    };
    let hints = evaluate_hints(&vocabulary, s.message(), antiphon_core::Day(facts.today));
    let (record, bytes) = store_triage(&s, &result, &hints, facts_now, &policy)
        // Unreachable: the facts were matched to the sender above.
        .map_err(|_| BindingError::Internal)?;
    Ok(TriageAnswer {
        // The record's own Triage: problems (model text) were dropped.
        triage: record.triage().clone(),
        decision: record.decision().clone(),
        stored_triage: written(bytes)?,
    })
}

pub(crate) fn flood_step(
    state: &str,
    arrivals: f64,
    notify: &str,
) -> Result<FloodStep, BindingError> {
    fit("flood_step", &[("state", state), ("notify", notify)])?;
    let state: FloodWire = wire(state, "state")?;
    let arrivals = whole(arrivals, u64::from(u32::MAX), "arrivals")?;
    let config = notify_config(notify)?;
    let arrivals = u32::try_from(arrivals).map_err(|_| BindingError::InvalidNumber {
        argument: "arrivals".to_owned(),
    })?;
    Ok(antiphon_core::flood_step(flood(&state), arrivals, &config))
}

fn email(
    v: &antiphon_core::Vocabulary,
    s: &StoredMessage,
    r: &StoredTriage,
    reference: &MessageRef,
) -> OwnerEmail {
    render_owner_email(&EmailInput {
        vocabulary: v,
        message: s.message(),
        reference,
        decision: r.decision(),
        triage: r.triage(),
        confirmation: s.confirmation(),
    })
}

/// The largest minute the binding takes, as in `after_send`.
const MAX_MINUTE: u64 = 1 << 40;

pub(crate) fn notify(
    v: &str,
    stored_text: &str,
    triage_text: &str,
    reference_text: &str,
    state: &str,
    notify: &str,
    now: f64,
) -> Result<NotifyAnswer, BindingError> {
    fit(
        "notify",
        &[
            ("vocabulary", v),
            ("stored", stored_text),
            ("triage", triage_text),
            ("reference", reference_text),
            ("state", state),
            ("notify", notify),
        ],
    )?;
    let reference = reference(reference_text)?;
    let state: StateWire = wire(state, "state")?;
    let now = Minute(whole(now, MAX_MINUTE, "now")?);
    let already = match state.already {
        None => None,
        Some(PlannedWire::Immediate) => Some(Planned::Immediate),
        Some(PlannedWire::Digest { at }) if at <= MAX_MINUTE => {
            Some(Planned::Digest { at: Minute(at) })
        }
        Some(PlannedWire::Digest { .. }) => return Err(invalid_wire("state")),
    };
    let notify_state = NotifyState {
        already,
        urgent_sent_today: state.urgent_sent_today,
    };
    let config = notify_config(notify)?;
    let vocabulary = vocabulary(v)?;
    let s = stored(stored_text)?;
    let r = record(triage_text, &s)?;
    let plan = antiphon_core::plan_notification(
        r.decision().priority(),
        now,
        &flood(&state.flood),
        &notify_state,
        &config,
    );
    let email =
        matches!(plan.kind, PlanKind::Immediate).then(|| email(&vocabulary, &s, &r, &reference));
    Ok(NotifyAnswer { plan, email })
}

pub(crate) fn owner_email(
    v: &str,
    stored_text: &str,
    triage_text: &str,
    reference_text: &str,
) -> Result<OwnerEmail, BindingError> {
    fit(
        "owner_email",
        &[
            ("vocabulary", v),
            ("stored", stored_text),
            ("triage", triage_text),
            ("reference", reference_text),
        ],
    )?;
    let reference = reference(reference_text)?;
    let vocabulary = vocabulary(v)?;
    let s = stored(stored_text)?;
    let r = record(triage_text, &s)?;
    Ok(email(&vocabulary, &s, &r, &reference))
}

pub(crate) fn check_policy_config(text: &str) -> Result<PolicyConfig, BindingError> {
    fit("check_policy_config", &[("policy", text)])?;
    policy(text)
}

pub(crate) fn check_notify_config(text: &str) -> Result<NotifyConfig, BindingError> {
    fit("check_notify_config", &[("notify", text)])?;
    notify_config(text)
}
