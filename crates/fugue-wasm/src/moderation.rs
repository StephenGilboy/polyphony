//! Moderation (D-114): `moderate` is the one call that gives a Disposition.
//! `decide`, `check_safety`, `check_sorter` and `ModelsAllowed` are not
//! exported. The gate answers only whether to run the models; `moderate`
//! re-runs it on the same facts, so a gate that said Skip gives its own
//! Disposition whatever model outputs come with it.

use fugue_core::{
    Decision, FloodState, FloodStep, Gate, ModerationFacts, SenderKey, SorterSchema, before_models,
    flood_step as core_flood_step, moderate as core_moderate,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, shape, whole, wire};
use crate::wire_limits::{fit, fit_or_missing};

/// Flood mode's state, as the shell keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FloodStateWire {
    /// Whether flood mode is on.
    pub on: bool,
    /// Whether this flood's alert was sent.
    pub alert_sent: bool,
}

/// The facts the shell counts before the models run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FactsWire {
    /// Whether the sender (by sender key) is muted.
    pub muted: bool,
    /// The sender's Dropped Responses in the drop-count window, this one not
    /// counted.
    pub drops_in_window: u64,
    /// Moderation model calls made today, across everyone.
    pub model_calls_today: u64,
    /// Flood mode's state after this arrival's step.
    pub flood: FloodStateWire,
}

/// What the gate answers: only whether to run the models.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub struct GateAnswer {
    /// Whether to call both models before `moderate`.
    pub run_models: bool,
}

fn flood(w: FloodStateWire) -> FloodState {
    FloodState {
        on: w.on,
        alert_sent: w.alert_sent,
    }
}

fn facts(entry: &str, text: &str) -> Result<ModerationFacts, BindingError> {
    fit(entry, "facts", text)?;
    let f: FactsWire = wire(text, "facts")?;
    Ok(ModerationFacts {
        muted: f.muted,
        drops_in_window: f.drops_in_window,
        model_calls_today: f.model_calls_today,
        flood: flood(f.flood),
    })
}

/// A sender key, checked for its shape (a known tag and a valid id) before
/// anything compares it.
fn key(entry: &str, argument: &str, s: &str) -> Result<SenderKey, BindingError> {
    fit(entry, argument, s)?;
    SenderKey::try_from(s).map_err(|_| shape(argument))
}

/// Whether to run the models for the Response whose sender key is
/// `sender_key`, from the shell's `facts`. The core's token stays in Rust.
#[wasm_bindgen]
pub fn moderation_gate(facts: &str, sender_key: &str, config: &Config) -> String {
    answer((|| -> Result<GateAnswer, BindingError> {
        let f = self::facts("moderation_gate", facts)?;
        key("moderation_gate", "sender_key", sender_key)?;
        let run_models = matches!(before_models(&f, config.get()?), Gate::RunModels(_));
        Ok(GateAnswer { run_models })
    })())
}

/// The Disposition of the Response whose sender key is `sender_key`, on the
/// gate's `facts` (the gate was made for `gate_sender_key`; any other is
/// `GateMismatch`), with the models' outputs if they ran. An output over its
/// cap is passed as missing, which the core Holds.
#[wasm_bindgen]
pub fn moderate(
    facts: &str,
    gate_sender_key: &str,
    sender_key: &str,
    safety: Option<String>,
    sorter: Option<String>,
    config: &Config,
) -> String {
    answer((|| -> Result<Decision, BindingError> {
        let f = self::facts("moderate", facts)?;
        let gate = key("moderate", "gate_sender_key", gate_sender_key)?;
        let this = key("moderate", "sender_key", sender_key)?;
        if gate != this {
            return Err(BindingError::GateMismatch);
        }
        let safety = fit_or_missing("moderate", "safety", safety.as_deref());
        let sorter = fit_or_missing("moderate", "sorter", sorter.as_deref());
        Ok(core_moderate(
            &f,
            safety.map(str::as_bytes),
            sorter.map(str::as_bytes),
            config.get()?,
        ))
    })())
}

/// One flood step from the shell's state and the arrivals in the last hour.
#[wasm_bindgen]
pub fn flood_step(state: &str, arrivals_in_hour: f64, config: &Config) -> String {
    answer((|| -> Result<FloodStep, BindingError> {
        fit("flood_step", "state", state)?;
        let s: FloodStateWire = wire(state, "state")?;
        let n = whole(arrivals_in_hour, "arrivals_in_hour")?;
        Ok(core_flood_step(flood(s), n, config.get()?))
    })())
}

/// The sorter's output schema, for Workers AI's JSON mode (provisional:
/// FUG-0006 settles its shape, FU-223).
#[wasm_bindgen]
pub fn sorter_schema() -> String {
    answer(Ok(schemars::schema_for!(SorterSchema)))
}
