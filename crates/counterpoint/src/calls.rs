//! Gateway call rules: everything Cadence decides about one Tool call, as
//! pure functions (D-24). Which Motif a binding is, which bound Motif a Tool
//! belongs to, whether a Motif's Tool manifest may be bound, what Scope
//! claims to issue for the call, and whether last-used is due. No IO, no
//! clock, no randomness, no keys: `now` is an argument, and signing is
//! `signing.rs`'s.

use std::collections::BTreeMap;
use std::collections::btree_map::Entry;

use crate::claims::{ClaimsFields, Issuer, ScopeClaims, UnixSeconds};
use crate::error::CounterpointError;
use crate::ids::{GrantId, MotifId, RequestId, SubjectId, ToolName};
use crate::manifest::{ToolManifest, ToolSpec};
use crate::scope::ScopeSet;
use crate::version::CONTRACT_VERSION;
use crate::visibility::visible_in;

/// How long claims for a call live, in seconds: well inside
/// `ScopeClaims::MAX_LIFETIME_SECS`.
pub const CLAIM_LIFETIME_SECS: u64 = 30;

/// How often last-used is written, at most, in seconds (D-09).
pub const LAST_USED_INTERVAL_SECS: u64 = 60;

/// Every Motif binding's name starts with this.
const BINDING_PREFIX: &str = "MOTIF_";

/// The Motif id reserved for Cadence's own Tools (D-61).
const RESERVED_MOTIF: &str = "cadence";

/// The Motif id a Binding name stands for: `MOTIF_` followed by the
/// upper-case form of a Motif id, so `MOTIF_ECHO` is `echo`.
///
/// Only that exact form is accepted, byte by byte, with no Unicode case
/// mapping: `MOTIF_Echo`, `MOTIF_echo`, `MOTIF_ECHO ` and `MOTIF_ÉCHO` are
/// refused (`InvalidName` of kind `MotifBinding`), so two distinct binding
/// names never give the same Motif id. `MOTIF_CADENCE` is refused with
/// `ReservedMotif`: `cadence` names Cadence's own Tools (D-61).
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
    if motif.as_str() == RESERVED_MOTIF {
        return Err(CounterpointError::ReservedMotif(motif));
    }
    Ok(motif)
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
#[derive(Debug, Clone)]
pub struct CallContext {
    /// Cadence's issuer in this environment, from config (D-104).
    pub issuer: Issuer,
    /// Who the token acts for.
    pub subject: SubjectId,
    /// The Grant the token belongs to.
    pub grant: GrantId,
    /// Every Scope the token holds, of any Motif.
    pub token_scopes: ScopeSet,
    /// The request the call belongs to.
    pub request: RequestId,
}

impl BoundMotifs {
    /// No Motif bound.
    pub fn new() -> Self {
        Self::default()
    }

    /// Binds `manifest` to the Motif id `binding` (from
    /// [`motif_for_binding`]), refusing, in this order:
    /// - a manifest for another Motif (`ManifestMotifMismatch`);
    /// - a Contract version not compatible with [`CONTRACT_VERSION`]
    ///   (`IncompatibleContract`);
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
        if manifest.motif() != &binding {
            return Err(CounterpointError::ManifestMotifMismatch {
                binding,
                manifest: manifest.motif().clone(),
            });
        }
        if !manifest.contract().is_compatible_with(&CONTRACT_VERSION) {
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
    /// then builds the Scope claims Cadence signs for the call.
    ///
    /// 1. A Tool [`BoundMotifs::route`] doesn't find is `UnknownTool`,
    ///    whatever the token holds.
    /// 2. A Tool whose required Scope the token doesn't allow is
    ///    `ScopeNotGranted`, naming that Scope (the step-up challenge).
    /// 3. Otherwise the claims' audience is the Motif the Tool routed to,
    ///    their Scopes are the token's Scopes of that Motif only (never
    ///    another Motif's: a Motif doesn't learn what else the caller may
    ///    do), issued at `now` for [`CLAIM_LIFETIME_SECS`]. A `now` whose
    ///    expiry would pass `UnixSeconds::MAX` is `TimeOutOfRange`. Every
    ///    rule of `ScopeClaims::new` applies too.
    ///
    /// Lockdown is checked before this and availability after it, both
    /// outside this function. The Motif checks the Scope again with
    /// `authorize_call`.
    ///
    /// ```
    /// use counterpoint::{
    ///     BoundMotifs, CallContext, CounterpointError, GrantId, Issuer, MotifId, RequestId,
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
    /// let ctx = |scopes: &str| CallContext {
    ///     issuer: Issuer::try_from("https://example.test/mcp").unwrap(),
    ///     subject: SubjectId::try_from("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").unwrap(),
    ///     grant: GrantId::try_from("grant-1").unwrap(),
    ///     token_scopes: ScopeSet::parse_oauth_string(scopes).unwrap(),
    ///     request: RequestId::try_from("req-1").unwrap(),
    /// };
    /// let say = ToolName::try_from("echo.say").unwrap();
    /// let now = UnixSeconds::try_from(1_765_000_000).unwrap();
    ///
    /// let claims = motifs.claims_for_call(&ctx("echo:read tonic:read"), &say, now).unwrap();
    /// assert_eq!(claims.audience().as_str(), "echo");
    /// assert_eq!(claims.scopes().to_oauth_string(), "echo:read");
    /// assert_eq!(claims.expires_at().get() - claims.issued_at().get(), 30);
    ///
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
    ) -> Result<ScopeClaims, CounterpointError> {
        let (_, spec) = self.route(tool)?;
        claims_for_routed(ctx, spec, now)
    }
}

/// The Scope check and claims for a Tool [`BoundMotifs::route`] returned.
/// Crate-private, so no caller can pass a spec routing didn't return.
fn claims_for_routed(
    ctx: &CallContext,
    spec: &ToolSpec,
    now: UnixSeconds,
) -> Result<ScopeClaims, CounterpointError> {
    let required = spec.required_scope();
    if !ctx.token_scopes.allows(required) {
        return Err(CounterpointError::ScopeNotGranted(required.clone()));
    }
    let audience = spec.name().motif();
    let scopes: ScopeSet = ctx
        .token_scopes
        .iter()
        .filter(|scope| scope.motif() == audience)
        .cloned()
        .collect();
    let expires_at = now
        .get()
        .checked_add(CLAIM_LIFETIME_SECS)
        .ok_or(CounterpointError::TimeOutOfRange)
        .and_then(UnixSeconds::try_from)?;
    ScopeClaims::new(ClaimsFields {
        issuer: ctx.issuer.clone(),
        audience: audience.clone(),
        subject: ctx.subject.clone(),
        grant: ctx.grant.clone(),
        scopes,
        issued_at: now,
        expires_at,
        request: ctx.request.clone(),
    })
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
