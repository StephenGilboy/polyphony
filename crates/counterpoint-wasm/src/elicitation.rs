//! Input-required Tool results (CTR-0010) across WASM: a Motif's
//! `input_required` answer checked against every form rule, and the checked
//! form rendered as MCP 2026-07-28's `InputRequiredResult` body, so Cadence
//! never builds a form schema itself; then the retried call (PR 2): the
//! client's answers read, checked against the form, and whether a request
//! declared form elicitation.
//!
//! Both take the result as JSON text, read with Counterpoint's own
//! `ToolResult::input_required_from_json` (length before any parse, wire
//! shape, kind, every form rule), so no error carries the form's text.

use counterpoint::{
    Answers, CounterpointError, ElicitResponse, FormRequest, InputRequired, MAX_RETRY_BYTES,
    RetryInput, ToolResult, mcp_input_required as render,
};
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

/// Reads a retried call's request state and `inputResponses` (as JSON
/// text): the form answers by key, unknown keys and non-form entries
/// dropped; `RetryTooLarge` over `MAX_RETRY_BYTES` before any parse, else
/// `InvalidRetry` with a fixed reason.
#[wasm_bindgen]
pub fn read_retry(request_state: &str, input_responses_json: &str) -> String {
    answer::<RetryInput>(counterpoint::read_retry(
        request_state,
        input_responses_json,
    ))
}

/// Checks one response `response_json` (an `ElicitResponse`, as
/// `read_retry` gave it) against the form `form_json` (a `FormRequest`, the
/// one the Motif built from its own state): accepted with only the form's
/// fields, declined, cancelled, missing or invalid. A form that breaks a
/// rule is `InvalidForm`; a response that isn't one is `InvalidRetry`.
#[wasm_bindgen]
pub fn check_answers(form_json: &str, response_json: &str) -> String {
    answer::<Answers>((|| {
        let form = FormRequest::from_json(form_json)?;
        let response = ElicitResponse::from_json(response_json)?;
        Ok(counterpoint::check_answers(&form, &response))
    })())
}

/// Whether the request `_meta` `meta_json` declares form-mode elicitation.
/// Text that isn't JSON declares nothing (`false`); over `MAX_RETRY_BYTES`
/// is `RetryTooLarge`.
#[wasm_bindgen]
pub fn form_elicitation_declared(meta_json: &str) -> String {
    answer::<bool>(if meta_json.len() > MAX_RETRY_BYTES {
        Err(CounterpointError::RetryTooLarge {
            len: meta_json.len(),
        })
    } else {
        Ok(serde_json::from_str::<Value>(meta_json)
            .is_ok_and(|m| counterpoint::form_elicitation_declared(&m)))
    })
}
