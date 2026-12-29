//! Counterpoint: the contract between Cadence and every Motif. See GLOSSARY.md.
//!
//! The Contract context's vocabulary as types that cannot hold an invalid
//! value: Motif ids, Tool names, Scopes and Scope sets, Tool manifests, Tool
//! results, the Contract version, signed Scope claims, and the Gateway's call
//! rules (binding names, Bound Motifs, routing, claims for a call, last-used),
//! and the access policy (Public and Private Scopes, the Owner, scope
//! requests, email normalisation and the chat Subject), and Motif health
//! (states, probes, the registry, isolate breakers, the ordered call check
//! and the status answer), and Motif views (View URIs, the views a manifest
//! pins, who may read a view, and the UI resource check), and the checks on
//! a Cloudflare Access assertion (CAD-0002), and the lifetimes of Sign-in
//! links, Access tokens and Grants, and the Subject kind (FER-0001), and
//! the Owner code rules (TOTP window, replay, lockout; FER-0007), and the
//! retention table (D-39, OVT-0009), and the Panel rules (the closed list
//! of Panel kinds and the checks on a Page's Panel Blocks; CTR-0009), and
//! the input-required Tool result: form elicitation requests and their
//! checks (CTR-0010), and Cadence's own Tools (CAD-0008), and the Release
//! file of a Motif from another repository (KIT-0001), and the Owner's
//! browser session and Confirmations (FER-0013), and the closed list of calls
//! the Owner's pages may make (CAD-0014).
//! Every function is pure: no IO, no clock, no randomness. Nothing is
//! normalised: a look-alike name is refused, never quietly fixed. The one
//! exception is an email address, trimmed and ASCII lower-cased (D-197).
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod access_assertion;
mod calls;
mod claims;
mod digest;
mod elicitation;
mod error;
mod health;
mod ids;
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
pub mod refused;
mod release;
mod result;
mod retention;
mod scope;
mod signing;
mod version;
mod view;
mod visibility;

pub use access_assertion::{
    ACCESS_CLOCK_SKEW_SECS, AccessAssertionParts, AccessIdentity, AccessRefusal,
    AccessVerifyingKey, MAX_ACCESS_ASSERTION_BYTES, MAX_ACCESS_KEYS_BYTES, access_key_for,
    check_access_assertion, split_access_assertion,
};
pub use calls::{
    AllowedCall, BoundMotifs, CLAIM_LIFETIME_SECS, CallContext, CallGate, LAST_USED_INTERVAL_SECS,
    LockdownGate, last_used_due, motif_for_binding,
};
pub use claims::{
    CallDigest, CallTexts, ClaimsFields, Issuer, MAX_CALL_TEXT_BYTES, MAX_SIGNED_CLAIMS_BYTES,
    NamedCall, OWNER_PAGE_GRANT, PAGE_GRANT, ScopeClaims, UnixSeconds,
};
pub use digest::Sha256Digest;
pub use elicitation::{
    AnswerValue, Answers, ElicitAction, ElicitResponse, MAX_RETRY_BYTES, RetryInput, RetryRefusal,
    check_answers, form_elicitation_declared, read_retry,
};
pub use elicitation::{
    ChoiceOption, FieldName, FormField, FormRefusal, FormRequest, InputKey, InputRequired,
    MAX_FORM_DESCRIPTION_CHARS, MAX_FORM_FIELDS, MAX_FORM_INTEGER, MAX_FORM_MESSAGE_CHARS,
    MAX_FORM_OPTIONS, MAX_FORM_STRING_CHARS, MAX_FORM_TITLE_CHARS, MAX_INPUT_REQUESTS,
    MAX_INPUT_REQUIRED_BYTES, MAX_REQUEST_STATE_BYTES, RequestState, check_form_text,
    check_input_required, mcp_input_required,
};
pub use error::{CounterpointError, JsonErrorCategory, MAX_ECHO_CHARS};
pub use health::{
    CallFailure, HealthEvent, HealthPolicy, HealthPolicyFields, HistoryEntry, IsolateBreaker,
    IsolateBreakers, MAX_HISTORY, MAX_PROBE_TIMEOUT_MS, MAX_REGISTRY_VERSION, ManifestDigest,
    MotifHealth, MotifState, MotifStatus, OpenBreaker, OwnerAction, OwnerVia, ProbeAnswer,
    ProbeOutcome, Reason, Registry, SnapshotFreshness, SnapshotUse, StatusDetail, Transition,
    breaker_allows, breaker_step, fold, judge_probe, motif_status_for, routable, snapshot_use,
    visible_tools_available,
};
pub use ids::{GrantId, KeyId, MotifId, RequestId, Subject, SubjectId, ToolName};
pub use lifetime::{
    ACCESS_TOKEN_FLOOR_SECS, LifetimeRefusal, Lifetimes, LifetimesFields, LinkState,
    MAX_ACCESS_TOKEN_SECS, MAX_GRANT_SECS, MAX_SIGN_IN_LINK_SECS, MIN_SIGN_IN_LINK_SECS,
    SubjectKind, access_token_lifetime, check_lifetimes, grant_expires_at, grant_lifetime,
    may_refresh, sign_in_link_state, subject_kind,
};
pub use lockdown::{
    LockdownRequest, LockdownRow, LockdownStart, LockdownState, LockdownSwitch, LockdownVerdict,
    grant_alive, lockdown_allows, lockdown_mark, may_grant, read_lockdown, switch_lockdown,
};
pub use manifest::{
    MAX_DESCRIPTION_CHARS, MAX_MANIFEST_BYTES, MAX_SCHEMA_DEPTH, ToolManifest, ToolSpec,
};
pub use own_tools::OwnTools;
pub use owner_backup::{
    BACKUP_CODE_CHARS, BACKUP_SET_SIZE, BackupCode, BackupDecision, BackupFound, OwnerCodeKind,
    accept_backup, display_backup_code, normalise_backup_code, owner_code_kind,
};
pub use owner_page::{
    ConfirmationWanted, ConfirmedCall, CouldCall, OwnerPageCall, OwnerPageCallFacts, OwnerPageDoes,
    confirmation_wanted,
};
pub use owner_session::{
    ConfirmationEvent, ConfirmationKind, ConfirmationPage, ConfirmationState, ConfirmationStep,
    ConfirmationTimes, LAST_SEEN_INTERVAL_SECS, MAX_CONFIRMATION_COUNT, OWNER_CLOCK_SKEW_SECS,
    OWNER_SESSION_IDLE_SECS, OWNER_SESSION_SECS, OwnerSession, check_confirmation,
    confirmation_state, confirmation_step, last_seen_due, owner_session_alive,
    owner_session_ends_at,
};
pub use owner_totp::{
    ALERT_WINDOW_SECS, CODE_DIGITS, CodeDecision, FAILED_CODE_WINDOW_SECS, HeldRequest,
    HeldRequestState, INBOX_CODE_CHARS, InboxTry, MAX_FAILED_CODES, MAX_INBOX_MAILS,
    MAX_INBOX_TRIES, OwnerAttempt, OwnerCodeUse, OwnerProof, OwnerTotpSource,
    PENDING_LIFETIME_SECS, RequestBegan, STEP_SECS, TotpStep, WINDOW, accept_code,
    alert_window_since, attempt_allowed, candidate_steps, code_well_formed, display_inbox_code,
    failure_window_start, held_request_state, inbox_try, needs_inbox, normalise_inbox_code,
    owner_totp_source, pending_expired,
};
pub use panels::{
    ArgValue, COPY_KEY_PREFIX, CopyAge, CopyKey, MAX_PAGE_BLOCKS, MAX_PAGE_BLOCKS_BYTES,
    MAX_PANEL_ANSWER_DEPTH, PageBlock, PageBlocks, PagePlace, PagePlan, PanelAnswer,
    PanelAnswerCheck, PanelAnswerRefusal, PanelArgs, PanelBlockRefusal, PanelKind, PanelOn,
    PanelOutcome, PanelOutcomeInput, PanelPolicy, PanelPolicyFields, PanelRead, PanelVocabulary,
    PlanItem, ReadResult, Viewer, ViewerTier, check_page_blocks, check_panel_answer, copy_key,
    copy_key_of, panel_outcome, plan_page, plan_page_source,
};
pub use policy::{
    Effect, MAX_EMAIL_BYTES, MAX_SCOPE_REQUEST_BYTES, NormalisedEmail, OAUTH_LEVEL_TOKENS,
    OwnerSubject, PageKind, Reach, SCOPE_POLICY, ScopeRequest, check_held_scopes,
    check_live_scopes, grant_scopes, grantable_scopes, is_owner, is_owner_agents, live_scopes,
    normalise_email, scope_policy, split_scope_request, subject_from_digest,
};
pub use release::{
    MAX_ADDRESS_CHARS, MAX_PACKAGE_NAME_CHARS, MAX_PACKAGE_VERSION_CHARS, MAX_RELEASE_ADDRESSES,
    MAX_RELEASE_BYTES, MAX_RELEASE_FILE_BYTES, MAX_RELEASE_FILES, MAX_RELEASE_LINKS,
    MAX_RELEASE_NAME_CHARS, MAX_RELEASE_PACKAGES, MAX_RELEASE_SCOPES, MAX_RELEASE_TIMERS,
    MAX_SCOPE_SAYS_CHARS, MAX_SCOPE_TITLE_CHARS, MAX_TIMER_HOURS, RELEASE_FORMAT, Release,
    ReleaseAddress, ReleaseFieldProblem, ReleaseFile, ReleaseHost, ReleasePackage, ReleaseRefusal,
    ReleaseScope, ReleaseStorage, ReleaseTimer, ReleaseVersion,
};
pub use result::{Content, ToolErrorCode, ToolResult};
pub use retention::{
    ForgetAllowed, GrantSpan, RETENTION, RetentionFrom, RetentionRecord, RetentionRule,
    SubjectRetention, forget_allowed, lapsed_grant_cutoff, retention_cutoff, retention_json,
    subject_candidate_cutoff, subject_forgettable, subject_live_grant_cutoff,
};
pub use scope::{Scope, ScopeSet, Verb};
#[cfg(feature = "edge")]
pub use signing::edge;
pub use signing::{
    SignatureParts, SignedClaims, SigningInput, SigningKey, VerifiedClaims, VerifyingKeySet,
    assemble, authorize_call, sign, signing_input, split, verify,
};
pub use version::{CONTRACT_VERSION, ContractVersion, NAMED_CALL_SINCE};
pub use view::{
    MAX_UI_RESOURCE_BYTES, ToolAnnotations, ToolUi, UI_RESOURCE_MIME_TYPE, UiResource, ViewSpec,
    ViewUri, Visibility, check_ui_resource, resolve_view, view_digest, view_scopes,
};
pub use visibility::visible_tools;
