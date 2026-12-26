//! What a Release asks a caller to hold: its Tool manifest, its Scopes with
//! their effects, and that the two agree.

use schemars::JsonSchema;
use serde::Serialize;
use serde_json::{Value, json};

use super::ReleaseRefusal;
use super::json::Json;
use super::reader::Spot;
use crate::calls::is_reserved;
use crate::error::CounterpointError;
use crate::ids::MotifId;
use crate::manifest::{ToolManifest, ToolSpec};
use crate::policy::{Effect, SCOPE_POLICY};
use crate::scope::Scope;
use crate::version::ContractVersion;
use crate::view::ToolAnnotations;

/// The most Scopes a Release may list.
pub const MAX_RELEASE_SCOPES: usize = 16;

/// The most characters in a Scope's title.
pub const MAX_SCOPE_TITLE_CHARS: usize = 60;

/// The most characters in the sentence that says what a Scope allows.
pub const MAX_SCOPE_SAYS_CHARS: usize = 200;

/// The names of Polyphony's own parts. An outside Motif called by one would
/// pass for it, though most are no Motif. CTR-0012 holds display names to
/// the same list.
pub(crate) const OWN_PARTS: &[&str] = &[
    "polyphony",
    "cadence",
    "counterpoint",
    "fermata",
    "overture",
    "segue",
];

// The manifest's field names, held to its exported schema by a test below. A
// `views` or `ui` field is known, to be refused for what it is.
const MANIFEST_FIELDS: &[&str] = &["motif", "contract", "tools"];
const TOOL_FIELDS: &[&str] = &["name", "description", "input_schema", "required_scope"];
const HINTS: &[&str] = &[
    "readOnlyHint",
    "destructiveHint",
    "idempotentHint",
    "openWorldHint",
];

/// What a Scope lets its holder do, in the word the file uses.
#[derive(Serialize, JsonSchema)]
#[serde(remote = "Effect", rename_all = "snake_case")]
enum ReleaseEffect {
    /// It only reads.
    Read,
    /// It may change something.
    Write,
}

/// One Scope a Release lists, in its author's words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ReleaseScope {
    /// The Scope.
    pub(crate) scope: Scope,
    /// Whether it lets its holder change something, as the author says.
    #[serde(with = "ReleaseEffect")]
    pub(crate) effect: Effect,
    /// Its short title: the author's text, on one line.
    pub(crate) title: String,
    /// What it allows: the author's text, on one line.
    pub(crate) says: String,
}

impl ReleaseScope {
    /// The Scope.
    pub fn scope(&self) -> &Scope {
        &self.scope
    }

    /// Whether it lets its holder change something, as the author says.
    pub fn effect(&self) -> Effect {
        self.effect
    }

    /// Its short title: the author's text, on one line.
    pub fn title(&self) -> &str {
        &self.title
    }

    /// What it allows: the author's text, on one line.
    pub fn says(&self) -> &str {
        &self.says
    }
}

/// The manifest, given its tree and `text`, its exact text in the file.
///
/// The field names come first, then the Motif id and the Contract version,
/// then each Tool alone, then the whole by [`ToolManifest::from_json`], the
/// judge Cadence uses. Only that last reading is kept. The ones before it
/// find the place, and they judge values: written back as text, a manifest
/// can grow past its limit or change a number.
pub(super) fn read_manifest(
    value: &Json,
    at: &Spot,
    text: &str,
) -> Result<ToolManifest, CounterpointError> {
    let manifest = at.object(value, MANIFEST_FIELDS, &["views"])?;
    if let Some((_, at)) = manifest.optional("views") {
        return Err(at.refuse(ReleaseRefusal::NoViews));
    }
    let (motif, at_motif) = manifest.required("motif")?;
    let motif = at_motif.text(motif)?;
    let (contract, at_contract) = manifest.required("contract")?;
    let contract = at_contract.text(contract)?;
    let (tools, at_tools) = manifest.required("tools")?;
    let tools = at_tools.list(tools)?;
    for (i, tool) in tools.iter().enumerate() {
        check_tool_fields(tool, &at_tools.item(i))?;
    }

    let id = MotifId::try_from(motif).map_err(|e| at_motif.refuse_manifest(&e))?;
    ContractVersion::try_from(contract).map_err(|e| at_contract.refuse_manifest(&e))?;
    if is_taken(&id) {
        return Err(at_motif.refuse(ReleaseRefusal::TakenMotif));
    }

    for (i, tool) in tools.iter().enumerate() {
        let at = at_tools.item(i);
        let alone = json!({"motif": motif, "contract": contract, "tools": [tool.to_value()]});
        let alone = judge_value(alone).map_err(|e| at.refuse_manifest(&e))?;
        if alone.tools().iter().any(|tool| read_only(tool).is_none()) {
            return Err(at_mark(&at).refuse(ReleaseRefusal::NoReadOnlyMark));
        }
    }

    ToolManifest::from_json(text).map_err(|e| match e {
        CounterpointError::DuplicateTool(_) => at_tools.refuse_manifest(&e),
        _ => at.refuse_manifest(&e),
    })
}

/// A manifest's rules over a value. Its shape is checked by then, so the
/// error is always one of our own, printed, and never serde's.
fn judge_value(manifest: Value) -> Result<ToolManifest, serde_json::Error> {
    serde_json::from_value(manifest)
}

/// A Tool's field names and the kind of each value, down to its hints. Its
/// input schema is open, so there only a repeated key is refused, and not
/// named: input schemas are never echoed.
fn check_tool_fields(tool: &Json, at: &Spot) -> Result<(), CounterpointError> {
    let tool = at.object(tool, TOOL_FIELDS, &["ui", "annotations"])?;
    if let Some((_, at)) = tool.optional("ui") {
        return Err(at.refuse(ReleaseRefusal::NoViews));
    }
    for name in ["name", "description", "required_scope"] {
        let (value, at) = tool.required(name)?;
        at.text(value)?;
    }
    let (schema, at_schema) = tool.required("input_schema")?;
    if schema.has_repeated_key() {
        return Err(at_schema.refuse(ReleaseRefusal::RepeatedSchemaKey));
    }
    // The manifest's judge reads null as absent, here and in a hint.
    let Some((annotations, at)) = tool
        .optional("annotations")
        .filter(|(value, _)| **value != Json::Null)
    else {
        return Ok(());
    };
    let annotations = at.object(annotations, &[], HINTS)?;
    for name in HINTS {
        if let Some((value, at)) = annotations.optional(name)
            && !matches!(value, Json::Bool(_) | Json::Null)
        {
            return Err(at.refuse(ReleaseRefusal::NotTrueOrFalse));
        }
    }
    Ok(())
}

/// Whether an outside Motif may not use this id: it is reserved, a built-in
/// Motif's (one the policy lists a Scope of), or one of [`OWN_PARTS`].
fn is_taken(motif: &MotifId) -> bool {
    let motif_of = |scope: &str| scope.split(':').next() == Some(motif.as_str());
    is_reserved(motif)
        || SCOPE_POLICY.iter().any(|(scope, _, _)| motif_of(scope))
        || OWN_PARTS.contains(&motif.as_str())
}

fn read_only(tool: &ToolSpec) -> Option<bool> {
    tool.annotations().and_then(ToolAnnotations::read_only_hint)
}

/// Where the Tool at `tool` says whether it only reads.
fn at_mark(tool: &Spot) -> Spot {
    tool.field("annotations").field("readOnlyHint")
}

/// The list of Scopes, each alone.
pub(super) fn read_scopes(value: &Json, at: &Spot) -> Result<Vec<ReleaseScope>, CounterpointError> {
    at.ascending(value, MAX_RELEASE_SCOPES, read_scope, |listed| {
        listed.scope.clone()
    })
}

fn read_scope(value: &Json, at: &Spot) -> Result<ReleaseScope, CounterpointError> {
    let item = at.object(value, &["scope", "effect", "title", "says"], &[])?;
    let (scope, at) = item.required("scope")?;
    let scope =
        Scope::try_from(at.text(scope)?).map_err(|_| at.refuse(ReleaseRefusal::NotAScope))?;
    let (effect, at) = item.required("effect")?;
    let effect = match effect {
        Json::Text(effect) if effect == "read" => Effect::Read,
        Json::Text(effect) if effect == "write" => Effect::Write,
        _ => return Err(at.refuse(ReleaseRefusal::NotAnEffect)),
    };
    let (title, at) = item.required("title")?;
    let title = at.line(title, MAX_SCOPE_TITLE_CHARS)?.to_owned();
    let (says, at) = item.required("says")?;
    let says = at.line(says, MAX_SCOPE_SAYS_CHARS)?.to_owned();
    Ok(ReleaseScope {
        scope,
        effect,
        title,
        says,
    })
}

/// The Scopes against the manifest: all are the Motif's own, every Tool's is
/// listed, none is listed for nothing, and a Tool only reads exactly when its
/// Scope's effect is read. The effect stays the author's word (D-406): this
/// checks that the file agrees with itself.
pub(super) fn check_scopes(
    manifest: &ToolManifest,
    at_manifest: &Spot,
    scopes: &[ReleaseScope],
    at_scopes: &Spot,
) -> Result<(), CounterpointError> {
    for (i, listed) in scopes.iter().enumerate() {
        if listed.scope.motif() != manifest.motif() {
            let at = at_scopes.item(i).field("scope");
            return Err(at.refuse(ReleaseRefusal::ScopeOfAnotherMotif));
        }
    }
    let at_tool = |i| at_manifest.field("tools").item(i);
    let mut effects = Vec::new();
    for (i, tool) in manifest.tools().iter().enumerate() {
        let listed = scopes.iter().find(|s| &s.scope == tool.required_scope());
        let Some(listed) = listed else {
            let at = at_tool(i).field("required_scope");
            return Err(at.refuse(ReleaseRefusal::ScopeNotListed));
        };
        effects.push(listed.effect);
    }
    for (i, listed) in scopes.iter().enumerate() {
        let needed = |tool: &ToolSpec| tool.required_scope() == &listed.scope;
        if !manifest.tools().iter().any(needed) {
            return Err(at_scopes.item(i).refuse(ReleaseRefusal::ScopeUnused));
        }
    }
    for (i, (tool, effect)) in manifest.tools().iter().zip(effects).enumerate() {
        let why = match (read_only(tool), effect) {
            (Some(true), Effect::Read) | (Some(false), Effect::Write) => continue,
            (Some(true), Effect::Write) => ReleaseRefusal::ReadsUnderAWriteScope,
            (Some(false), Effect::Read) => ReleaseRefusal::WritesUnderAReadScope,
            (None, _) => ReleaseRefusal::NoReadOnlyMark,
        };
        return Err(at_mark(&at_tool(i)).refuse(why));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use serde_json::Value;

    use super::{HINTS, MANIFEST_FIELDS, TOOL_FIELDS};
    use crate::manifest::ToolManifest;

    /// A field added to the manifest must be placed here too, or a Release
    /// that uses it is refused as holding an unknown one.
    #[test]
    fn the_reader_knows_exactly_the_manifest_schemas_fields() {
        let schema = serde_json::to_value(schemars::schema_for!(ToolManifest)).unwrap();
        let known = |lists: &[&[&'static str]]| -> BTreeSet<String> {
            lists.concat().into_iter().map(str::to_owned).collect()
        };
        let names = |object: &Value| -> BTreeSet<String> {
            let properties = object["properties"].as_object().unwrap();
            properties.keys().cloned().collect()
        };
        let required = |object: &Value| -> BTreeSet<String> {
            let required = object["required"].as_array().unwrap().iter();
            required.map(|v| v.as_str().unwrap().to_owned()).collect()
        };
        let tool = &schema["$defs"]["ToolSpec"];
        assert_eq!(names(&schema), known(&[MANIFEST_FIELDS, &["views"]]));
        assert_eq!(required(&schema), known(&[MANIFEST_FIELDS]));
        assert_eq!(names(tool), known(&[TOOL_FIELDS, &["ui", "annotations"]]));
        assert_eq!(required(tool), known(&[TOOL_FIELDS]));
        assert_eq!(names(&schema["$defs"]["ToolAnnotations"]), known(&[HINTS]));
    }
}
