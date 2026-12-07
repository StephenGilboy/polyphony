//! Gateway call rules: everything Cadence decides about one Tool call, as
//! pure functions (D-24). Which Motif a binding is, which bound Motif a Tool
//! belongs to, whether a Motif's Tool manifest may be bound, what Scope
//! claims to issue for the call, and whether last-used is due. No IO, no
//! clock, no randomness, no keys: `now` is an argument, and signing is
//! `signing.rs`'s.

use std::collections::BTreeMap;
use std::collections::btree_map::Entry;

use crate::claims::{Issuer, ScopeClaims, UnixSeconds};
use crate::error::CounterpointError;
use crate::ids::{GrantId, MotifId, RequestId, SubjectId, ToolName};
use crate::manifest::{ToolManifest, ToolSpec};
use crate::scope::ScopeSet;
use crate::version::CONTRACT_VERSION;
use crate::visibility::visible_in;

/// How long claims for a call live, in seconds.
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

/// Stub.
#[derive(Debug, Clone)]
pub struct CallContext {
    /// Stub.
    pub issuer: Issuer,
    /// Stub.
    pub subject: SubjectId,
    /// Stub.
    pub grant: GrantId,
    /// Stub.
    pub token_scopes: ScopeSet,
    /// Stub.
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

    /// Stub.
    pub fn claims_for_call(
        &self,
        _ctx: &CallContext,
        tool: &ToolName,
        _now: UnixSeconds,
    ) -> Result<ScopeClaims, CounterpointError> {
        Err(CounterpointError::UnknownTool(tool.clone()))
    }
}

/// Stub.
pub fn last_used_due(_last_written: Option<UnixSeconds>, _now: UnixSeconds) -> bool {
    false
}
