//! Cadence's own Tools (CAD-0008): the manifest travels as text each time,
//! one small Tool list, so there is no handle to keep or rebuild.

use counterpoint::{CounterpointError, OwnTools, ScopeSet, ToolManifest, ToolName, ToolSpec};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::calls::CallContextWire;
use crate::envelope::{answer, unix_seconds};
use crate::health::{gate, policy};

/// The manifest `manifest_json`, once it passes `OwnTools::from_json`.
#[wasm_bindgen]
pub fn own_tools(manifest_json: &str) -> String {
    answer::<ToolManifest>(OwnTools::from_json(manifest_json).map(|own| own.manifest().clone()))
}

/// The own Tools of `manifest_json` the OAuth scope string `scopes` allows.
#[wasm_bindgen]
pub fn own_tools_visible(manifest_json: &str, scopes: &str) -> String {
    answer((|| -> Result<Vec<ToolSpec>, CounterpointError> {
        let own = OwnTools::from_json(manifest_json)?;
        let scopes = ScopeSet::parse_oauth_string(scopes)?;
        Ok(own.visible(&scopes).into_iter().cloned().collect())
    })())
}

/// `OwnTools::check_call` for calling `tool` with the call context
/// `ctx_json` at `now`, against the call gate `gate_json` under the policy
/// `policy_json`: the Tool's spec, or `null` for a Tool that isn't
/// Cadence's own. There is no chat form: the chat has no own Tools.
#[wasm_bindgen]
pub fn own_tools_check_call(
    manifest_json: &str,
    ctx_json: &str,
    tool: &str,
    now: f64,
    gate_json: &str,
    policy_json: &str,
) -> String {
    answer((|| -> Result<Option<ToolSpec>, CounterpointError> {
        let own = OwnTools::from_json(manifest_json)?;
        let tool = ToolName::try_from(tool)?;
        let now = unix_seconds(now)?;
        let ctx = CallContextWire::parse(ctx_json)?;
        let p = policy(policy_json)?;
        let gate = gate(gate_json)?;
        let spec = own.check_call(&gate.as_gate(), &ctx, &tool, now, &p)?;
        Ok(spec.cloned())
    })())
}
