//! Counterpoint for Workers (CTR-0003, D-24, D-25): the one WASM build every
//! Worker uses, so no Worker re-writes a Counterpoint rule in TypeScript.
//!
//! Every entry point takes JSON text, plain strings, numbers or bytes, and answers
//! with one JSON envelope: `{"ok": true, "value": ...}` or
//! `{"ok": false, "error": {"type": ..., "detail": ...}}`, the error being
//! Counterpoint's own [`CounterpointError`]. Nothing panics on any input.
//! The envelope is a typed [`Serialize`] value, never spliced text, and
//! serde_json's `raw_value` is never used (RUSTSEC-2026-0649).
//!
//! Signatures are not checked here: Web Crypto signs and verifies (D-25),
//! and `@polyphony/counterpoint`'s `verifyClaims()` calls
//! [`Keys::check_signed_payload`] only after Web Crypto verified the
//! signature with the key the claims' kid names. These bindings are never
//! exported from that package, so no Worker can call them directly.
//!
//! One module per area, so later stories add theirs beside them.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod access;
mod calls;
mod claims;
mod elicitation;
mod envelope;
mod health;
mod lifetime;
mod lockdown;
mod manifest;
mod own_tools;
mod owner_backup;
mod owner_page;
mod owner_session;
mod owner_totp;
mod panels;
mod policy;
mod release;
mod retention;
mod view;

pub use access::{access_key_for, check_access_assertion, split_access_assertion};
pub use calls::{
    Bound, CallContextWire, ChatCallContextWire, OwnerPageContextWire, PageCallContextWire,
    last_used_due, last_used_interval_secs, motif_for_binding,
};
pub use claims::{Keys, assemble, call_digest, claims_for, signing_input, split};
pub use elicitation::{
    check_answers, check_input_required, form_elicitation_declared, mcp_input_required, read_retry,
};
pub use health::{
    breaker_allows, breaker_step, fold, judge_probe, motif_status_for, registry_apply,
    visible_tools_available,
};
pub use lifetime::{
    access_token_lifetime, check_lifetimes, grant_expires_at, grant_lifetime, may_refresh,
    sign_in_link_state,
};
pub use lockdown::{
    grant_alive, lockdown_allows, lockdown_mark, lockdown_state, may_grant, switch_lockdown,
};
pub use manifest::{Manifest, visible_tools};
pub use own_tools::{own_tools, own_tools_check_call, own_tools_visible};
pub use owner_backup::{accept_backup, display_backup_code, owner_code_kind};
pub use owner_page::{carry_out_call, confirmation_wanted, owner_page_call};
pub use owner_session::{
    check_confirmation, confirm_step, last_seen_due, owner_session_alive, owner_session_ends_at,
    use_step,
};
pub use owner_totp::{
    accept_code, alert_window_since, attempt_allowed, candidate_steps, code_well_formed,
    display_inbox_code, failure_window_start, held_request_state, inbox_try, needs_inbox,
    normalise_inbox_code, owner_proof, owner_totp_source, pending_expired, request_began,
};
pub use panels::{
    check_page_blocks, check_panel_answer, copy_key, panel_outcome, plan_page, plan_page_source,
};
pub use policy::{
    can_publish, chat_model_scopes, check_held_scopes, check_live_scopes, grant_scopes,
    grantable_scopes, is_owner, is_owner_agents, live_scopes, normalise_email, owner_agent_scopes,
    owner_subject, page_scopes, public_scopes, split_scope_request, subject_id_from_digest,
    subject_kind,
};
pub use release::check_release;
pub use retention::{
    forget_allowed, lapsed_grant_cutoff, retention_cutoff, subject_candidate_cutoff,
    subject_forgettable, subject_live_grant_cutoff,
};
pub use view::{check_ui_resource, resolve_view, view_digest};

use counterpoint::{
    CONTRACT_VERSION, MAX_ACCESS_ASSERTION_BYTES, MAX_ACCESS_KEYS_BYTES, MAX_EMAIL_BYTES,
    MAX_MANIFEST_BYTES, MAX_PAGE_BLOCKS_BYTES, MAX_RELEASE_BYTES, MAX_SCOPE_REQUEST_BYTES,
    MAX_SIGNED_CLAIMS_BYTES, MAX_UI_RESOURCE_BYTES,
};
use serde::Serialize;
use wasm_bindgen::prelude::wasm_bindgen;

#[cfg(doc)]
use counterpoint::CounterpointError;

#[derive(Serialize)]
struct Limits {
    max_manifest_bytes: usize,
    max_signed_claims_bytes: usize,
    max_email_bytes: usize,
    max_scope_request_bytes: usize,
    max_ui_resource_bytes: usize,
    max_access_assertion_bytes: usize,
    max_access_keys_bytes: usize,
    max_page_blocks_bytes: usize,
    max_panel_answer_bytes: u64,
    contract_version: String,
    max_failed_codes: u8,
    pending_lifetime_secs: u64,
    owner_session_secs: u64,
    owner_session_idle_secs: u64,
    backup_set_size: usize,
    backup_code_chars: usize,
    inbox_code_chars: usize,
    max_inbox_tries: u8,
    max_inbox_mails: u8,
    max_probe_timeout_ms: u32,
    max_input_required_bytes: usize,
    max_retry_bytes: usize,
    max_call_text_bytes: usize,
    max_release_bytes: usize,
}

/// Counterpoint's byte limits, Contract version, the Owner code limit, a
/// Pending owner grant's lifetime, an Owner session's two, a backup set's shape, an
/// inbox code's length, tries and mails, the Health
/// policy's longest probe timeout and the byte caps of an input-required
/// result, a retry, a call's texts and a Release file, so TypeScript refuses
/// an oversized one before copying it in without writing the limit twice.
#[wasm_bindgen]
pub fn limits() -> String {
    envelope::plain(&Limits {
        max_manifest_bytes: MAX_MANIFEST_BYTES,
        max_signed_claims_bytes: MAX_SIGNED_CLAIMS_BYTES,
        max_email_bytes: MAX_EMAIL_BYTES,
        max_scope_request_bytes: MAX_SCOPE_REQUEST_BYTES,
        max_ui_resource_bytes: MAX_UI_RESOURCE_BYTES,
        max_access_assertion_bytes: MAX_ACCESS_ASSERTION_BYTES,
        max_access_keys_bytes: MAX_ACCESS_KEYS_BYTES,
        max_page_blocks_bytes: MAX_PAGE_BLOCKS_BYTES,
        max_panel_answer_bytes: counterpoint::PanelVocabulary::shipped()
            .map_or(0, counterpoint::PanelVocabulary::max_answer_bytes),
        contract_version: CONTRACT_VERSION.to_string(),
        max_failed_codes: counterpoint::MAX_FAILED_CODES,
        pending_lifetime_secs: counterpoint::PENDING_LIFETIME_SECS,
        owner_session_secs: counterpoint::OWNER_SESSION_SECS,
        owner_session_idle_secs: counterpoint::OWNER_SESSION_IDLE_SECS,
        backup_set_size: counterpoint::BACKUP_SET_SIZE,
        backup_code_chars: counterpoint::BACKUP_CODE_CHARS,
        inbox_code_chars: counterpoint::INBOX_CODE_CHARS,
        max_inbox_tries: counterpoint::MAX_INBOX_TRIES,
        max_inbox_mails: counterpoint::MAX_INBOX_MAILS,
        max_probe_timeout_ms: counterpoint::MAX_PROBE_TIMEOUT_MS,
        max_input_required_bytes: counterpoint::MAX_INPUT_REQUIRED_BYTES,
        max_retry_bytes: counterpoint::MAX_RETRY_BYTES,
        max_call_text_bytes: counterpoint::MAX_CALL_TEXT_BYTES,
        max_release_bytes: MAX_RELEASE_BYTES,
    })
}
