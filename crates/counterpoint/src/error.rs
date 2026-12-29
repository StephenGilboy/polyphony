//! Why a Counterpoint value was refused.

use schemars::JsonSchema;
use serde::Serialize;

use crate::access_assertion::AccessRefusal;
use crate::elicitation::{FormRefusal, RetryRefusal};
use crate::ids::{KeyId, MotifId, ToolName};
use crate::lifetime::LifetimeRefusal;
use crate::panels::PanelBlockRefusal;
use crate::refused::is_refused;
use crate::release::{RELEASE_FORMAT, ReleaseFieldProblem, ReleaseRefusal};
use crate::scope::Scope;
use crate::version::ContractVersion;
use crate::view::ViewUri;

/// The most characters of a refused name an error echoes back.
pub const MAX_ECHO_CHARS: usize = 64;

/// Why a value was refused. Every check in Counterpoint reports one of these.
///
/// Errors echo input only for names we choose (Motif ids, Tool names,
/// Verbs, Scopes, key ids, Contract versions), cut to the first
/// [`MAX_ECHO_CHARS`] characters and shown with Rust's debug escaping, so a
/// newline or terminal escape in the input appears escaped. Opaque ids
/// (Subject, Grant, request), descriptions and input schemas are never echoed:
/// a token or a slice of one must not reach a log. A Release file's refusals
/// echo one word of its author's, an unknown field's name, cut the same way
/// and with every refused character replaced. Scope-claim refusals never
/// carry claim content beyond Motif ids, Scopes and vetted key ids, nor any
/// payload or key bytes.
///
/// On the wire (CTR-0003: the WASM wrapper hands errors to TypeScript) each
/// error is `{"type": "<Variant>", "detail": ...}`, the detail being what
/// the variant already holds and nothing more; a variant with nothing has
/// no detail.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize, JsonSchema)]
#[serde(tag = "type", content = "detail")]
#[non_exhaustive]
pub enum CounterpointError {
    /// A name we choose (`MotifId`, `ToolName`, `Verb`, `Scope`, `KeyId`,
    /// `ContractVersion`) is not in its canonical form.
    #[error("invalid {kind}: {value:?}")]
    InvalidName {
        /// Which kind of name was refused.
        kind: &'static str,
        /// The first [`MAX_ECHO_CHARS`] characters of the refused input.
        value: String,
    },
    /// An opaque id (`SubjectId`, `GrantId`, `RequestId`) is not in its
    /// canonical form. None of the input is kept.
    #[error("invalid {kind} ({len} bytes)")]
    InvalidOpaqueId {
        /// Which kind of id was refused.
        kind: &'static str,
        /// The refused input's length in bytes.
        len: usize,
    },
    /// A Tool in a Tool manifest is named under another Motif.
    #[error("tool {tool} is outside motif {motif}")]
    ToolOutsideMotif {
        /// The Tool.
        tool: ToolName,
        /// The manifest's Motif.
        motif: MotifId,
    },
    /// A Tool requires a Scope that belongs to another Motif.
    #[error("tool {tool} requires scope {scope}, which belongs to another motif")]
    ScopeOutsideMotif {
        /// The Tool.
        tool: ToolName,
        /// The Scope it requires.
        scope: Scope,
    },
    /// A Tool manifest names the same Tool twice.
    #[error("duplicate tool {0}")]
    DuplicateTool(ToolName),
    /// A Scope set's JSON array holds the same Scope twice.
    #[error("duplicate scope {0}")]
    DuplicateScope(Scope),
    /// A Scope set's JSON array is not in strictly ascending order.
    #[error("scope set is not in ascending order")]
    UnsortedScopeSet,
    /// A Tool description is empty, too long or holds a refused character.
    #[error("invalid description: {0}")]
    InvalidDescription(&'static str),
    /// A Tool's input schema breaks a rule.
    #[error("invalid input schema: {0}")]
    InvalidInputSchema(&'static str),
    /// A Tool's input schema has the same key twice in one object.
    #[error("input schema has a duplicate key")]
    DuplicateSchemaKey,
    /// A Tool manifest is longer than `MAX_MANIFEST_BYTES`.
    #[error("manifest too large ({len} bytes)")]
    ManifestTooLarge {
        /// The manifest's length in bytes.
        len: usize,
    },
    /// A Tool's input schema is nested deeper than `MAX_SCHEMA_DEPTH`.
    #[error("input schema nested too deep")]
    NestingTooDeep,
    /// A Tool manifest is not JSON of the right shape (syntax, or a missing,
    /// unknown or wrongly typed field). Holds the position only, never the
    /// parser's message, which can quote input.
    #[error("malformed manifest ({category:?} at line {line} column {column})")]
    MalformedManifest {
        /// Line of the error, from 1.
        line: usize,
        /// Column of the error, from 1.
        column: usize,
        /// What kind of JSON error it was.
        category: JsonErrorCategory,
    },
    /// Signed Scope claims are not in their one canonical shape (segments,
    /// type tag, base64url, JSON). Holds our own reason only, never input.
    #[error("malformed claims: {0}")]
    MalformedClaims(&'static str),
    /// Signed Scope claims are longer than `MAX_SIGNED_CLAIMS_BYTES`, or
    /// claims would be once signed.
    #[error("claims too large ({len} bytes)")]
    ClaimsTooLarge {
        /// The length in bytes.
        len: usize,
    },
    /// An Issuer is not an https URL of the accepted shape. None of the
    /// input is kept.
    #[error("invalid issuer ({len} bytes)")]
    InvalidIssuer {
        /// The refused input's length in bytes.
        len: usize,
    },
    /// The claims name a key id the verifying key set doesn't hold.
    #[error("unknown key {0}")]
    UnknownKey(KeyId),
    /// The signature does not verify (strict Ed25519).
    #[error("bad signature")]
    BadSignature,
    /// The claims' issuer is not the issuer the key set was built for.
    #[error("claims are from another issuer")]
    WrongIssuer,
    /// The claims are for another Motif than the one checking them.
    #[error("claims are for motif {got}, not {expected}")]
    WrongAudience {
        /// The Motif that is checking.
        expected: MotifId,
        /// The claims' audience.
        got: MotifId,
    },
    /// The claims are for another call: another Tool, or other texts than the
    /// Motif received. Never says which, nor holds a digest.
    #[error("claims are for another call")]
    WrongCall,
    /// The texts sent beside the claims are longer than
    /// `MAX_CALL_TEXT_BYTES` together. None of them is kept.
    #[error("call texts too large ({len} bytes)")]
    CallTextsTooLarge {
        /// Their length in bytes, together.
        len: usize,
    },
    /// The claims expired: now is at or after their expiry.
    #[error("claims expired")]
    Expired,
    /// The claims were issued more than the allowed skew after now.
    #[error("claims issued in the future")]
    IssuedInFuture,
    /// The claims' lifetime is longer than `ScopeClaims::MAX_LIFETIME_SECS`.
    #[error("claims lifetime too long")]
    LifetimeTooLong,
    /// The claims expire at or before they were issued.
    #[error("claims lifetime is not above zero")]
    EmptyLifetime,
    /// The claims hold no Scope.
    #[error("claims hold no scopes")]
    NoScopes,
    /// The claims hold a Scope of another Motif than their audience.
    #[error("scope {0} is outside the claims' audience")]
    ScopeOutsideAudience(Scope),
    /// The claims don't allow the Scope a Tool requires.
    #[error("scope {0} not granted")]
    ScopeNotGranted(Scope),
    /// A verifying key is not a point, not canonically encoded, of small
    /// order or not torsion-free.
    #[error("weak verifying key {0}")]
    WeakVerifyingKey(KeyId),
    /// A key set names one key id twice, or holds one key under two ids.
    #[error("duplicate key {0}")]
    DuplicateKey(KeyId),
    /// A key set was built from no keys.
    #[error("empty key set")]
    EmptyKeySet,
    /// A time is above `UnixSeconds::MAX` (2^53 - 1).
    #[error("time out of range")]
    TimeOutOfRange,
    /// No bound Motif's accepted manifest lists this Tool. The same refusal
    /// whether the Tool's Motif is not bound or its manifest doesn't list the
    /// Tool, so it doesn't tell which Motifs are bound.
    #[error("unknown tool {0}")]
    UnknownTool(ToolName),
    /// A Tool manifest names another Motif than the binding it came from.
    #[error("manifest for motif {manifest} came from binding {binding}")]
    ManifestMotifMismatch {
        /// The Motif id of the binding.
        binding: MotifId,
        /// The Motif id the manifest names.
        manifest: MotifId,
    },
    /// A Tool manifest's Contract version is not compatible with
    /// `CONTRACT_VERSION`, or is older than `NAMED_CALL_SINCE`.
    #[error("motif {motif} speaks contract {theirs}, not compatible with {ours}")]
    IncompatibleContract {
        /// The Motif.
        motif: MotifId,
        /// The manifest's Contract version.
        theirs: ContractVersion,
        /// This build's Contract version.
        ours: ContractVersion,
    },
    /// A Motif id is already bound to an accepted manifest.
    #[error("motif {0} is already bound")]
    MotifAlreadyBound(MotifId),
    /// A Motif id is reserved: `cadence` for Cadence's own Tools (D-61),
    /// `site` for Overture's own Panel kinds (CTR-0009).
    #[error("motif {0} is reserved")]
    ReservedMotif(MotifId),
    /// An email address is not one Counterpoint accepts (D-197). Holds our
    /// own reason only, never the address.
    #[error("invalid email: {0}")]
    InvalidEmail(&'static str),
    /// An email address, as typed, is longer than `MAX_EMAIL_BYTES`.
    #[error("email too long ({len} bytes)")]
    EmailTooLong {
        /// The input's length in bytes.
        len: usize,
    },
    /// A scope request is longer than `MAX_SCOPE_REQUEST_BYTES`.
    #[error("scope request too large ({len} bytes)")]
    ScopeRequestTooLarge {
        /// The request's length in bytes.
        len: usize,
    },
    /// Held Scopes include one the Subject may not be granted (the first
    /// such Scope, in ascending order).
    #[error("scope {0} is not grantable to this subject")]
    ScopesNotGrantable(Scope),
    /// A Health policy has a zero or inverted threshold (CTR-0007). Holds
    /// our own reason only.
    #[error("invalid health policy: {0}")]
    InvalidHealthPolicy(&'static str),
    /// A health value (a Motif's health, an event, a probe answer, the
    /// registry, the isolate's breakers) is not of its shape. Holds our own
    /// reason only, never input.
    #[error("malformed health value: {0}")]
    MalformedHealthValue(&'static str),
    /// Lockdown is on: no Tool call is routed (D-37, D-60's first check).
    #[error("locked down")]
    LockedDown,
    /// The registry snapshot is missing, unreadable or older than the
    /// Health policy allows, so no call is routed (D-60: fail closed).
    #[error("motif registry unavailable")]
    RegistryUnavailable,
    /// The Tool's Motif is not routable (absent from the registry, Offline or
    /// Disabled) or this isolate's breaker for it is open. One refusal with
    /// no state or reason, so a caller learns nothing more (D-60).
    #[error("motif unavailable")]
    MotifUnavailable,
    /// A view in a Tool manifest, or a Tool's `ui` reference, names a View
    /// URI under another Motif (CTR-0008).
    #[error("view {view} is outside motif {motif}")]
    ViewOutsideMotif {
        /// The View URI.
        view: ViewUri,
        /// The manifest's Motif.
        motif: MotifId,
    },
    /// A Tool manifest lists the same view twice.
    #[error("duplicate view {0}")]
    DuplicateView(ViewUri),
    /// A Tool's `ui` reference names a view its manifest doesn't list.
    #[error("tool {tool} names view {view}, which the manifest does not list")]
    UnknownViewReference {
        /// The Tool.
        tool: ToolName,
        /// The View URI it names.
        view: ViewUri,
    },
    /// A Tool manifest lists a view no Tool names.
    #[error("view {0} is named by no tool")]
    UnreferencedView(ViewUri),
    /// No view the caller may read has this URI. The same refusal whether
    /// the URI is malformed, no manifest lists it, or no Tool naming it is
    /// visible to the caller, so it is never an oracle (D-62).
    #[error("unknown view")]
    UnknownView,
    /// A UI resource is longer than `MAX_UI_RESOURCE_BYTES`.
    #[error("ui resource too large ({len} bytes)")]
    UiResourceTooLarge {
        /// The resource's length in bytes.
        len: usize,
    },
    /// A UI resource is not JSON of the right shape (syntax, or a missing,
    /// unknown, repeated or wrongly typed field, `blob` included). Holds the
    /// position only, never the parser's message.
    #[error("malformed ui resource ({category:?} at line {line} column {column})")]
    MalformedUiResource {
        /// Line of the error, from 1.
        line: usize,
        /// Column of the error, from 1.
        column: usize,
        /// What kind of JSON error it was.
        category: JsonErrorCategory,
    },
    /// A UI resource breaks a rule of D-63 (MIME type, declared domains or
    /// permissions, the CSP prologue, scripts). Holds our own reason only,
    /// never HTML.
    #[error("invalid ui resource: {0}")]
    InvalidUiResource(&'static str),
    /// A view's HTML does not have the SHA-256 its manifest lists. Holds the
    /// View URI only, never either digest.
    #[error("view {0} does not match its pinned digest")]
    ViewDigestMismatch(ViewUri),
    /// A Tool's annotations contradict each other. Holds our own reason only.
    #[error("invalid annotations: {0}")]
    InvalidAnnotations(&'static str),
    /// A Cloudflare Access assertion (`Cf-Access-Jwt-Assertion`) is longer
    /// than `MAX_ACCESS_ASSERTION_BYTES` (CAD-0002).
    #[error("access assertion too large ({len} bytes)")]
    AccessAssertionTooLarge {
        /// The assertion's length in bytes.
        len: usize,
    },
    /// The Access team's key set (its certs) is longer than
    /// `MAX_ACCESS_KEYS_BYTES`.
    #[error("access keys too large ({len} bytes)")]
    AccessKeysTooLarge {
        /// The key set's length in bytes.
        len: usize,
    },
    /// A Cloudflare Access assertion was refused (CAD-0002, FU-152). Holds
    /// the reason only: never the token, a claim or a key.
    #[error("access assertion refused: {0:?}")]
    AccessAssertionRefused(AccessRefusal),
    /// A configured lifetime was refused (FER-0001, D-240). Names the
    /// setting (`lifetimes` for the config as a whole) and the reason,
    /// never the value.
    #[error("invalid lifetime {setting}: {reason:?}")]
    InvalidLifetime {
        /// The setting: `sign_in_link`, `access_token`, `grant_visitor`,
        /// `grant_owner`, or `lifetimes`.
        setting: &'static str,
        /// Why it was refused.
        reason: LifetimeRefusal,
    },
    /// The Panel vocabulary breaks a rule (CTR-0009): names the kind, cut
    /// to [`MAX_ECHO_CHARS`] characters (none when the file itself is
    /// malformed), and our own reason.
    #[error("invalid panel vocabulary ({kind:?}): {why}")]
    InvalidPanelVocabulary {
        /// The kind's name, cut, if the entry was read.
        kind: Option<String>,
        /// Why it was refused.
        why: &'static str,
    },
    /// A Page's Panel Block is not a listed kind with arguments within its
    /// bounds (CTR-0009). Names the Block's position among the Page's
    /// Blocks, from 0, and a fixed reason; never the Page's text.
    #[error("invalid panel block at {at}: {why:?}")]
    InvalidPanelBlock {
        /// The Block's position, from 0.
        at: u32,
        /// Why it was refused.
        why: PanelBlockRefusal,
    },
    /// A Page has more than `MAX_PAGE_BLOCKS` Blocks.
    #[error("too many page blocks ({count})")]
    TooManyPageBlocks {
        /// How many Blocks it has.
        count: usize,
    },
    /// Page Blocks' JSON is longer than `MAX_PAGE_BLOCKS_BYTES`.
    #[error("page blocks too large ({len} bytes)")]
    PageBlocksTooLarge {
        /// The text's length in bytes.
        len: usize,
    },
    /// Page Blocks are not JSON of their one shape (syntax, or a missing,
    /// unknown, repeated or wrongly typed member). Holds the position only,
    /// never the parser's message.
    #[error("malformed page blocks ({category:?} at line {line} column {column})")]
    MalformedPageBlocks {
        /// Line of the error, from 1.
        line: usize,
        /// Column of the error, from 1.
        column: usize,
        /// What kind of JSON error it was.
        category: JsonErrorCategory,
    },
    /// A Panel named outside a Page (a kind and its arguments, as `copyKey`
    /// takes them) is not a listed kind with arguments within its bounds,
    /// or its arguments are not one JSON object with no repeated key.
    #[error("invalid panel: {why:?}")]
    InvalidPanel {
        /// Why it was refused.
        why: PanelBlockRefusal,
    },
    /// A Viewer tier name that isn't `public` or `owner`, or one the entry
    /// point builds no Viewer for (v1 plans for the public tier only).
    #[error("invalid viewer tier")]
    InvalidViewerTier,
    /// A Panel policy has a zero or inverted time (CTR-0009). Holds our own
    /// reason only.
    #[error("invalid panel policy: {0}")]
    InvalidPanelPolicy(&'static str),
    /// A Panel value crossing into Counterpoint (a Tool result, an outcome's
    /// inputs) is not of its shape. Holds our own reason only, never input.
    #[error("malformed panel value: {0}")]
    MalformedPanelValue(&'static str),
    /// An input-required Tool result's form or request state breaks a rule
    /// (CTR-0010). Holds a fixed reason only, never the form's text.
    #[error("invalid form: {why}")]
    InvalidForm {
        /// Why it was refused.
        why: FormRefusal,
    },
    /// An input-required Tool result's JSON is longer than
    /// `MAX_INPUT_REQUIRED_BYTES`.
    #[error("input-required result too large ({len} bytes)")]
    InputRequiredTooLarge {
        /// The text's length in bytes.
        len: usize,
    },
    /// A Tool result is not JSON of its shape. Holds the position only,
    /// never the parser's message.
    #[error("malformed tool result ({category:?} at line {line} column {column})")]
    MalformedToolResult {
        /// Line of the error, from 1.
        line: usize,
        /// Column of the error, from 1.
        column: usize,
        /// What kind of JSON error it was.
        category: JsonErrorCategory,
    },
    /// A Tool result read as input-required is of another kind.
    #[error("not an input-required result")]
    NotInputRequired,
    /// A retried call's input, or one response handed back, breaks a rule
    /// (CTR-0010). Holds a fixed reason only, never the input.
    #[error("invalid retry: {why}")]
    InvalidRetry {
        /// Why it was refused.
        why: RetryRefusal,
    },
    /// A retried call's `inputResponses` (or one response, or a `_meta`)
    /// as JSON text is longer than `MAX_RETRY_BYTES`.
    #[error("retry input too large ({len} bytes)")]
    RetryTooLarge {
        /// The text's length in bytes.
        len: usize,
    },
    /// A Confirmation is opened with counts that aren't its kind's or can't
    /// be true (FER-0013), or an answer about one, a Motif's or Fermata's,
    /// isn't of its shape (CAD-0014). Holds our own reason only.
    #[error("invalid confirmation: {0}")]
    InvalidConfirmation(&'static str),
    /// A Release file is longer than `MAX_RELEASE_BYTES` (KIT-0001).
    #[error("release file too large ({len} bytes)")]
    ReleaseTooLarge {
        /// The file's length in bytes.
        len: usize,
    },
    /// A Release file's format is above `RELEASE_FORMAT`: it is not
    /// malformed, this Polyphony is too old for it.
    #[error("release file of format {format}, newer than this Polyphony reads ({RELEASE_FORMAT})")]
    ReleaseFormatTooNew {
        /// The format the file names.
        format: u64,
    },
    /// A Release file is not JSON. Holds the position only, never the
    /// parser's message.
    #[error("release file is not JSON ({category:?} at line {line} column {column})")]
    MalformedRelease {
        /// Line of the error, from 1.
        line: usize,
        /// Column of the error, from 1.
        column: usize,
        /// What kind of JSON error it was.
        category: JsonErrorCategory,
    },
    /// A value in a Release file breaks a rule. Holds its place and a fixed
    /// reason, never the value.
    #[error("release file, at {at}: {why}")]
    InvalidRelease {
        /// Where: field names of the format and positions from 0, such as
        /// `$.scopes[2].effect`.
        at: String,
        /// Why it was refused.
        why: ReleaseRefusal,
    },
    /// An object in a Release file has a field the format doesn't, or one
    /// field twice.
    #[error("release file, at {at}: the field {field:?} {why}")]
    ReleaseField {
        /// Where the object is.
        at: String,
        /// The field's name, cut to [`MAX_ECHO_CHARS`] characters, each
        /// refused character replaced by U+FFFD.
        field: String,
        /// What is wrong with it.
        why: ReleaseFieldProblem,
    },
    /// The Tool manifest in a Release file was refused by the manifest's own
    /// judge.
    #[error("release file, at {at}: {reason}")]
    ReleaseManifest {
        /// Where: a part of the manifest, or the whole.
        at: String,
        /// That judge's error, printed: a name it echoes is debug-escaped,
        /// so no refused character is in it.
        reason: String,
    },
}

/// What kind of JSON error made a Tool manifest or a UI resource malformed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum JsonErrorCategory {
    /// Not valid JSON.
    Syntax,
    /// Valid JSON of the wrong shape.
    Data,
    /// The input ended early.
    Eof,
}

impl CounterpointError {
    /// A refused name, echoing at most [`MAX_ECHO_CHARS`] characters of it.
    pub(crate) fn invalid_name(kind: &'static str, input: &str) -> Self {
        Self::InvalidName {
            kind,
            value: input.chars().take(MAX_ECHO_CHARS).collect(),
        }
    }

    /// A refused opaque id, keeping only its length.
    pub(crate) fn invalid_opaque_id(kind: &'static str, input: &str) -> Self {
        Self::InvalidOpaqueId {
            kind,
            len: input.len(),
        }
    }

    /// A serde_json error, keeping its position and category only.
    pub(crate) fn malformed(error: &serde_json::Error) -> Self {
        let (line, column, category) = position(error);
        Self::MalformedManifest {
            line,
            column,
            category,
        }
    }

    /// A serde_json error reading Page Blocks, keeping its position and
    /// category only.
    pub(crate) fn malformed_page_blocks(error: &serde_json::Error) -> Self {
        let (line, column, category) = position(error);
        Self::MalformedPageBlocks {
            line,
            column,
            category,
        }
    }

    /// A serde_json error reading a Tool result, keeping its position and
    /// category only.
    pub(crate) fn malformed_tool_result(error: &serde_json::Error) -> Self {
        let (line, column, category) = position(error);
        Self::MalformedToolResult {
            line,
            column,
            category,
        }
    }

    /// A serde_json error reading a Release file, keeping its position and
    /// category only.
    pub(crate) fn malformed_release(error: &serde_json::Error) -> Self {
        let (line, column, category) = position(error);
        Self::MalformedRelease {
            line,
            column,
            category,
        }
    }

    /// A refused field name in a Release file's object at `at`.
    pub(crate) fn release_field(at: &str, field: &str, why: ReleaseFieldProblem) -> Self {
        Self::ReleaseField {
            at: at.to_owned(),
            field: field
                .chars()
                .take(MAX_ECHO_CHARS)
                .map(|c| {
                    if is_refused(c) {
                        char::REPLACEMENT_CHARACTER
                    } else {
                        c
                    }
                })
                .collect(),
            why,
        }
    }

    /// The manifest judge's printed `reason`, for the part at `at`.
    pub(crate) fn release_manifest(at: &str, reason: String) -> Self {
        Self::ReleaseManifest {
            at: at.to_owned(),
            reason,
        }
    }

    /// A serde_json error reading a UI resource, keeping its position and
    /// category only.
    pub(crate) fn malformed_ui_resource(error: &serde_json::Error) -> Self {
        let (line, column, category) = position(error);
        Self::MalformedUiResource {
            line,
            column,
            category,
        }
    }
}

/// A serde_json error's line, column and category.
fn position(error: &serde_json::Error) -> (usize, usize, JsonErrorCategory) {
    let category = match error.classify() {
        serde_json::error::Category::Data => JsonErrorCategory::Data,
        serde_json::error::Category::Eof => JsonErrorCategory::Eof,
        // Io can't arise from a &str.
        serde_json::error::Category::Syntax | serde_json::error::Category::Io => {
            JsonErrorCategory::Syntax
        }
    };
    (error.line(), error.column(), category)
}
