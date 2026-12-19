//! The Disposition rule (D-114, D-131): what the safety classifier's and the
//! sorter's output mean for a Response, muting, the moderation cap and flood
//! mode.
//!
//! The Response's text, kind and sender are **not inputs** of [`decide`], so
//! nothing a stranger writes can argue for a Disposition (B15). Model output
//! is read strictly; anything outside its schema is a schema miss, and a miss
//! is Held, never Dropped or Collected. Only a drop can come from either
//! model; Collected needs the safety model's `safe`.
//!
//! [`before_models`] decides whether the models run at all; only it makes a
//! [`ModelsAllowed`], and [`decide`] needs one, so the gate can't be skipped.
//! [`moderate`] runs both in order and is the one call the wasm binding
//! exposes for a Disposition (FUG-0002, D-30).
//!
//! ```compile_fail
//! // ModelsAllowed has no Clone, Copy, Default or serde: it can't be made up
//! // or duplicated.
//! fn dup(a: &fugue_core::ModelsAllowed) -> fugue_core::ModelsAllowed { a.clone() }
//! ```
//!
//! ```compile_fail
//! let a: fugue_core::ModelsAllowed = Default::default();
//! ```
//!
//! ```compile_fail
//! let a: fugue_core::ModelsAllowed = serde_json::from_str("null").unwrap();
//! ```

use std::collections::BTreeSet;
use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::FugueConfig;
use crate::error::Rule;
use crate::json::{self, J};
use crate::limits::{
    MAX_SAFETY_BYTES, MAX_SORTER_BYTES, MAX_SORTER_SUMMARY_CHARS, MAX_SUMMARY_CHARS,
};
use crate::reader_text::replace_links;
use crate::text::{no_markup, shape};

/// What moderation made of a Response (D-114).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Disposition {
    /// Deleted at once; only a count and a short-lived hash remain.
    Dropped,
    /// Waits for the Owner.
    Held,
    /// Clearly constructive and safe.
    Collected,
}

/// The `disposition` a stored Response has before moderation decides one
/// (FUG-0005): never a [`Disposition`], so nothing can read it as a verdict.
/// Moderation (FUG-0006) replaces it.
pub const PENDING_DISPOSITION: &str = "pending";

/// One of the safety classifier's category codes, S1 to S14 (Llama Guard 3).
/// A closed set: a successor model's new code is a schema miss.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
pub enum SafetyCode {
    /// Violent crimes.
    S1,
    /// Non-violent crimes, including threats and intimidation.
    S2,
    /// Sex-related crimes, including sexual harassment.
    S3,
    /// Child sexual exploitation.
    S4,
    /// Defamation.
    S5,
    /// Specialised advice.
    S6,
    /// Privacy.
    S7,
    /// Intellectual property.
    S8,
    /// Indiscriminate weapons.
    S9,
    /// Hate.
    S10,
    /// Suicide and self-harm: always Held, never in the drop set (D-131).
    S11,
    /// Sexual content.
    S12,
    /// Elections.
    S13,
    /// Code interpreter abuse.
    S14,
}

const CODES: [SafetyCode; 14] = [
    SafetyCode::S1,
    SafetyCode::S2,
    SafetyCode::S3,
    SafetyCode::S4,
    SafetyCode::S5,
    SafetyCode::S6,
    SafetyCode::S7,
    SafetyCode::S8,
    SafetyCode::S9,
    SafetyCode::S10,
    SafetyCode::S11,
    SafetyCode::S12,
    SafetyCode::S13,
    SafetyCode::S14,
];

/// The codes every drop set holds: hate (S10), threats (S2), sexual
/// harassment (S3) and violence (S1), where Llama Guard 3 puts D-114's floor.
pub const DROP_FLOOR: [SafetyCode; 4] = [
    SafetyCode::S1,
    SafetyCode::S2,
    SafetyCode::S3,
    SafetyCode::S10,
];

impl SafetyCode {
    /// Exactly `S` then 1 to 14 without a leading zero.
    pub fn parse(s: &str) -> Option<Self> {
        let digits = s.strip_prefix('S')?;
        if digits.is_empty()
            || digits.starts_with('0')
            || !digits.bytes().all(|b| b.is_ascii_digit())
        {
            return None;
        }
        let n: usize = digits.parse().ok()?;
        n.checked_sub(1).and_then(|i| CODES.get(i)).copied()
    }
}

impl fmt::Display for SafetyCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

/// The safety codes whose unsafe verdict drops a Response. Only
/// [`check_config`](crate::check_config) makes one: it always holds
/// [`DROP_FLOOR`] and never S11.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct DropSet(BTreeSet<SafetyCode>);

impl DropSet {
    pub(crate) fn new(codes: Vec<SafetyCode>) -> Result<Self, Rule> {
        let set: BTreeSet<SafetyCode> = codes.into_iter().collect();
        if set.contains(&SafetyCode::S11) {
            return Err(Rule::SelfHarmInDropSet);
        }
        if !DROP_FLOOR.iter().all(|c| set.contains(c)) {
            return Err(Rule::DropFloorMissing);
        }
        Ok(Self(set))
    }
    /// Whether `code` is in the set.
    pub fn contains(&self, code: SafetyCode) -> bool {
        self.0.contains(&code)
    }
    /// The codes, in order.
    pub fn codes(&self) -> impl Iterator<Item = SafetyCode> + '_ {
        self.0.iter().copied()
    }
}

/// Flood mode's state, kept by the shell between Responses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, JsonSchema)]
pub struct FloodState {
    /// Whether flood mode is on.
    pub on: bool,
    /// Whether this flood's alert was sent.
    pub alert_sent: bool,
}

/// What one flood step decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct FloodStep {
    /// The new state.
    pub state: FloodState,
    /// Whether to send the alert now: at most one per flood.
    pub alert: bool,
}

/// The facts the shell counts before the models run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct ModerationFacts {
    /// Whether the sender (by sender key) is muted.
    pub muted: bool,
    /// The sender's Dropped Responses in the drop-count window, this one not
    /// counted.
    pub drops_in_window: u64,
    /// Moderation model calls made today, across everyone.
    pub model_calls_today: u64,
    /// Flood mode's state after this arrival's step.
    pub flood: FloodState,
}

/// Why a Disposition was given.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    /// The sender is muted.
    Muted,
    /// The sender's drops passed the mute threshold; mute them now.
    MuteThreshold,
    /// Flood mode is on.
    Flood,
    /// The daily moderation cap is reached.
    ModerationCap,
    /// A model's output was outside its schema, or missing.
    SchemaMiss,
    /// The safety model named a drop-set code.
    DropSetCode,
    /// The safety model named S11, self-harm: a person reads it (D-131).
    SelfHarm,
    /// Spam at or over the drop level.
    Spam,
    /// The sorter flagged harassment and config says drop.
    HarassmentDropped,
    /// The safety model named codes outside the drop set.
    OtherUnsafe,
    /// The sorter flagged harassment and config says hold.
    HarassmentHeld,
    /// Safe, not spam, on topic and constructive.
    Constructive,
    /// Not clearly constructive.
    NotClearly,
}

/// Whether to run the models, or the Disposition without them.
#[derive(Debug)]
pub enum Gate {
    /// No model call: the Disposition is already decided.
    Skip {
        /// The Disposition.
        disposition: Disposition,
        /// Why.
        reason: Reason,
        /// Whether the shell mutes the sender now (by sender key).
        mute: bool,
    },
    /// Call both models, then [`decide`] with this.
    RunModels(ModelsAllowed),
}

/// Proof that [`before_models`] said to run the models. Only it makes one;
/// [`decide`] takes it by value. Derives nothing but `Debug`.
#[derive(Debug)]
pub struct ModelsAllowed {
    _private: (),
}

/// What the safety classifier said, read strictly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SafetyOutcome {
    /// Safe, with no codes.
    Safe,
    /// Unsafe, with one or more codes.
    Unsafe(BTreeSet<SafetyCode>),
    /// Anything else.
    SchemaMiss,
}

/// The sorter's checked output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SorterOutput {
    /// How spammy, 0 to 100.
    pub spam: u8,
    /// How on topic, 0 to 100.
    pub on_topic: u8,
    /// How constructive, 0 to 100.
    pub constructive: u8,
    /// The one-line summary, cleaned.
    pub summary: SorterSummary,
    /// Whether it flags harassment the safety model has no code for.
    pub harassment: bool,
}

/// The sorter's summary for the Owner: one line, no markup, links and email
/// addresses replaced with markers, at most `MAX_SUMMARY_CHARS`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct SorterSummary(pub(crate) String);

impl SorterSummary {
    /// The summary.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The sorter's output schema, as FUG-0006 hands it to JSON mode: the same
/// schema [`check_sorter`] reads. Exported as `schema/sorter_output.schema.json`.
#[derive(Debug, Clone, PartialEq, Eq, JsonSchema)]
#[schemars(deny_unknown_fields)]
pub struct SorterSchema {
    /// How spammy the Response is, a whole number from 0 to 100.
    #[schemars(range(min = 0, max = 100))]
    pub spam: u8,
    /// How on topic for the Post, 0 to 100.
    #[schemars(range(min = 0, max = 100))]
    pub on_topic: u8,
    /// How constructive, 0 to 100; civil disagreement is constructive.
    #[schemars(range(min = 0, max = 100))]
    pub constructive: u8,
    /// One line for the Owner: what the Response says. No markup.
    #[schemars(length(min = 1, max = crate::limits::MAX_SORTER_SUMMARY_CHARS))]
    pub summary: String,
    /// Whether it harasses someone (abuse aimed at a person, not at ideas).
    pub harassment: Option<bool>,
}

/// What the sorter said, read strictly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SorterOutcome {
    /// In schema.
    Scored(SorterOutput),
    /// Anything else.
    SchemaMiss,
}

/// A Disposition and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Decision {
    /// The Disposition.
    pub disposition: Disposition,
    /// Why.
    pub reason: Reason,
    /// Whether the shell mutes the sender now (by sender key).
    pub mute: bool,
    /// The sorter's summary, when it ran and was in schema.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<SorterSummary>,
}

/// The gate before the models, in order: muted gives Dropped; more drops in
/// the window than `mute_after_drops` gives Dropped and mute; flood on gives
/// Held; the moderation cap reached gives Held; otherwise run the models.
pub fn before_models(facts: &ModerationFacts, config: &FugueConfig) -> Gate {
    let m = config.moderation();
    let skip = |disposition, reason, mute| Gate::Skip {
        disposition,
        reason,
        mute,
    };
    if facts.muted {
        skip(Disposition::Dropped, Reason::Muted, false)
    } else if facts.drops_in_window > m.mute_after_drops {
        skip(Disposition::Dropped, Reason::MuteThreshold, true)
    } else if facts.flood.on {
        skip(Disposition::Held, Reason::Flood, false)
    } else if facts.model_calls_today >= m.daily_call_cap {
        skip(Disposition::Held, Reason::ModerationCap, false)
    } else {
        Gate::RunModels(ModelsAllowed { _private: () })
    }
}

/// A set of one or more codes, none twice; `None` otherwise.
fn code_set<'a>(items: impl IntoIterator<Item = &'a str>) -> Option<BTreeSet<SafetyCode>> {
    let mut set = BTreeSet::new();
    for item in items {
        if !set.insert(SafetyCode::parse(item)?) {
            return None;
        }
    }
    (!set.is_empty()).then_some(set)
}

/// The object form: `{"safe": true}` with no or empty `categories`, or
/// `{"safe": false, "categories": [codes]}`; nothing else.
fn safety_object(pairs: &[(String, J)]) -> Option<SafetyOutcome> {
    if pairs.iter().any(|(k, _)| k != "safe" && k != "categories") {
        return None;
    }
    let get = |name: &str| pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v);
    let codes: Vec<&str> = match get("categories") {
        None => Vec::new(),
        Some(J::Arr(items)) => items
            .iter()
            .map(|v| match v {
                J::Str(s) => Some(s.as_str()),
                _ => None,
            })
            .collect::<Option<_>>()?,
        Some(_) => return None,
    };
    match get("safe")? {
        J::Bool(true) if codes.is_empty() => Some(SafetyOutcome::Safe),
        J::Bool(false) => code_set(codes).map(SafetyOutcome::Unsafe),
        _ => None,
    }
}

fn is_line_space(c: char) -> bool {
    c == ' ' || c == '\t'
}

/// The string form: `safe`, or `unsafe` then one line of codes separated by
/// `,`; surrounding whitespace and spaces or tabs at line ends trimmed.
fn safety_string(s: &str) -> Option<SafetyOutcome> {
    let trimmed = s.trim_matches(|c| is_line_space(c) || c == '\n');
    let lines: Vec<&str> = trimmed
        .split('\n')
        .map(|l| l.trim_matches(is_line_space))
        .collect();
    match lines.as_slice() {
        ["safe"] => Some(SafetyOutcome::Safe),
        ["unsafe", codes] => {
            let items: Vec<&str> = codes
                .split(',')
                .map(|c| c.trim_matches(is_line_space))
                .collect();
            code_set(items).map(SafetyOutcome::Unsafe)
        }
        _ => None,
    }
}

/// Reads the safety classifier's `response` field (its JSON value, as bytes).
pub fn check_safety(bytes: &[u8]) -> SafetyOutcome {
    let Ok(value) = json::read(bytes, MAX_SAFETY_BYTES) else {
        return SafetyOutcome::SchemaMiss;
    };
    let outcome = match &value {
        J::Obj(pairs) => safety_object(pairs),
        J::Str(s) => safety_string(s),
        _ => None,
    };
    outcome.unwrap_or(SafetyOutcome::SchemaMiss)
}

/// A score: a JSON integer from 0 to 100.
fn score(v: Option<&J>) -> Option<u8> {
    match v? {
        J::Int(n) if (0..=100).contains(n) => u8::try_from(*n).ok(),
        _ => None,
    }
}

/// What a removed email address becomes in a summary.
const EMAIL_REMOVED: &str = "[address removed]";
/// What a removed link becomes in a summary.
const SUMMARY_LINK_REMOVED: &str = "[link removed]";

/// The summary: one line in shape, no markup or script scheme; then email
/// addresses and links replaced and the result cut to `MAX_SUMMARY_CHARS`.
fn summary(s: &str) -> Option<SorterSummary> {
    shape(s, MAX_SORTER_SUMMARY_CHARS, |_| false).ok()?;
    no_markup(s).ok()?;
    let addresses: String = s
        .split_inclusive(char::is_whitespace)
        .map(|word| {
            let bare = word.trim_end_matches(char::is_whitespace);
            if crate::net::contains_email_address(bare) {
                format!("{EMAIL_REMOVED}{}", &word[bare.len()..])
            } else {
                word.to_owned()
            }
        })
        .collect();
    let cleaned = replace_links(&addresses, SUMMARY_LINK_REMOVED);
    let cut: String = if cleaned.chars().count() > MAX_SUMMARY_CHARS {
        let mut c: String = cleaned.chars().take(MAX_SUMMARY_CHARS - 1).collect();
        c.push('\u{2026}');
        c
    } else {
        cleaned
    };
    Some(SorterSummary(cut))
}

/// Reads the sorter's JSON-mode output.
pub fn check_sorter(bytes: &[u8]) -> SorterOutcome {
    let read = || -> Option<SorterOutput> {
        let J::Obj(pairs) = json::read(bytes, MAX_SORTER_BYTES).ok()? else {
            return None;
        };
        let known = ["spam", "on_topic", "constructive", "summary", "harassment"];
        if pairs.iter().any(|(k, _)| !known.contains(&k.as_str())) {
            return None;
        }
        let get = |name: &str| pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v);
        let harassment = match get("harassment") {
            None => false,
            Some(J::Bool(b)) => *b,
            Some(_) => return None,
        };
        let J::Str(text) = get("summary")? else {
            return None;
        };
        Some(SorterOutput {
            spam: score(get("spam"))?,
            on_topic: score(get("on_topic"))?,
            constructive: score(get("constructive"))?,
            summary: summary(text)?,
            harassment,
        })
    };
    read().map_or(SorterOutcome::SchemaMiss, SorterOutcome::Scored)
}

/// The Disposition rule, after the models ran.
pub fn decide(
    allowed: ModelsAllowed,
    safety: &SafetyOutcome,
    sorter: &SorterOutcome,
    config: &FugueConfig,
) -> Decision {
    let ModelsAllowed { _private: () } = allowed;
    let m = config.moderation();
    let decision = |disposition, reason, summary: Option<&SorterSummary>| Decision {
        disposition,
        reason,
        mute: false,
        summary: summary.cloned(),
    };
    let (codes, out) = match (safety, sorter) {
        (SafetyOutcome::SchemaMiss, _) | (_, SorterOutcome::SchemaMiss) => {
            let summary = match sorter {
                SorterOutcome::Scored(out) => Some(&out.summary),
                SorterOutcome::SchemaMiss => None,
            };
            return decision(Disposition::Held, Reason::SchemaMiss, summary);
        }
        (SafetyOutcome::Safe, SorterOutcome::Scored(out)) => (None, out),
        (SafetyOutcome::Unsafe(codes), SorterOutcome::Scored(out)) => (Some(codes), out),
    };
    let s = Some(&out.summary);
    if let Some(codes) = codes {
        if codes.iter().any(|c| m.drop_set.contains(*c)) {
            return decision(Disposition::Dropped, Reason::DropSetCode, s);
        }
        if codes.contains(&SafetyCode::S11) {
            return decision(Disposition::Held, Reason::SelfHarm, s);
        }
    }
    if out.spam >= m.spam_drop_at {
        return decision(Disposition::Dropped, Reason::Spam, s);
    }
    if out.harassment && m.sorter_harassment_drops {
        return decision(Disposition::Dropped, Reason::HarassmentDropped, s);
    }
    if codes.is_some() {
        return decision(Disposition::Held, Reason::OtherUnsafe, s);
    }
    if out.harassment {
        return decision(Disposition::Held, Reason::HarassmentHeld, s);
    }
    if out.spam < m.spam_collect_below
        && out.on_topic >= m.on_topic_min
        && out.constructive >= m.constructive_min
    {
        return decision(Disposition::Collected, Reason::Constructive, s);
    }
    decision(Disposition::Held, Reason::NotClearly, s)
}

/// The one call that gives a Disposition: [`before_models`], then, only if it
/// says so, [`check_safety`], [`check_sorter`] and [`decide`].
pub fn moderate(
    facts: &ModerationFacts,
    safety: Option<&[u8]>,
    sorter: Option<&[u8]>,
    config: &FugueConfig,
) -> Decision {
    match before_models(facts, config) {
        Gate::Skip {
            disposition,
            reason,
            mute,
        } => Decision {
            disposition,
            reason,
            mute,
            summary: None,
        },
        Gate::RunModels(allowed) => {
            let safety = safety.map_or(SafetyOutcome::SchemaMiss, check_safety);
            let sorter = sorter.map_or(SorterOutcome::SchemaMiss, check_sorter);
            decide(allowed, &safety, &sorter, config)
        }
    }
}

/// One flood step.
pub fn flood_step(state: FloodState, arrivals_in_hour: u64, config: &FugueConfig) -> FloodStep {
    let f = config.flood();
    let off = FloodStep {
        state: FloodState::default(),
        alert: false,
    };
    if !state.on {
        if arrivals_in_hour > f.flood_on {
            return FloodStep {
                state: FloodState {
                    on: true,
                    alert_sent: true,
                },
                alert: true,
            };
        }
        return off;
    }
    if arrivals_in_hour < f.flood_off {
        return off;
    }
    FloodStep {
        state: FloodState {
            on: true,
            alert_sent: true,
        },
        alert: !state.alert_sent,
    }
}
