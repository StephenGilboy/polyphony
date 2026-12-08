//! Tool manifests: parsed only by `ToolManifest::from_json`, which applies
//! the size and depth limits (FU-020), and the Tools a token sees.

use counterpoint::{CounterpointError, ScopeSet, ToolManifest, ToolSpec};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::answer;

/// A parsed Tool manifest, kept in WASM for the isolate's life (a Motif's
/// own manifest, for `authorize`). A refused manifest keeps its refusal.
#[wasm_bindgen]
pub struct Manifest(Result<ToolManifest, CounterpointError>);

#[wasm_bindgen]
impl Manifest {
    /// Parses `json` with `ToolManifest::from_json`.
    #[wasm_bindgen(constructor)]
    pub fn new(json: &str) -> Manifest {
        Manifest(ToolManifest::from_json(json))
    }

    /// The manifest as Counterpoint holds it, or why it was refused.
    pub fn status(&self) -> String {
        answer(self.0.as_ref().map_err(Clone::clone))
    }
}

impl Manifest {
    pub(crate) fn get(&self) -> Result<&ToolManifest, CounterpointError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

/// The Tools of `manifests` (each JSON text) whose required Scope the OAuth
/// scope string `scopes` allows, in Counterpoint's order.
#[wasm_bindgen]
pub fn visible_tools(manifests: Vec<String>, scopes: &str) -> String {
    answer(visible(&manifests, scopes))
}

fn visible(manifests: &[String], scopes: &str) -> Result<Vec<ToolSpec>, CounterpointError> {
    let scopes = ScopeSet::parse_oauth_string(scopes)?;
    let parsed = manifests
        .iter()
        .map(|m| ToolManifest::from_json(m))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(counterpoint::visible_tools(&parsed, &scopes)
        .into_iter()
        .cloned()
        .collect())
}
