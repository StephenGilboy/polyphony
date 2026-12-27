//! Visible tools: the Tools a Scope set may see.

use crate::manifest::{ToolManifest, ToolSpec};
use crate::scope::ScopeSet;

/// The Tools whose required Scope `scopes` allows, from manifests whose
/// Contract version Cadence binds (the class, and the floor
/// [`crate::NAMED_CALL_SINCE`]), sorted by Tool name. Duplicate names
/// across manifests are not refused here; binding Motifs refuses them first
/// (`BoundMotifs::accept_manifest` holds one manifest per Motif id). A Tool
/// of a `Page` Scope is in no list, whatever `scopes` holds (D-463).
///
/// ```
/// use counterpoint::{ScopeSet, ToolManifest, visible_tools};
///
/// let manifest = ToolManifest::from_json(&format!(
///     r#"{{"motif":"tonic","contract":"{}","tools":[
///         {{"name":"tonic.ask","description":"Ask.","input_schema":{{"type":"object"}},"required_scope":"tonic:read"}},
///         {{"name":"tonic.edit","description":"Edit.","input_schema":{{"type":"object"}},"required_scope":"tonic:write"}}]}}"#,
///     counterpoint::CONTRACT_VERSION,
/// ))
/// .unwrap();
/// let scopes = ScopeSet::parse_oauth_string("tonic:read").unwrap();
/// let manifests = [manifest];
/// let names: Vec<&str> = visible_tools(&manifests, &scopes).iter().map(|t| t.name().as_str()).collect();
/// assert_eq!(names, ["tonic.ask"]);
/// ```
pub fn visible_tools<'a>(manifests: &'a [ToolManifest], scopes: &ScopeSet) -> Vec<&'a ToolSpec> {
    visible_in(manifests, scopes)
}

/// [`visible_tools`] over any manifests: the one filter both it and
/// `BoundMotifs::visible_tools` use.
pub(crate) fn visible_in<'a>(
    manifests: impl IntoIterator<Item = &'a ToolManifest>,
    scopes: &ScopeSet,
) -> Vec<&'a ToolSpec> {
    let mut tools: Vec<&ToolSpec> = manifests
        .into_iter()
        .filter(|m| m.contract().is_bindable())
        .flat_map(ToolManifest::tools)
        .filter(|t| scopes.allows(t.required_scope()) && !t.required_scope().is_page())
        .collect();
    tools.sort_by(|a, b| a.name().cmp(b.name()));
    tools
}
