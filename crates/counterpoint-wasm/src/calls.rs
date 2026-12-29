//! The Gateway's call rules (CTR-0004): binding names, Bound Motifs,
//! routing, claims for a call, last-used. Tools are named, never passed as a
//! spec, so the shell can't hand in a spec routing didn't return (FU-140).

use counterpoint::{
    AllowedCall, BoundMotifs, CallContext, ConfirmedCall, CounterpointError, GrantId, Issuer,
    MotifId, OwnerPageCall, OwnerSubject, RequestId, Scope, ScopeSet, Subject, SubjectId,
    ToolManifest, ToolName, ToolSpec,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};

/// The Motif id a binding name stands for (`MOTIF_ECHO` is `echo`).
#[wasm_bindgen]
pub fn motif_for_binding(name: &str) -> String {
    answer(counterpoint::motif_for_binding(name))
}

/// Whether last-used is due again: `last_written` and `now` in Unix seconds,
/// whole numbers only.
#[wasm_bindgen]
pub fn last_used_due(last_written: Option<f64>, now: f64) -> String {
    answer(due(last_written, now))
}

/// D-09's interval in seconds: how long after a recorded use the next one is
/// due. Fermata's write guard and Cadence's `lastUsedDue` share it.
#[wasm_bindgen]
pub fn last_used_interval_secs() -> f64 {
    counterpoint::LAST_USED_INTERVAL_SECS as f64
}

fn due(last_written: Option<f64>, now: f64) -> Result<bool, CounterpointError> {
    let last = last_written.map(unix_seconds).transpose()?;
    Ok(counterpoint::last_used_due(last, unix_seconds(now)?))
}

/// Call context as it travels from the Gateway's shell: Cadence's own facts
/// about a Tool call, never the client's token. Every field goes through
/// Counterpoint's own parser.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "CallContext")]
pub struct CallContextWire {
    /// Cadence's issuer in this environment, from config (D-104).
    #[schemars(with = "Issuer")]
    pub issuer: String,
    /// Who the token acts for: always a SubjectId; `chat` is refused here
    /// (D-198).
    #[schemars(with = "SubjectId")]
    pub subject: String,
    /// The Grant the token belongs to.
    #[schemars(with = "GrantId")]
    pub grant: String,
    /// Every Scope the token holds, of any Motif, as the OAuth scope string
    /// (space-separated, ascending, each once).
    pub token_scopes: String,
    /// The request the call belongs to.
    #[schemars(with = "RequestId")]
    pub request: String,
}

impl CallContextWire {
    pub(crate) fn parse(json: &str) -> Result<CallContext, CounterpointError> {
        let wire: CallContextWire = serde_json::from_str(json).map_err(|_| {
            CounterpointError::MalformedClaims("call context is not of the right shape")
        })?;
        CallContext::verified(
            Issuer::try_from(wire.issuer)?,
            SubjectId::try_from(wire.subject)?,
            GrantId::try_from(wire.grant)?,
            ScopeSet::parse_oauth_string(&wire.token_scopes)?,
            RequestId::try_from(wire.request)?,
        )
    }
}

/// A chat call context as it travels from the Gateway's shell (D-198):
/// Cadence's own facts about a call from the public chat. It has no subject
/// field: its Subject is the chat Subject, and its Scopes must be ones the
/// chat Subject may hold (the Public scope set at most), checked by
/// `CallContext::chat` before routing.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ChatCallContext")]
pub struct ChatCallContextWire {
    /// Cadence's issuer in this environment, from config (D-104).
    #[schemars(with = "Issuer")]
    pub issuer: String,
    /// The chat's Grant.
    #[schemars(with = "GrantId")]
    pub grant: String,
    /// The chat's Scopes, as the OAuth scope string (space-separated,
    /// ascending, each once): Public Scopes only.
    pub token_scopes: String,
    /// The request the call belongs to.
    #[schemars(with = "RequestId")]
    pub request: String,
}

impl ChatCallContextWire {
    pub(crate) fn parse(json: &str) -> Result<CallContext, CounterpointError> {
        let wire: ChatCallContextWire = serde_json::from_str(json).map_err(|_| {
            CounterpointError::MalformedClaims("call context is not of the right shape")
        })?;
        CallContext::chat(
            Issuer::try_from(wire.issuer)?,
            GrantId::try_from(wire.grant)?,
            ScopeSet::parse_oauth_string(&wire.token_scopes)?,
            RequestId::try_from(wire.request)?,
        )
    }
}

/// An open page's call context as it travels from the Gateway's shell (D-463):
/// one Scope of the Reach `Page`, never one of the Owner's pages (D-429). It has
/// no subject and no grant field: nobody is signed in, and
/// `CallContext::page_scope` sets both.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "PageCallContext")]
pub struct PageCallContextWire {
    /// Cadence's issuer in this environment, from config (D-104).
    #[schemars(with = "Issuer")]
    pub issuer: String,
    /// The one Scope the call needs. Any but an open page's is refused.
    #[schemars(with = "Scope")]
    pub scope: String,
    /// The request the call belongs to.
    #[schemars(with = "RequestId")]
    pub request: String,
}

impl PageCallContextWire {
    pub(crate) fn parse(json: &str) -> Result<CallContext, CounterpointError> {
        let wire: PageCallContextWire = serde_json::from_str(json).map_err(|_| {
            CounterpointError::MalformedClaims("call context is not of the right shape")
        })?;
        CallContext::page_scope(
            Issuer::try_from(wire.issuer)?,
            Scope::try_from(wire.scope)?,
            RequestId::try_from(wire.request)?,
        )
    }
}

/// Who a call from one of the Owner's pages is for, as it travels from the
/// Gateway's shell (CAD-0014, D-429). It names no Grant, Scope or Tool: those
/// come from the closed list, or from Fermata's answer.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "OwnerPageContext")]
pub struct OwnerPageContextWire {
    /// Cadence's issuer in this environment, from config (D-104).
    #[schemars(with = "Issuer")]
    pub issuer: String,
    /// Who the browser's Owner session stands for, as Fermata answered it.
    #[schemars(with = "Subject")]
    pub subject: String,
    /// The configured Owner, or null for none, when every call is refused.
    #[schemars(with = "Option<SubjectId>")]
    pub owner: Option<String>,
    /// The request the call belongs to.
    #[schemars(with = "RequestId")]
    pub request: String,
}

/// An [`OwnerPageContextWire`], read.
pub(crate) struct OwnerPageContext {
    issuer: Issuer,
    subject: Subject,
    owner: Option<OwnerSubject>,
    request: RequestId,
}

impl OwnerPageContextWire {
    pub(crate) fn parse(json: &str) -> Result<OwnerPageContext, CounterpointError> {
        let wire: OwnerPageContextWire = serde_json::from_str(json).map_err(|_| {
            CounterpointError::MalformedClaims("call context is not of the right shape")
        })?;
        Ok(OwnerPageContext {
            issuer: Issuer::try_from(wire.issuer)?,
            subject: Subject::try_from(wire.subject)?,
            owner: wire
                .owner
                .as_deref()
                .map(OwnerSubject::try_from)
                .transpose()?,
            request: RequestId::try_from(wire.request)?,
        })
    }
}

impl OwnerPageContext {
    /// The context of a listed call that needs no Confirmation.
    pub(crate) fn asking(self, call: OwnerPageCall) -> Result<CallContext, CounterpointError> {
        CallContext::owner_page(
            self.issuer,
            &self.subject,
            self.owner.as_ref(),
            call,
            self.request,
        )
    }

    /// The call that Fermata's `answer` to using a Confirmation stands for.
    pub(crate) fn carrying_out(self, answer: &str) -> Result<ConfirmedCall, CounterpointError> {
        CallContext::carry_out(
            self.issuer,
            &self.subject,
            self.owner.as_ref(),
            answer,
            self.request,
        )
    }
}

/// A routed Tool: its Motif, its spec and whether it may write (D-404).
#[derive(Serialize)]
struct Routed<'a> {
    motif: &'a MotifId,
    tool: &'a ToolSpec,
    may_write: bool,
}

/// Bound Motifs, kept in WASM for the isolate's life.
#[wasm_bindgen]
pub struct Bound(pub(crate) BoundMotifs);

#[wasm_bindgen]
impl Bound {
    /// No Motif bound.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Bound {
        Bound(BoundMotifs::new())
    }

    /// Binds the manifest `manifest_json` (parsed by `from_json`) to the
    /// Motif the binding name `binding` stands for. A refusal binds nothing.
    pub fn accept_manifest(&mut self, binding: &str, manifest_json: &str) -> String {
        answer(self.accept(binding, manifest_json))
    }

    /// The Tools of every bound Motif the OAuth scope string allows.
    pub fn visible_tools(&self, scopes: &str) -> String {
        answer(ScopeSet::parse_oauth_string(scopes).map(|scopes| {
            self.0
                .visible_tools(&scopes)
                .into_iter()
                .cloned()
                .collect::<Vec<_>>()
        }))
    }

    /// The Motif and spec a Tool name routes to, and whether calling the
    /// Tool may change something (D-404).
    pub fn route(&self, tool: &str) -> String {
        let tool = match ToolName::try_from(tool) {
            Ok(tool) => tool,
            Err(e) => return answer::<()>(Err(e)),
        };
        answer(self.0.route(&tool).map(|(motif, tool)| Routed {
            motif,
            tool,
            may_write: tool.may_write(),
        }))
    }

    /// The allowed call for calling `tool` with the call context `ctx_json`
    /// at `now`; [`claims_for`](crate::claims::claims_for) finishes it.
    pub fn claims_for_call(&self, ctx_json: &str, tool: &str, now: f64) -> String {
        answer(self.claims(ctx_json, tool, now))
    }

    /// The allowed call for calling `tool` from the public chat,
    /// with the chat call context `ctx_json` at `now`: the Subject is the
    /// chat Subject, and Scopes it may not hold are refused first.
    pub fn chat_claims_for_call(&self, ctx_json: &str, tool: &str, now: f64) -> String {
        answer(self.chat_claims(ctx_json, tool, now))
    }
}

impl Default for Bound {
    fn default() -> Self {
        Self::new()
    }
}

impl Bound {
    fn accept(&mut self, binding: &str, manifest_json: &str) -> Result<(), CounterpointError> {
        let motif = counterpoint::motif_for_binding(binding)?;
        let manifest = ToolManifest::from_json(manifest_json)?;
        self.0.accept_manifest(motif, manifest)
    }

    fn claims(
        &self,
        ctx_json: &str,
        tool: &str,
        now: f64,
    ) -> Result<AllowedCall, CounterpointError> {
        let tool = ToolName::try_from(tool)?;
        let now = unix_seconds(now)?;
        let ctx = CallContextWire::parse(ctx_json)?;
        self.0.claims_for_call(&ctx, &tool, now)
    }

    fn chat_claims(
        &self,
        ctx_json: &str,
        tool: &str,
        now: f64,
    ) -> Result<AllowedCall, CounterpointError> {
        let tool = ToolName::try_from(tool)?;
        let now = unix_seconds(now)?;
        let ctx = ChatCallContextWire::parse(ctx_json)?;
        self.0.claims_for_call(&ctx, &tool, now)
    }
}
