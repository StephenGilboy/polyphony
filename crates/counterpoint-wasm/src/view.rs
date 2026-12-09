//! Motif views (CTR-0008): the UI resource check, resolving a view for a
//! Scope set, and the View digest. Manifests travel as JSON text and are
//! parsed by `ToolManifest::from_json`; TypeScript decides nothing.

use counterpoint::{CounterpointError, ScopeSet, ToolManifest, UiResource, ViewSpec, ViewUri};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::answer;

/// Checks the UI resource `resource_json` a Motif returned for a read of
/// the View URI `requested`, against that Motif's Tool manifest
/// `manifest_json`: the manifest first, then the View URI, then
/// `check_ui_resource`.
#[wasm_bindgen]
pub fn check_ui_resource(resource_json: &str, manifest_json: &str, requested: &str) -> String {
    answer((|| -> Result<UiResource, CounterpointError> {
        let manifest = ToolManifest::from_json(manifest_json)?;
        let requested = ViewUri::try_from(requested)?;
        counterpoint::check_ui_resource(resource_json, &manifest, &requested)
    })())
}

/// The view `uri` names, if the OAuth scope string `scopes` may read it,
/// from `manifests` (each JSON text); `UnknownView` for every miss.
#[wasm_bindgen]
pub fn resolve_view(manifests: Vec<String>, scopes: &str, uri: &str) -> String {
    answer((|| -> Result<ViewSpec, CounterpointError> {
        let scopes = ScopeSet::parse_oauth_string(scopes)?;
        let parsed = manifests
            .iter()
            .map(|m| ToolManifest::from_json(m))
            .collect::<Result<Vec<_>, _>>()?;
        counterpoint::resolve_view(&parsed, &scopes, uri).cloned()
    })())
}

/// The View digest of `html`: the SHA-256 a manifest pins.
#[wasm_bindgen]
pub fn view_digest(html: &str) -> String {
    answer(Ok::<_, CounterpointError>(counterpoint::view_digest(html)))
}
