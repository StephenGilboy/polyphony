//! Gateway call rules: everything Cadence decides about one Tool call, as
//! pure functions (D-24). Which Motif a binding is, which bound Motif a Tool
//! belongs to, whether a Motif's Tool manifest may be bound, what Scope
//! claims to issue for the call (an [`AllowedCall`], finished from its texts), and whether last-used is due. No IO, no
//! clock, no randomness, no keys: `now` is an argument, and signing is
//! `signing.rs`'s.

use std::collections::BTreeMap;
use std::collections::btree_map::Entry;

use serde::{Deserialize, Serialize};

use crate::claims::{
    CallTexts, ClaimsFields, Issuer, NamedCall, OWNER_PAGE_GRANT, PAGE_GRANT, ScopeClaims,
    UnixSeconds,
};
use crate::error::CounterpointError;
use crate::health::{
    HealthPolicy, IsolateBreakers, ManifestDigest, Registry, SnapshotFreshness, routable,
    snapshot_use,
};
use crate::ids::{GrantId, MotifId, RequestId, Subject, SubjectId, ToolName};
use crate::manifest::{ToolManifest, ToolSpec};
use crate::owner_page::OwnerPageCall;
use crate::policy::{OwnerSubject, PageKind, check_held_scopes, is_owner, refuse_page_scopes};
use crate::scope::{Scope, ScopeSet};
use crate::version::CONTRACT_VERSION;
use crate::visibility::visible_in;

/// How long claims for a call live, in seconds: well inside
/// `ScopeClaims::MAX_LIFETIME_SECS`.
pub const CLAIM_LIFETIME_SECS: u64 = 30;

/// How often last-used is written, at most, in seconds (D-09).
pub const LAST_USED_INTERVAL_SECS: u64 = 60;

/// Every Motif binding's name starts with this.
const BINDING_PREFIX: &str = "MOTIF_";

/// The reserved Motif id of Cadence's own Tools (D-61).
pub(crate) const CADENCE: &str = "cadence";

/// The Motif ids no Motif may have: `cadence`, for Cadence's own Tools
/// (D-61), and `site`, for Overture's own Panel kinds (CTR-0009).
const RESERVED_MOTIFS: [&str; 2] = [CADENCE, "site"];

/// The Motif id a Binding name stands for: `MOTIF_` followed by the
/// upper-case form of a Motif id, so `MOTIF_ECHO` is `echo`.
///
/// Only that exact form is accepted, byte by byte, with no Unicode case
/// mapping: `MOTIF_Echo`, `MOTIF_echo`, `MOTIF_ECHO ` and `MOTIF_ÉCHO` are
/// refused (`InvalidName` of kind `MotifBinding`), so two distinct binding
/// names never give the same Motif id. `MOTIF_CADENCE` and `MOTIF_SITE` are
/// refused with
/// `ReservedMotif`: `cadence` names Cadence's own Tools (D-61) and `site`
/// Overture's own Panel kinds (CTR-0009).
///
/// ```
/// use counterpoint::{CounterpointError, MotifId, motif_for_binding};
///
/// assert_eq!(motif_for_binding("MOTIF_ECHO"), MotifId::try_from("echo"));
/// assert!(motif_for_binding("MOTIF_echo").is_err());
/// assert!(matches!(
///     motif_for_binding("MOTIF_CADENCE"),
///     Err(CounterpointError::ReservedMotif(_))
/// ));
/// ```
pub fn motif_for_binding(name: &str) -> Result<MotifId, CounterpointError> {
    let refused = || CounterpointError::invalid_name("MotifBinding", name);
    let rest = name.strip_prefix(BINDING_PREFIX).ok_or_else(refused)?;
    if !rest
        .bytes()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
    {
        return Err(refused());
    }
    let motif = MotifId::try_from(rest.to_ascii_lowercase()).map_err(|_| refused())?;
    if is_reserved(&motif) {
        return Err(CounterpointError::ReservedMotif(motif));
    }
    Ok(motif)
}

/// Whether `motif` is reserved: `cadence` for Cadence's own Tools (D-61),
/// or `site` for Overture's own Panel kinds (CTR-0009).
pub(crate) fn is_reserved(motif: &MotifId) -> bool {
    RESERVED_MOTIFS.contains(&motif.as_str())
}

/// Whether Lockdown is on, as the call check sees it: a two-value stand-in
/// until FER-0009's `LockdownState` replaces it (FU-250), so there is one
/// Lockdown check, first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LockdownGate {
    /// No Lockdown: calls go on to the other checks.
    Open,
    /// Lockdown: every call is refused (`LockedDown`).
    LockedDown,
}

/// What the call check needs besides the call: Lockdown, the registry
/// snapshot the isolate holds and when it read it, and the isolate's own
/// breakers.
#[derive(Debug, Clone, Copy)]
pub struct CallGate<'a> {
    /// Whether Lockdown is on.
    pub lockdown: LockdownGate,
    /// The registry snapshot and when the isolate read it, or `None` when
    /// there is none (or it couldn't be read: a corrupt snapshot never
    /// loads).
    pub snapshot: Option<(&'a Registry, UnixSeconds)>,
    /// The isolate's breakers.
    pub breakers: &'a IsolateBreakers,
}

/// Bound Motifs: the Motifs Cadence can route to, each with the one Tool
/// manifest it accepted for that Motif id.
///
/// Built Motif by Motif through [`BoundMotifs::accept_manifest`]; a refused
/// manifest skips that Motif and leaves the others bound (D-60).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BoundMotifs {
    motifs: BTreeMap<MotifId, ToolManifest>,
}

/// Call context: what Cadence knows about a Tool call before it issues
/// claims for it. Cadence's own facts, never the client's token (MCP forbids
/// passing a token through).
///
/// Built five ways only: [`CallContext::verified`] for the token path,
/// whose Subject is always a [`SubjectId`]; [`CallContext::chat`] for the
/// public chat, whose Scopes are checked against the chat Subject so it holds
/// the Public scope set at most (D-198); [`CallContext::page_scope`] for an
/// open page's call, with that page's one Scope (D-463); and for the Owner's
/// own pages (D-429) [`CallContext::owner_page`], and
/// [`CallContext::carry_out`] for a used Confirmation. Only the last two hold a
/// Scope of the Owner's pages, and both refuse anyone but the Owner.
#[derive(Debug, Clone)]
pub struct CallContext {
    issuer: Issuer,
    subject: Subject,
    grant: GrantId,
    token_scopes: ScopeSet,
    request: RequestId,
}

impl CallContext {
    /// The call context of a token: Cadence's issuer in this environment
    /// (config, D-104), the verified Subject the token acts for, its Grant,
    /// every Scope it holds of any Motif, and the request. Refuses a `Page`
    /// Scope, which no token can hold (`ScopesNotGrantable`, D-463).
    pub fn verified(
        issuer: Issuer,
        subject: SubjectId,
        grant: GrantId,
        token_scopes: ScopeSet,
        request: RequestId,
    ) -> Result<Self, CounterpointError> {
        refuse_page_scopes(&token_scopes)?;
        Ok(Self {
            issuer,
            subject: Subject::Verified(subject),
            grant,
            token_scopes,
            request,
        })
    }

    /// The call context of the public chat: Subject the chat Subject.
    /// Refuses Scopes the chat Subject may not hold (`ScopesNotGrantable`
    /// naming the first), so a chat call holds the Public scope set at most;
    /// D-91's chat-model set is within it.
    pub fn chat(
        issuer: Issuer,
        grant: GrantId,
        token_scopes: ScopeSet,
        request: RequestId,
    ) -> Result<Self, CounterpointError> {
        let subject = Subject::chat();
        check_held_scopes(&token_scopes, &subject, None)?;
        Ok(Self {
            issuer,
            subject,
            grant,
            token_scopes,
            request,
        })
    }

    /// The call context of an open page's call for one `Page` Scope (D-463):
    /// the chat Subject, since nobody is signed in, the Grant [`PAGE_GRANT`]
    /// and that Scope alone. Refuses any other Scope, one of the Owner's pages
    /// included (`ScopesNotGrantable`, D-429). It proves nothing about who is
    /// looking at the page.
    pub fn page_scope(
        issuer: Issuer,
        scope: Scope,
        request: RequestId,
    ) -> Result<Self, CounterpointError> {
        if scope.page_kind() != Some(PageKind::Open) {
            return Err(CounterpointError::ScopesNotGrantable(scope));
        }
        Ok(Self {
            issuer,
            subject: Subject::chat(),
            grant: GrantId::try_from(PAGE_GRANT)?,
            token_scopes: std::iter::once(scope).collect(),
            request,
        })
    }

    /// The context of `call` on the Owner's pages, for the configured Owner
    /// and nobody else: the one place that makes one. Crate-private, because
    /// it takes a call that needs a used Confirmation too.
    pub(crate) fn for_owner(
        issuer: Issuer,
        subject: &Subject,
        owner: Option<&OwnerSubject>,
        call: OwnerPageCall,
        request: RequestId,
    ) -> Result<Self, CounterpointError> {
        let scope = call.scope()?;
        if !is_owner(subject, owner) {
            return Err(CounterpointError::ScopesNotGrantable(scope));
        }
        Ok(Self {
            issuer,
            subject: subject.clone(),
            grant: GrantId::try_from(OWNER_PAGE_GRANT)?,
            token_scopes: std::iter::once(scope).collect(),
            request,
        })
    }

    /// Cadence's issuer in this environment.
    pub fn issuer(&self) -> &Issuer {
        &self.issuer
    }

    /// Who the call is for.
    pub fn subject(&self) -> &Subject {
        &self.subject
    }

    /// The Grant the token belongs to.
    pub fn grant(&self) -> &GrantId {
        &self.grant
    }

    /// Every Scope the token holds, of any Motif.
    pub fn token_scopes(&self) -> &ScopeSet {
        &self.token_scopes
    }

    /// The request the call belongs to.
    pub fn request(&self) -> &RequestId {
        &self.request
    }
}

/// Allowed call: a Tool call that passed Cadence's checks, before its texts
/// are known (D-409). It is not claims and can't be signed:
/// [`AllowedCall::claims_for`] makes the claims from the texts Cadence is
/// about to send, so none are signed that don't name their call.
///
/// Only [`BoundMotifs::claims_for_call`] and [`BoundMotifs::check_call`]
/// decide one. It is serialised only to cross into JavaScript and back
/// between the two steps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AllowedCall {
    issuer: Issuer,
    /// The Motif the Tool routed to.
    audience: MotifId,
    /// The Tool the call was allowed for.
    tool: ToolName,
    subject: Subject,
    grant: GrantId,
    /// The Tool's required Scope, the only one the claims carry.
    scope: Scope,
    issued_at: UnixSeconds,
    expires_at: UnixSeconds,
    request: RequestId,
}

impl AllowedCall {
    /// The Motif to call: the claims' audience.
    pub fn motif(&self) -> &MotifId {
        &self.audience
    }

    /// The Tool to call, and no other.
    pub fn tool(&self) -> &ToolName {
        &self.tool
    }

    /// When the claims for the call expire.
    pub fn expires_at(&self) -> UnixSeconds {
        self.expires_at
    }

    /// The claims to sign for this call with exactly `texts` beside them.
    /// Texts over the limit are `CallTextsTooLarge`, and every rule of
    /// `ScopeClaims::new` applies.
    pub fn claims_for(&self, texts: &CallTexts<'_>) -> Result<ScopeClaims, CounterpointError> {
        ScopeClaims::new(ClaimsFields {
            issuer: self.issuer.clone(),
            audience: self.audience.clone(),
            call: NamedCall {
                sha256: texts.digest()?,
                tool: self.tool.clone(),
            },
            subject: self.subject.clone(),
            grant: self.grant.clone(),
            scopes: std::iter::once(self.scope.clone()).collect(),
            issued_at: self.issued_at,
            expires_at: self.expires_at,
            request: self.request.clone(),
        })
    }
}

impl BoundMotifs {
    /// No Motif bound.
    pub fn new() -> Self {
        Self::default()
    }

    /// The routing table an isolate builds from its registry snapshot
    /// (CAD-0007, D-392): for each Motif in `bound` (the Motif ids the
    /// isolate's env binds) that `registry` holds a digest for, the stored
    /// text in `manifests` is accepted only when it parses, its
    /// [`ManifestDigest`] equals the registry's, and
    /// [`BoundMotifs::accept_manifest`] takes it. Each such Motif that
    /// fails is left out and named in the second value, so the caller only
    /// logs. A Motif with no digest (never accepted, D-160) is simply
    /// absent: nothing names its Tools, so they are unknown to everyone.
    pub fn from_snapshot(
        registry: &Registry,
        manifests: &BTreeMap<MotifId, String>,
        bound: &[MotifId],
    ) -> (Self, Vec<MotifId>) {
        let mut out = Self::new();
        let mut left_out = Vec::new();
        let mut ids: Vec<&MotifId> = bound.iter().collect();
        ids.sort();
        ids.dedup();
        for motif in ids {
            let Some(judged) = registry.motif(motif).and_then(|h| h.digest()) else {
                continue;
            };
            let accepted = manifests
                .get(motif)
                .and_then(|text| ToolManifest::from_json(text).ok())
                .filter(|m| &ManifestDigest::of(m) == judged)
                .is_some_and(|m| out.accept_manifest(motif.clone(), m).is_ok());
            if !accepted {
                left_out.push(motif.clone());
            }
        }
        (out, left_out)
    }

    /// Binds `manifest` to the Motif id `binding` (from
    /// [`motif_for_binding`]), refusing, in this order:
    /// - a binding or a manifest named `cadence` (`ReservedMotif`, D-61),
    ///   so the reservation holds however the binding was mapped;
    /// - a manifest for another Motif (`ManifestMotifMismatch`);
    /// - a Contract version not compatible with [`CONTRACT_VERSION`], or
    ///   below [`NAMED_CALL_SINCE`](crate::NAMED_CALL_SINCE), whose Motif
    ///   couldn't read the claims (`IncompatibleContract`);
    /// - a Motif id already bound (`MotifAlreadyBound`).
    ///
    /// A refusal changes nothing. A manifest whose Tools sit under another
    /// Motif's name never gets here: [`ToolManifest`] refuses it
    /// (`ToolOutsideMotif`).
    pub fn accept_manifest(
        &mut self,
        binding: MotifId,
        manifest: ToolManifest,
    ) -> Result<(), CounterpointError> {
        if is_reserved(&binding) {
            return Err(CounterpointError::ReservedMotif(binding));
        }
        if is_reserved(manifest.motif()) {
            return Err(CounterpointError::ReservedMotif(manifest.motif().clone()));
        }
        if manifest.motif() != &binding {
            return Err(CounterpointError::ManifestMotifMismatch {
                binding,
                manifest: manifest.motif().clone(),
            });
        }
        if !manifest.contract().is_bindable() {
            return Err(CounterpointError::IncompatibleContract {
                motif: binding,
                theirs: *manifest.contract(),
                ours: CONTRACT_VERSION,
            });
        }
        match self.motifs.entry(binding) {
            Entry::Occupied(bound) => {
                Err(CounterpointError::MotifAlreadyBound(bound.key().clone()))
            }
            Entry::Vacant(free) => {
                free.insert(manifest);
                Ok(())
            }
        }
    }

    /// The accepted manifests, in Motif id order.
    pub fn manifests(&self) -> impl Iterator<Item = &ToolManifest> {
        self.motifs.values()
    }

    /// The Tools of the accepted manifests whose required Scope `scopes`
    /// allows, sorted by Tool name: the same filter as
    /// [`crate::visible_tools`].
    pub fn visible_tools(&self, scopes: &ScopeSet) -> Vec<&ToolSpec> {
        visible_in(self.motifs.values(), scopes)
    }

    /// Routes a Tool call: the bound Motif a Tool belongs to (the part of its
    /// name before the dot, D-17) and the Tool's spec from that Motif's
    /// accepted manifest. Both lookups are exact.
    ///
    /// A Tool whose Motif is not bound and a Tool the bound Motif's manifest
    /// doesn't list get the same refusal, `UnknownTool`, so the answer
    /// doesn't tell which Motifs are bound.
    ///
    /// ```
    /// use counterpoint::{BoundMotifs, CounterpointError, MotifId, ToolManifest, ToolName};
    ///
    /// let manifest = ToolManifest::from_json(&format!(
    ///     r#"{{"motif":"echo","contract":"{}","tools":[
    ///         {{"name":"echo.say","description":"Say.","input_schema":{{"type":"object"}},"required_scope":"echo:read"}}]}}"#,
    ///     counterpoint::CONTRACT_VERSION,
    /// ))
    /// .unwrap();
    /// let echo = MotifId::try_from("echo").unwrap();
    /// let mut motifs = BoundMotifs::new();
    /// motifs.accept_manifest(echo.clone(), manifest).unwrap();
    ///
    /// let (motif, spec) = motifs.route(&ToolName::try_from("echo.say").unwrap()).unwrap();
    /// assert_eq!((motif, spec.required_scope().as_str()), (&echo, "echo:read"));
    ///
    /// let unknown = ToolName::try_from("tonic.ask").unwrap();
    /// assert_eq!(motifs.route(&unknown), Err(CounterpointError::UnknownTool(unknown.clone())));
    /// ```
    pub fn route(&self, tool: &ToolName) -> Result<(&MotifId, &ToolSpec), CounterpointError> {
        let unknown = || CounterpointError::UnknownTool(tool.clone());
        let (motif, manifest) = self
            .motifs
            .get_key_value(tool.motif())
            .ok_or_else(unknown)?;
        let spec = manifest
            .tools()
            .iter()
            .find(|spec| spec.name() == tool)
            .ok_or_else(unknown)?;
        Ok((motif, spec))
    }

    /// Claims for a call: routes `tool` and checks Scope in D-60's order,
    /// then gives the [`AllowedCall`] whose claims Cadence signs once it has
    /// the call's texts.
    ///
    /// 1. A Tool [`BoundMotifs::route`] doesn't find is `UnknownTool`,
    ///    whatever the token holds.
    /// 2. A Tool whose required Scope the token doesn't allow is
    ///    `ScopeNotGranted`, naming that Scope (the step-up challenge), when
    ///    that Scope is Public; otherwise it is the same `UnknownTool` as
    ///    step 1, whoever the Subject is (D-196), so a stranger can't learn
    ///    that a private Tool exists.
    /// 3. Otherwise the claims' audience is the Motif the Tool routed to,
    ///    their one Scope is the Tool's required Scope (D-409: a Motif
    ///    doesn't learn what else the caller may do, and claims for a read
    ///    are no good for a write), issued at `now` for
    ///    [`CLAIM_LIFETIME_SECS`]. A `now` whose expiry would pass
    ///    `UnixSeconds::MAX` is `TimeOutOfRange`.
    ///
    /// Lockdown is checked before this and availability after it, both in
    /// [`BoundMotifs::check_call`], which Cadence's call path uses. The Motif
    /// checks the Scope again with `authorize_call`.
    ///
    /// ```
    /// use counterpoint::{
    ///     BoundMotifs, CallContext, CallTexts, CounterpointError, GrantId, Issuer, MotifId, RequestId,
    ///     Scope, ScopeSet, SubjectId, ToolManifest, ToolName, UnixSeconds,
    /// };
    ///
    /// let manifest = ToolManifest::from_json(&format!(
    ///     r#"{{"motif":"echo","contract":"{}","tools":[
    ///         {{"name":"echo.say","description":"Say.","input_schema":{{"type":"object"}},"required_scope":"echo:read"}}]}}"#,
    ///     counterpoint::CONTRACT_VERSION,
    /// ))
    /// .unwrap();
    /// let mut motifs = BoundMotifs::new();
    /// motifs.accept_manifest(MotifId::try_from("echo").unwrap(), manifest).unwrap();
    ///
    /// let ctx = |scopes: &str| CallContext::verified(
    ///     Issuer::try_from("https://example.test/mcp").unwrap(),
    ///     SubjectId::try_from("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").unwrap(),
    ///     GrantId::try_from("grant-1").unwrap(),
    ///     ScopeSet::parse_oauth_string(scopes).unwrap(),
    ///     RequestId::try_from("req-1").unwrap(),
    /// ).unwrap();
    /// let say = ToolName::try_from("echo.say").unwrap();
    /// let now = UnixSeconds::try_from(1_765_000_000).unwrap();
    ///
    /// let allowed = motifs.claims_for_call(&ctx("echo:read echo:write"), &say, now).unwrap();
    /// let texts = CallTexts {
    ///     arguments: "{}",
    ///     capabilities: None,
    ///     request_state: None,
    ///     input_responses: None,
    /// };
    /// let claims = allowed.claims_for(&texts).unwrap();
    /// assert_eq!(claims.call().tool, say);
    /// assert_eq!(claims.audience().as_str(), "echo");
    /// assert_eq!(claims.scopes().to_oauth_string(), "echo:read");
    /// assert_eq!(claims.expires_at().get() - claims.issued_at().get(), 30);
    ///
    /// // echo:read is Public: the refusal names it.
    /// assert_eq!(
    ///     motifs.claims_for_call(&ctx("tonic:read"), &say, now),
    ///     Err(CounterpointError::ScopeNotGranted(Scope::try_from("echo:read").unwrap()))
    /// );
    /// ```
    pub fn claims_for_call(
        &self,
        ctx: &CallContext,
        tool: &ToolName,
        now: UnixSeconds,
    ) -> Result<AllowedCall, CounterpointError> {
        let (_, spec) = self.route(tool)?;
        allow_routed(ctx, spec, now)
    }

    /// The one call check (D-60), in this order, each refusal winning over
    /// every later one:
    ///
    /// 1. Lockdown: `LockedDown`.
    /// 2. No snapshot: `RegistryUnavailable`, since the routing table comes
    ///    from the snapshot and there is nothing to route against (D-392).
    /// 3. A Tool [`BoundMotifs::route`] doesn't find: `UnknownTool`.
    /// 4. A Scope the token doesn't hold: `ScopeNotGranted` for a Public
    ///    Scope, `UnknownTool` otherwise (D-196), the same in every state.
    /// 5. Availability: a snapshot [`snapshot_use`] calls unusable (read
    ///    after `now`, or older than `snapshot_max_age_secs`) is
    ///    `RegistryUnavailable`; a Motif absent
    ///    from the snapshot (D-160) or not routable, or whose breaker in this
    ///    isolate doesn't let the call through, is `MotifUnavailable`, with
    ///    no state or reason.
    ///
    /// Then the allowed call, exactly as [`BoundMotifs::claims_for_call`] gives
    /// it: health only ever removes.
    pub fn check_call(
        &self,
        gate: &CallGate<'_>,
        ctx: &CallContext,
        tool: &ToolName,
        now: UnixSeconds,
        p: &HealthPolicy,
    ) -> Result<AllowedCall, CounterpointError> {
        if gate.lockdown == LockdownGate::LockedDown {
            return Err(CounterpointError::LockedDown);
        }
        // With no snapshot there is nothing to route against (D-392): the
        // same answer for every name and token.
        let (registry, read_at) = gate
            .snapshot
            .ok_or(CounterpointError::RegistryUnavailable)?;
        let (motif, spec) = self.route(tool)?;
        if !ctx.token_scopes.allows(spec.required_scope()) {
            return Err(missing_scope(spec));
        }
        let usable = snapshot_use(Some(read_at), None, now, p).freshness;
        if usable == SnapshotFreshness::Unusable {
            return Err(CounterpointError::RegistryUnavailable);
        }
        let up = registry.motif(motif).is_some_and(|h| routable(h.state()));
        if !up || !gate.breakers.allows(motif, now, registry.version(), p) {
            return Err(CounterpointError::MotifUnavailable);
        }
        allow_routed(ctx, spec, now)
    }
}

/// The Scope check and the allowed call for a Tool [`BoundMotifs::route`]
/// returned. The claims made from it carry the Tool's required Scope alone
/// (D-409). Crate-private, so no caller can pass a spec routing didn't return.
fn allow_routed(
    ctx: &CallContext,
    spec: &ToolSpec,
    now: UnixSeconds,
) -> Result<AllowedCall, CounterpointError> {
    let required = spec.required_scope();
    if !ctx.token_scopes.allows(required) {
        return Err(missing_scope(spec));
    }
    let expires_at = now
        .get()
        .checked_add(CLAIM_LIFETIME_SECS)
        .ok_or(CounterpointError::TimeOutOfRange)
        .and_then(UnixSeconds::try_from)?;
    Ok(AllowedCall {
        issuer: ctx.issuer.clone(),
        audience: spec.name().motif().clone(),
        tool: spec.name().clone(),
        subject: ctx.subject.clone(),
        grant: ctx.grant.clone(),
        scope: required.clone(),
        issued_at: now,
        expires_at,
        request: ctx.request.clone(),
    })
}

/// The refusal for a call whose claims or token lack the Tool's required
/// Scope (D-196): `ScopeNotGranted` naming it when it is Public, so a client
/// may step up; otherwise `UnknownTool`, the answer for a Tool no bound
/// Motif lists, so a private Tool's existence isn't told.
pub(crate) fn missing_scope(spec: &ToolSpec) -> CounterpointError {
    let required = spec.required_scope();
    if required.is_public() {
        CounterpointError::ScopeNotGranted(required.clone())
    } else {
        CounterpointError::UnknownTool(spec.name().clone())
    }
}

/// Whether last-used is due to be written again (D-09: at most once a
/// minute): when nothing was written, when the last write is
/// [`LAST_USED_INTERVAL_SECS`] or more before `now`, and when the last write
/// is after `now` (another isolate's clock, or a corrupt value: treating it
/// as "not due" could stop last-used updating; the write resets it).
///
/// ```
/// use counterpoint::{UnixSeconds, last_used_due};
///
/// let t = |n: u64| UnixSeconds::try_from(n).unwrap();
/// assert!(last_used_due(None, t(100)));
/// assert!(!last_used_due(Some(t(41)), t(100)));
/// assert!(last_used_due(Some(t(40)), t(100)));
/// assert!(last_used_due(Some(t(101)), t(100)));
/// ```
pub fn last_used_due(last_written: Option<UnixSeconds>, now: UnixSeconds) -> bool {
    match last_written {
        None => true,
        Some(last) => match now.get().checked_sub(last.get()) {
            Some(age) => age >= LAST_USED_INTERVAL_SECS,
            None => true,
        },
    }
}
