//! Input-required Tool results (CTR-0010) across WASM: a Motif's
//! `input_required` answer checked against every form rule, and the checked
//! form rendered as MCP 2026-07-28's `InputRequiredResult` body, so Cadence
//! never builds a form schema itself.
//!
//! Both take the result as JSON text, read with Counterpoint's own
//! `ToolResult::input_required_from_json` (length before any parse, wire
//! shape, kind, every form rule), so no error carries the form's text.

use counterpoint::{InputRequired, ToolResult, mcp_input_required as render};
use serde_json::Value;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::answer;

/// Checks the Tool result `result_json`: the checked input-required result
/// when it is one and passes every form rule, else `InputRequiredTooLarge`,
/// `MalformedToolResult` (position only), `NotInputRequired` or
/// `InvalidForm` with a fixed reason.
#[wasm_bindgen]
pub fn check_input_required(result_json: &str) -> String {
    answer::<InputRequired>(ToolResult::input_required_from_json(result_json))
}

/// The input-required Tool result `result_json`, checked as
/// [`check_input_required`] does, rendered as MCP's `InputRequiredResult`
/// body (`resultType`, `inputRequests`, `requestState`).
#[wasm_bindgen]
pub fn mcp_input_required(result_json: &str) -> String {
    answer::<Value>(ToolResult::input_required_from_json(result_json).map(|i| render(&i)))
}
