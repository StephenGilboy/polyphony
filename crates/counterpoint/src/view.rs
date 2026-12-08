//! Motif views (CTR-0008, D-62, D-63): the View URI, a Tool's `ui`
//! reference and Visibility, the views a Tool manifest lists with their View
//! digests, Tool annotations, who may read a view, and the UI resource check.
//!
//! Every rule about what a view may be is checked here, never trusted from
//! the Motif: Cadence (CAD-0009) and the view bridge (MUI-0001) only call
//! these functions. Access to a view never exceeds access to a Tool that
//! names it, and Visibility and annotations are never read by an access
//! rule: an app-only Tool is not a trusted Tool.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::BTreeSet;
use std::fmt;
use std::hash::{Hash, Hasher};

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::de::{Deserializer, IgnoredAny};
use serde::{Deserialize, Serialize};

use crate::digest::Sha256Digest;
use crate::error::CounterpointError;
use crate::ids::{MotifId, is_name};
use crate::manifest::{ToolManifest, is_clean_text, scan_nesting};
use crate::scope::{Scope, ScopeSet};
use crate::version::CONTRACT_VERSION;
use crate::visibility::visible_in;

/// The longest UI resource [`check_ui_resource`] reads, in bytes (256 KiB).
/// A view is one HTML file with every script and style inlined; Echo's and
/// the status view are a few KiB, so this leaves room for the view bridge
/// without letting a Motif hand Cadence an unbounded page (D-63).
pub const MAX_UI_RESOURCE_BYTES: usize = 256 * 1024;

/// The one MIME type a UI resource may have (MCP Apps, 2026-01-26).
pub const UI_RESOURCE_MIME_TYPE: &str = "text/html;profile=mcp-app";

/// The deepest bracket nesting a UI resource may have: the resource,
/// `_meta`, `ui`, `csp` or `permissions`, and one list or object in it.
const UI_RESOURCE_DEPTH: usize = 5;

const SCHEME: &str = "ui://";

// ------------------------------------------------------------- View URI

/// A view's URI: exactly `ui://<motif>/<view>`, both parts with the Motif id
/// charset (`^[a-z][a-z0-9_]{0,31}$`). Parsed byte for byte and never
/// normalised: case, a trailing `/`, `%`, `?`, `#`, dot segments and
/// look-alikes are refused (`InvalidName` with kind `ViewUri`).
///
/// ```
/// use counterpoint::ViewUri;
///
/// let uri = ViewUri::try_from("ui://echo/main").unwrap();
/// assert_eq!(uri.motif().as_str(), "echo");
/// assert_eq!(uri.view(), "main");
/// assert!(ViewUri::try_from("ui://echo/Main").is_err());
/// ```
#[derive(Clone, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ViewUri {
    full: String,
    motif: MotifId,
}

impl ViewUri {
    /// The Motif the view belongs to.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// The part after the Motif id and `/`.
    pub fn view(&self) -> &str {
        self.full
            .get(SCHEME.len() + self.motif.as_str().len() + 1..)
            .unwrap_or_default()
    }

    /// The View URI as a string.
    pub fn as_str(&self) -> &str {
        &self.full
    }

    fn parse(s: &str) -> Option<MotifId> {
        let rest = s.strip_prefix(SCHEME)?;
        let (motif, view) = rest.split_once('/')?;
        if is_name(view) {
            MotifId::try_from(motif).ok()
        } else {
            None
        }
    }
}

impl TryFrom<&str> for ViewUri {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        match Self::parse(s) {
            Some(motif) => Ok(Self {
                full: s.to_owned(),
                motif,
            }),
            None => Err(CounterpointError::invalid_name("ViewUri", s)),
        }
    }
}

impl TryFrom<String> for ViewUri {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Self::try_from(s.as_str())
    }
}

impl From<ViewUri> for String {
    fn from(u: ViewUri) -> String {
        u.full
    }
}

impl PartialEq for ViewUri {
    fn eq(&self, other: &Self) -> bool {
        self.full == other.full
    }
}

impl Eq for ViewUri {}

impl PartialOrd for ViewUri {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for ViewUri {
    fn cmp(&self, other: &Self) -> Ordering {
        self.full.cmp(&other.full)
    }
}

impl Hash for ViewUri {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.full.hash(state);
    }
}

impl fmt::Display for ViewUri {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.full)
    }
}

impl fmt::Debug for ViewUri {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ViewUri({:?})", self.full)
    }
}

impl JsonSchema for ViewUri {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("ViewUri")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "A view's URI: ui://<motif>/<view>, both parts 1 to 32 lower-case ASCII letters, digits and _, starting with a letter.",
            "type": "string",
            "pattern": "^ui://[a-z][a-z0-9_]{0,31}/[a-z][a-z0-9_]{0,31}$",
            "maxLength": 70,
        })
    }
}

/// The View digest of a view's HTML: the SHA-256 of its UTF-8 bytes, as a
/// manifest pins it. For build tools (MUI-0001) and the edge.
pub fn view_digest(html: &str) -> Sha256Digest {
    Sha256Digest::of(html.as_bytes())
}

// ------------------------------------------------- ui reference, Visibility

/// Who a Tool with a view is for: the model, the view itself (app-only), or
/// both (the default). Never read by an access rule: an app-only Tool needs
/// its Scope exactly like any Tool (D-63). CAD-0009 maps it to MCP's
/// `visibility` array.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
pub enum Visibility {
    /// The model and the view (MCP's `["model", "app"]`).
    #[default]
    #[serde(rename = "both")]
    ModelAndApp,
    /// The model only.
    #[serde(rename = "model")]
    Model,
    /// The view only: hidden from the model's Tool list by the host.
    #[serde(rename = "app")]
    App,
}

/// A Tool's `ui` reference: the view it opens and its Visibility.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawToolUi")]
pub struct ToolUi {
    view: ViewUri,
    visibility: Visibility,
}

impl ToolUi {
    /// A `ui` reference. Whether the view is in the Tool's manifest is the
    /// manifest's rule.
    pub fn new(view: ViewUri, visibility: Visibility) -> Self {
        Self { view, visibility }
    }

    /// The view the Tool opens.
    pub fn view(&self) -> &ViewUri {
        &self.view
    }

    /// Who the Tool is for.
    pub fn visibility(&self) -> Visibility {
        self.visibility
    }
}

// A ui reference as it arrives. The doc comment is the exported schema's text.
/// The view a Tool opens, and who the Tool is for.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ToolUi")]
pub(crate) struct RawToolUi {
    /// The View URI, one the manifest lists.
    #[schemars(with = "ViewUri")]
    view: String,
    /// Who the Tool is for; "both" when absent.
    #[serde(default)]
    visibility: Option<Visibility>,
}

impl TryFrom<RawToolUi> for ToolUi {
    type Error = CounterpointError;
    fn try_from(raw: RawToolUi) -> Result<Self, Self::Error> {
        Ok(Self::new(
            ViewUri::try_from(raw.view)?,
            raw.visibility.unwrap_or_default(),
        ))
    }
}

impl JsonSchema for ToolUi {
    fn schema_name() -> Cow<'static, str> {
        RawToolUi::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawToolUi::json_schema(generator)
    }
}

// ----------------------------------------------------- Tool annotations

/// MCP's Tool annotations: hints for the client and the model, never
/// enforcement. No access rule reads them. `readOnlyHint` true with
/// `destructiveHint` true is refused as a contradiction
/// (`InvalidAnnotations`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawToolAnnotations", rename_all = "camelCase")]
pub struct ToolAnnotations {
    #[serde(skip_serializing_if = "Option::is_none")]
    read_only_hint: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    destructive_hint: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    idempotent_hint: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    open_world_hint: Option<bool>,
}

impl ToolAnnotations {
    /// Tool annotations, refusing `read_only_hint` and `destructive_hint`
    /// both true.
    pub fn new(
        read_only_hint: Option<bool>,
        destructive_hint: Option<bool>,
        idempotent_hint: Option<bool>,
        open_world_hint: Option<bool>,
    ) -> Result<Self, CounterpointError> {
        if read_only_hint == Some(true) && destructive_hint == Some(true) {
            return Err(CounterpointError::InvalidAnnotations(
                "read-only and destructive",
            ));
        }
        Ok(Self {
            read_only_hint,
            destructive_hint,
            idempotent_hint,
            open_world_hint,
        })
    }

    /// MCP's `readOnlyHint`.
    pub fn read_only_hint(&self) -> Option<bool> {
        self.read_only_hint
    }

    /// MCP's `destructiveHint`.
    pub fn destructive_hint(&self) -> Option<bool> {
        self.destructive_hint
    }

    /// MCP's `idempotentHint`.
    pub fn idempotent_hint(&self) -> Option<bool> {
        self.idempotent_hint
    }

    /// MCP's `openWorldHint`.
    pub fn open_world_hint(&self) -> Option<bool> {
        self.open_world_hint
    }
}

// Annotations as they arrive. The doc comment is the exported schema's text.
/// MCP Tool annotations: hints only, never enforcement. readOnlyHint and
/// destructiveHint may not both be true. No other annotation is accepted.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
#[schemars(rename = "ToolAnnotations")]
pub(crate) struct RawToolAnnotations {
    /// The Tool changes nothing.
    #[serde(default)]
    read_only_hint: Option<bool>,
    /// The Tool may destroy data (meaningful only when not read-only).
    #[serde(default)]
    destructive_hint: Option<bool>,
    /// Calling the Tool again with the same arguments changes nothing more.
    #[serde(default)]
    idempotent_hint: Option<bool>,
    /// The Tool reaches beyond its Motif's own data.
    #[serde(default)]
    open_world_hint: Option<bool>,
}

impl TryFrom<RawToolAnnotations> for ToolAnnotations {
    type Error = CounterpointError;
    fn try_from(raw: RawToolAnnotations) -> Result<Self, Self::Error> {
        Self::new(
            raw.read_only_hint,
            raw.destructive_hint,
            raw.idempotent_hint,
            raw.open_world_hint,
        )
    }
}

impl JsonSchema for ToolAnnotations {
    fn schema_name() -> Cow<'static, str> {
        RawToolAnnotations::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawToolAnnotations::json_schema(generator)
    }
}

// ------------------------------------------------------- views listed

/// One view a Tool manifest lists: its View URI and the View digest of its
/// HTML, which pins it (D-63) and puts it in the Manifest digest (D-60).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawViewSpec")]
pub struct ViewSpec {
    uri: ViewUri,
    sha256: Sha256Digest,
}

impl ViewSpec {
    /// A listed view.
    pub fn new(uri: ViewUri, sha256: Sha256Digest) -> Self {
        Self { uri, sha256 }
    }

    /// The view's URI.
    pub fn uri(&self) -> &ViewUri {
        &self.uri
    }

    /// The pinned View digest.
    pub fn sha256(&self) -> &Sha256Digest {
        &self.sha256
    }
}

// A listed view as it arrives. The doc comment is the exported schema's text.
/// One view of the Motif: its URI and the SHA-256 of its HTML.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ViewSpec")]
pub(crate) struct RawViewSpec {
    /// The View URI, under the manifest's Motif.
    #[schemars(with = "ViewUri")]
    uri: String,
    /// The SHA-256 of the view's HTML, 64 lower-case hex characters.
    #[schemars(with = "Sha256Digest")]
    sha256: String,
}

impl TryFrom<RawViewSpec> for ViewSpec {
    type Error = CounterpointError;
    fn try_from(raw: RawViewSpec) -> Result<Self, Self::Error> {
        Ok(Self::new(
            ViewUri::try_from(raw.uri)?,
            Sha256Digest::try_from(raw.sha256)?,
        ))
    }
}

impl JsonSchema for ViewSpec {
    fn schema_name() -> Cow<'static, str> {
        RawViewSpec::schema_name()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawViewSpec::json_schema(generator)
    }
}

// ------------------------------------------------------- reading a view

/// The required Scopes of the Tools that name `view`, from manifests whose
/// Contract version is compatible with [`CONTRACT_VERSION`] (the filter
/// [`crate::visible_tools`] uses). A Scope set may read the view only if it
/// allows one of them.
pub fn view_scopes<'a>(
    manifests: impl IntoIterator<Item = &'a ToolManifest>,
    view: &ViewUri,
) -> BTreeSet<&'a Scope> {
    manifests
        .into_iter()
        .filter(|m| m.contract().is_compatible_with(&CONTRACT_VERSION))
        .flat_map(ToolManifest::tools)
        .filter(|t| t.ui().is_some_and(|u| u.view() == view))
        .map(|t| t.required_scope())
        .collect()
}

/// The view `uri` names, if `scopes` may read it: the view is listed in the
/// compatible manifest of its own Motif, and `scopes` sees (the same filter
/// as [`crate::visible_tools`]) a Tool in that manifest that names it.
///
/// Every miss is the one refusal `UnknownView`, echoing nothing: a malformed
/// URI, a Motif with no manifest, a view no manifest lists and a view whose
/// Tools the caller can't see can't be told apart (D-62). Availability
/// (CTR-0007) is the caller's to apply after this, in D-60's order.
pub fn resolve_view<'a>(
    manifests: impl IntoIterator<Item = &'a ToolManifest>,
    scopes: &ScopeSet,
    uri: &str,
) -> Result<&'a ViewSpec, CounterpointError> {
    let uri = ViewUri::try_from(uri).map_err(|_| CounterpointError::UnknownView)?;
    for manifest in manifests {
        if manifest.motif() != uri.motif()
            || !manifest.contract().is_compatible_with(&CONTRACT_VERSION)
        {
            continue;
        }
        let Some(spec) = manifest.views().iter().find(|v| v.uri() == &uri) else {
            continue;
        };
        if visible_in([manifest], scopes)
            .iter()
            .any(|t| t.ui().is_some_and(|u| u.view() == &uri))
        {
            return Ok(spec);
        }
    }
    Err(CounterpointError::UnknownView)
}

// ------------------------------------------------------- UI resource

/// A UI resource that passed [`check_ui_resource`]: what Cadence passes on.
/// Serialises to MCP's resource-contents shape with only these fields:
/// `uri`, `mimeType` (always [`UI_RESOURCE_MIME_TYPE`]), `text` and, when
/// the Motif gave it, `_meta.ui.prefersBorder`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UiResource {
    uri: ViewUri,
    text: String,
    prefers_border: Option<bool>,
}

impl UiResource {
    /// The view's URI: the one that was asked for.
    pub fn uri(&self) -> &ViewUri {
        &self.uri
    }

    /// The view's HTML.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// Whether the view would like the host to draw a border.
    pub fn prefers_border(&self) -> Option<bool> {
        self.prefers_border
    }
}

#[derive(Serialize)]
struct WireResource<'a> {
    uri: &'a ViewUri,
    #[serde(rename = "mimeType")]
    mime_type: &'static str,
    text: &'a str,
    #[serde(rename = "_meta", skip_serializing_if = "Option::is_none")]
    meta: Option<WireMeta>,
}

#[derive(Serialize)]
struct WireMeta {
    ui: WireMetaUi,
}

#[derive(Serialize)]
struct WireMetaUi {
    #[serde(rename = "prefersBorder")]
    prefers_border: bool,
}

impl Serialize for UiResource {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        WireResource {
            uri: &self.uri,
            mime_type: UI_RESOURCE_MIME_TYPE,
            text: &self.text,
            meta: self.prefers_border.map(|prefers_border| WireMeta {
                ui: WireMetaUi { prefers_border },
            }),
        }
        .serialize(s)
    }
}

impl JsonSchema for UiResource {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("UiResource")
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        let uri = generator.subschema_for::<ViewUri>();
        let empty = json_schema!({"type": "array", "items": {"type": "string"}, "maxItems": 0});
        json_schema!({
            "description": "A Motif view as resources/read returns it (MCP Apps), limited by D-63: HTML text only (no blob), no csp domains, no permissions, no domain. The checked resource Cadence passes on has the same shape with only uri, mimeType, text and _meta.ui.prefersBorder.",
            "type": "object",
            "properties": {
                "uri": uri,
                "mimeType": {"description": "Exactly text/html;profile=mcp-app.", "const": UI_RESOURCE_MIME_TYPE},
                "text": {"description": "The view's HTML: the fixed prologue with its CSP meta tag, then content with every script and style inlined.", "type": "string"},
                "_meta": {
                    "type": "object",
                    "properties": {
                        "ui": {
                            "type": "object",
                            "properties": {
                                "csp": {
                                    "description": "Empty lists only: a view reaches no other origin.",
                                    "type": "object",
                                    "properties": {
                                        "connectDomains": empty.clone(),
                                        "resourceDomains": empty.clone(),
                                        "frameDomains": empty.clone(),
                                        "baseUriDomains": empty,
                                    },
                                    "additionalProperties": false,
                                },
                                "permissions": {
                                    "description": "Empty only: a view asks for no permission.",
                                    "type": "object",
                                    "properties": {},
                                    "additionalProperties": false,
                                },
                                "prefersBorder": {"type": "boolean"},
                            },
                            "additionalProperties": false,
                        },
                    },
                    "additionalProperties": false,
                },
            },
            "required": ["uri", "mimeType", "text"],
            "additionalProperties": false,
        })
    }
}

/// Present when its key is, whatever its value (even `null`), so a
/// declared permission can't hide behind `null`.
#[derive(Default)]
struct Present(bool);

impl<'de> Deserialize<'de> for Present {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        IgnoredAny::deserialize(d).map(|_| Present(true))
    }
}

// A UI resource as it arrives: shape only. Every rule runs in
// `check_ui_resource`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawUiResource {
    uri: String,
    #[serde(rename = "mimeType")]
    mime_type: String,
    text: String,
    #[serde(rename = "_meta", default)]
    meta: Option<RawMeta>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawMeta {
    #[serde(default)]
    ui: Option<RawMetaUi>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawMetaUi {
    #[serde(default)]
    csp: Option<RawCsp>,
    #[serde(default)]
    permissions: Option<RawPermissions>,
    #[serde(default)]
    domain: Present,
    #[serde(default)]
    prefers_border: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawCsp {
    #[serde(default)]
    connect_domains: Option<Vec<String>>,
    #[serde(default)]
    resource_domains: Option<Vec<String>>,
    #[serde(default)]
    frame_domains: Option<Vec<String>>,
    #[serde(default)]
    base_uri_domains: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawPermissions {
    #[serde(default)]
    camera: Present,
    #[serde(default)]
    microphone: Present,
    #[serde(default)]
    geolocation: Present,
    #[serde(default)]
    clipboard_write: Present,
}

/// Checks a UI resource a Motif returned for a read of `requested`, against
/// `manifest` (the Motif's accepted Tool manifest). In this order, the first
/// failure returned:
///
/// 1. Longer than [`MAX_UI_RESOURCE_BYTES`]: `UiResourceTooLarge`, before
///    any parsing; then brackets nested deeper than the shape allows:
///    `NestingTooDeep`.
/// 2. Not MCP's resource-contents shape, every level closed (`blob`, a
///    repeated key and any field the contract doesn't know included):
///    `MalformedUiResource`, position only.
/// 3. HTML holding a refused character other than tab and newline:
///    `InvalidUiResource("a refused character")`, before anything reads it.
/// 4. A `uri` that isn't `requested`, or `requested` not listed in
///    `manifest`: `UnknownView`.
/// 5. A MIME type other than exactly [`UI_RESOURCE_MIME_TYPE`].
/// 6. Any `csp` domain, any permission, or a `domain` (D-63).
/// 7. HTML that doesn't start with the fixed prologue: `<!doctype html>`,
///    `<html lang="..">`, `<head>`, `<meta charset="utf-8">`, then
///    `<meta http-equiv="Content-Security-Policy" content="P">`, only ASCII
///    whitespace between them. `P` is `; `-separated directives, each once:
///    `default-src 'none'`, `connect-src 'none'`, `base-uri 'none'` and
///    `form-action 'none'` (all required), and optionally `script-src` and
///    `style-src`, each `'none'` or `'sha256-..'` sources. Nothing else.
/// 8. After the prologue, in any letter case and anywhere (comments
///    included): any `http-equiv`, any `integrity`, any `srcdoc` (its
///    value is decoded once, so encoded markup there would pass the other
///    matches), or a `<script` not followed directly by `>`. So no external
///    script, whatever its hash.
/// 9. A View digest other than the one `manifest` pins:
///    `ViewDigestMismatch`, naming the view, never a digest.
///
/// No error carries HTML.
pub fn check_ui_resource(
    json: &str,
    manifest: &ToolManifest,
    requested: &ViewUri,
) -> Result<UiResource, CounterpointError> {
    if json.len() > MAX_UI_RESOURCE_BYTES {
        return Err(CounterpointError::UiResourceTooLarge { len: json.len() });
    }
    if scan_nesting(json.as_bytes(), UI_RESOURCE_DEPTH).is_none() {
        return Err(CounterpointError::NestingTooDeep);
    }
    let raw: RawUiResource =
        serde_json::from_str(json).map_err(|e| CounterpointError::malformed_ui_resource(&e))?;
    if !is_clean_text(&raw.text) {
        return Err(invalid("a refused character"));
    }
    let uri = ViewUri::try_from(raw.uri).map_err(|_| CounterpointError::UnknownView)?;
    if &uri != requested {
        return Err(CounterpointError::UnknownView);
    }
    let spec = manifest
        .views()
        .iter()
        .find(|v| v.uri() == requested)
        .ok_or(CounterpointError::UnknownView)?;
    if raw.mime_type != UI_RESOURCE_MIME_TYPE {
        return Err(invalid("mime type"));
    }
    let ui = raw.meta.and_then(|m| m.ui);
    let prefers_border = match ui {
        Some(ui) => {
            check_declarations(&ui)?;
            ui.prefers_border
        }
        None => None,
    };
    check_html(&raw.text)?;
    if &view_digest(&raw.text) != spec.sha256() {
        return Err(CounterpointError::ViewDigestMismatch(requested.clone()));
    }
    Ok(UiResource {
        uri,
        text: raw.text,
        prefers_border,
    })
}

fn invalid(reason: &'static str) -> CounterpointError {
    CounterpointError::InvalidUiResource(reason)
}

fn check_declarations(ui: &RawMetaUi) -> Result<(), CounterpointError> {
    if let Some(csp) = &ui.csp {
        let lists = [
            &csp.connect_domains,
            &csp.resource_domains,
            &csp.frame_domains,
            &csp.base_uri_domains,
        ];
        if lists
            .iter()
            .any(|l| l.as_ref().is_some_and(|l| !l.is_empty()))
        {
            return Err(invalid("declares a csp domain"));
        }
    }
    if ui
        .permissions
        .as_ref()
        .is_some_and(|p| p.camera.0 || p.microphone.0 || p.geolocation.0 || p.clipboard_write.0)
    {
        return Err(invalid("declares a permission"));
    }
    if ui.domain.0 {
        return Err(invalid("declares a domain"));
    }
    Ok(())
}

// ------------------------------------------------------ the HTML rules

const CSP_TAG_START: &str = "<meta http-equiv=\"Content-Security-Policy\" content=\"";
const REQUIRED_DIRECTIVES: [&str; 4] = ["default-src", "connect-src", "base-uri", "form-action"];
const HASHED_DIRECTIVES: [&str; 2] = ["script-src", "style-src"];

/// The prologue, the policy, then the rules on the rest of the document.
fn check_html(html: &str) -> Result<(), CounterpointError> {
    let rest = prologue(html).ok_or(invalid("csp prologue"))?;
    let (policy, rest) = rest.split_once('"').ok_or(invalid("csp prologue"))?;
    let rest = rest.strip_prefix('>').ok_or(invalid("csp prologue"))?;
    check_policy(policy)?;
    let lower = rest.to_ascii_lowercase();
    if lower.contains("http-equiv") {
        return Err(invalid("a second http-equiv"));
    }
    if lower.contains("integrity") {
        return Err(invalid("integrity attribute"));
    }
    // `srcdoc`'s value is decoded once by the browser, so entity-encoded
    // markup there would slip past the text matches here.
    if lower.contains("srcdoc") {
        return Err(invalid("srcdoc attribute"));
    }
    if lower
        .match_indices("<script")
        .any(|(i, m)| lower.as_bytes().get(i + m.len()) != Some(&b'>'))
    {
        return Err(invalid("script attribute"));
    }
    Ok(())
}

/// Everything after `content="` of the CSP tag, if `html` starts with the
/// fixed prologue up to there.
fn prologue(html: &str) -> Option<&str> {
    let s = html.strip_prefix("<!doctype html>")?;
    let s = skip_space(s).strip_prefix("<html lang=\"")?;
    let (lang, s) = s.split_once('"')?;
    if !is_language_tag(lang) {
        return None;
    }
    let s = s.strip_prefix('>')?;
    let s = skip_space(s).strip_prefix("<head>")?;
    let s = skip_space(s).strip_prefix("<meta charset=\"utf-8\">")?;
    skip_space(s).strip_prefix(CSP_TAG_START)
}

/// `s` after any ASCII spaces, tabs and newlines.
fn skip_space(s: &str) -> &str {
    s.trim_start_matches([' ', '\t', '\n'])
}

/// A BCP 47-shaped tag: a 2 to 8 letter primary subtag, then `-` and 1 to 8
/// ASCII letters or digits, at most 35 bytes.
fn is_language_tag(lang: &str) -> bool {
    let mut parts = lang.split('-');
    let primary = parts.next().unwrap_or_default();
    lang.len() <= 35
        && (2..=8).contains(&primary.len())
        && primary.bytes().all(|b| b.is_ascii_alphabetic())
        && parts.all(|p| (1..=8).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphanumeric()))
}

fn check_policy(policy: &str) -> Result<(), CounterpointError> {
    if policy.contains(['&', '<']) {
        return Err(invalid("csp directive"));
    }
    let mut seen: BTreeSet<&str> = BTreeSet::new();
    for directive in policy.split("; ") {
        let mut words = directive.split(' ');
        let name = words.next().unwrap_or_default();
        let sources: Vec<&str> = words.collect();
        let ok = if REQUIRED_DIRECTIVES.contains(&name) {
            sources == ["'none'"]
        } else if HASHED_DIRECTIVES.contains(&name) {
            sources == ["'none'"]
                || (!sources.is_empty() && sources.iter().all(|s| is_hash_source(s)))
        } else {
            false
        };
        if !ok {
            return Err(invalid("csp directive"));
        }
        if !seen.insert(name) {
            return Err(invalid("csp repeated directive"));
        }
    }
    if REQUIRED_DIRECTIVES.iter().all(|d| seen.contains(d)) {
        Ok(())
    } else {
        Err(invalid("csp missing directive"))
    }
}

/// `'sha256-<44 base64 characters ending =>'`.
fn is_hash_source(s: &str) -> bool {
    let Some(b64) = s
        .strip_prefix("'sha256-")
        .and_then(|r| r.strip_suffix('\''))
    else {
        return false;
    };
    match b64.as_bytes().split_last() {
        Some((b'=', body)) => {
            body.len() == 43
                && body
                    .iter()
                    .all(|c| c.is_ascii_alphanumeric() || *c == b'+' || *c == b'/')
        }
        _ => false,
    }
}
