//! Tool specs and Tool manifests.
//!
//! The wire form goes through private raw structs that hold plain values;
//! every rule lives in the conversion from them, so plain serde and
//! [`ToolManifest::from_json`] refuse the same manifests with the same error
//! variant, and `MalformedManifest` means only JSON syntax or shape.

use std::borrow::Cow;
use std::collections::BTreeSet;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::de::{self, Deserializer, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::CounterpointError;
use crate::ids::{MotifId, ToolName};
use crate::policy::{Effect, scope_policy};
use crate::refused::is_refused;
use crate::scope::Scope;
use crate::version::ContractVersion;
use crate::view::{RawToolAnnotations, RawToolUi, RawViewSpec, ToolAnnotations, ToolUi, ViewSpec};

/// The longest Tool manifest [`ToolManifest::from_json`] reads, in bytes (64 KiB).
pub const MAX_MANIFEST_BYTES: usize = 64 * 1024;

/// The deepest an input schema may nest: every object and every array counts
/// one level, and the root object is level 1.
pub const MAX_SCHEMA_DEPTH: usize = 32;

/// The longest Tool description, in characters.
pub const MAX_DESCRIPTION_CHARS: usize = 1024;

/// The one `$schema` an input schema may declare: JSON Schema 2020-12, MCP's
/// default dialect.
const SCHEMA_DIALECT: &str = "https://json-schema.org/draft/2020-12/schema";

/// Brackets above a schema's root in a manifest: the manifest object, the
/// `tools` array and the Tool object.
const LEVELS_ABOVE_SCHEMA: usize = 3;

/// One Tool in a Tool manifest: its name, description, input JSON Schema and
/// the Scope a caller needs to see and call it, and optionally the view it
/// opens ([`ToolUi`]) and MCP's annotations ([`ToolAnnotations`]).
///
/// Built only through [`ToolSpec::new`] (then [`ToolSpec::with_ui`] and
/// [`ToolSpec::with_annotations`]) or deserialisation, which run the same
/// checks. A Tool without `ui` or annotations serialises exactly as before
/// they existed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawToolSpec")]
pub struct ToolSpec {
    name: ToolName,
    description: String,
    input_schema: Value,
    required_scope: Scope,
    #[serde(skip_serializing_if = "Option::is_none")]
    ui: Option<ToolUi>,
    #[serde(skip_serializing_if = "Option::is_none")]
    annotations: Option<ToolAnnotations>,
}

impl ToolSpec {
    /// A Tool spec, checked in this order:
    ///
    /// - `description`: 1 to [`MAX_DESCRIPTION_CHARS`] characters, with no
    ///   refused character ([`crate::refused`]) other than tab and newline;
    /// - `input_schema`: a JSON object with `"type": "object"`, nested at most
    ///   [`MAX_SCHEMA_DEPTH`] deep (`NestingTooDeep`). In every object at any
    ///   depth (including inside `properties`, `const`, `default`, `enum` and
    ///   `examples`): no key with a refused character; `$ref`, `$dynamicRef`
    ///   and `$recursiveRef` must be strings starting with `#` (no network
    ///   references); `$id` is refused (a `#` reference resolves against the
    ///   nearest `$id`); `$schema` must be the JSON Schema 2020-12 dialect;
    ///   `x-mcp-header` is refused (MCP would mirror the marked arguments into
    ///   HTTP headers that intermediaries see). Keys are matched wherever they
    ///   are, so a property literally named `$ref`, `$id` or `x-mcp-header` is
    ///   refused too: that fails closed. No string value anywhere may hold a
    ///   refused character other than tab and newline;
    /// - `required_scope` must belong to the Tool's Motif (`ScopeOutsideMotif`).
    ///
    /// The schema is walked with an explicit stack, so for a caller-built
    /// `Value` of any depth the check itself does not recurse.
    pub fn new(
        name: ToolName,
        description: String,
        input_schema: Value,
        required_scope: Scope,
    ) -> Result<Self, CounterpointError> {
        check_description(&description)?;
        check_input_schema(&input_schema)?;
        if required_scope.motif() != name.motif() {
            return Err(CounterpointError::ScopeOutsideMotif {
                tool: name,
                scope: required_scope,
            });
        }
        Ok(Self {
            name,
            description,
            input_schema,
            required_scope,
            ui: None,
            annotations: None,
        })
    }

    /// This Tool spec with the `ui` reference `ui`. Whether its view is
    /// listed, and under this Tool's Motif, is [`ToolManifest::with_views`]'
    /// rule.
    #[must_use]
    pub fn with_ui(mut self, ui: ToolUi) -> Self {
        self.ui = Some(ui);
        self
    }

    /// This Tool spec with MCP's annotations `annotations`.
    #[must_use]
    pub fn with_annotations(mut self, annotations: ToolAnnotations) -> Self {
        self.annotations = Some(annotations);
        self
    }

    /// The Tool's name.
    pub fn name(&self) -> &ToolName {
        &self.name
    }

    /// What the Tool does, for a model to read.
    pub fn description(&self) -> &str {
        &self.description
    }

    /// The JSON Schema of the Tool's arguments.
    pub fn input_schema(&self) -> &Value {
        &self.input_schema
    }

    /// The Scope a caller needs to see and call the Tool.
    pub fn required_scope(&self) -> &Scope {
        &self.required_scope
    }

    /// The view the Tool opens, and who it is for, if it has one.
    pub fn ui(&self) -> Option<&ToolUi> {
        self.ui.as_ref()
    }

    /// MCP's annotations for the Tool, if it has any. Hints only: no
    /// access rule reads them.
    pub fn annotations(&self) -> Option<&ToolAnnotations> {
        self.annotations.as_ref()
    }

    /// Whether calling the Tool may change something (D-404), so a call cut
    /// off or unanswered may have left a change behind. Its hints decide
    /// first, then its required Scope:
    ///
    /// 1. `readOnlyHint: true` is no;
    /// 2. `readOnlyHint: false` or `destructiveHint: true` is yes;
    /// 3. otherwise the required Scope's [`Effect`] in the policy, a Scope
    ///    the policy doesn't list counting as a write.
    ///
    /// Never an access rule: a wrong hint changes how a slow call is
    /// handled, not who may make it.
    pub fn may_write(&self) -> bool {
        let hints = self.annotations.as_ref();
        if let Some(read_only) = hints.and_then(ToolAnnotations::read_only_hint) {
            return !read_only;
        }
        if hints.and_then(ToolAnnotations::destructive_hint) == Some(true) {
            return true;
        }
        !matches!(scope_policy(&self.required_scope), Some((_, Effect::Read)))
    }
}

fn check_description(description: &str) -> Result<(), CounterpointError> {
    let chars = description.chars().count();
    if chars == 0 {
        return Err(CounterpointError::InvalidDescription("it is empty"));
    }
    if chars > MAX_DESCRIPTION_CHARS {
        return Err(CounterpointError::InvalidDescription("it is too long"));
    }
    if !is_clean_text(description) {
        return Err(CounterpointError::InvalidDescription(
            "it holds a refused character",
        ));
    }
    Ok(())
}

/// No refused character other than tab and newline.
pub(crate) fn is_clean_text(s: &str) -> bool {
    !s.chars().any(|c| c != '\t' && c != '\n' && is_refused(c))
}

fn check_input_schema(schema: &Value) -> Result<(), CounterpointError> {
    let Value::Object(root) = schema else {
        return Err(CounterpointError::InvalidInputSchema("it is not an object"));
    };
    if root.get("type").and_then(Value::as_str) != Some("object") {
        return Err(CounterpointError::InvalidInputSchema(
            "its type is not \"object\"",
        ));
    }
    let mut stack: Vec<(&Value, usize)> = vec![(schema, 1)];
    while let Some((value, depth)) = stack.pop() {
        match value {
            Value::Object(map) => {
                for (key, child) in map {
                    check_key(key, child)?;
                    push_child(&mut stack, child, depth)?;
                }
            }
            Value::Array(items) => {
                for child in items {
                    push_child(&mut stack, child, depth)?;
                }
            }
            Value::String(s) => {
                if !is_clean_text(s) {
                    return Err(CounterpointError::InvalidInputSchema(
                        "a string holds a refused character",
                    ));
                }
            }
            Value::Null | Value::Bool(_) | Value::Number(_) => {}
        }
    }
    Ok(())
}

fn push_child<'a>(
    stack: &mut Vec<(&'a Value, usize)>,
    child: &'a Value,
    depth: usize,
) -> Result<(), CounterpointError> {
    match child {
        Value::Object(_) | Value::Array(_) => {
            let child_depth = depth + 1;
            if child_depth > MAX_SCHEMA_DEPTH {
                return Err(CounterpointError::NestingTooDeep);
            }
            stack.push((child, child_depth));
        }
        Value::String(_) => stack.push((child, depth)),
        Value::Null | Value::Bool(_) | Value::Number(_) => {}
    }
    Ok(())
}

fn check_key(key: &str, value: &Value) -> Result<(), CounterpointError> {
    if key.chars().any(is_refused) {
        return Err(CounterpointError::InvalidInputSchema(
            "a key holds a refused character",
        ));
    }
    match key {
        "$ref" | "$dynamicRef" | "$recursiveRef" => {
            if !value.as_str().is_some_and(|r| r.starts_with('#')) {
                return Err(CounterpointError::InvalidInputSchema(
                    "a reference is not local (it must start with #)",
                ));
            }
        }
        "$id" => return Err(CounterpointError::InvalidInputSchema("$id is not allowed")),
        "$schema" => {
            if value.as_str() != Some(SCHEMA_DIALECT) {
                return Err(CounterpointError::InvalidInputSchema(
                    "$schema is not the 2020-12 dialect",
                ));
            }
        }
        "x-mcp-header" => {
            return Err(CounterpointError::InvalidInputSchema(
                "x-mcp-header is not allowed",
            ));
        }
        _ => {}
    }
    Ok(())
}

/// A Motif's list of Tools, plus the Contract version it was built against,
/// and the views its Tools open, each pinned by its View digest.
///
/// Every Tool is named under the manifest's Motif, and no Tool appears twice.
/// An empty Tool list is allowed. A manifest with no views serialises
/// exactly as before views existed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "RawToolManifest")]
pub struct ToolManifest {
    motif: MotifId,
    contract: ContractVersion,
    tools: Vec<ToolSpec>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    views: Vec<ViewSpec>,
}

impl ToolManifest {
    /// A Tool manifest with no views: [`ToolManifest::with_views`] with
    /// none, so a Tool with a `ui` reference is refused
    /// (`UnknownViewReference`).
    pub fn new(
        motif: MotifId,
        contract: ContractVersion,
        tools: Vec<ToolSpec>,
    ) -> Result<Self, CounterpointError> {
        Self::with_views(motif, contract, tools, Vec::new())
    }

    /// A Tool manifest with views. Each Tool in turn must be named under
    /// `motif` (`ToolOutsideMotif`) and not repeat an earlier Tool's name
    /// (`DuplicateTool`). Then, rule by rule (CTR-0008):
    ///
    /// 1. every view's URI is under `motif` (`ViewOutsideMotif`);
    /// 2. no view is listed twice (`DuplicateView`);
    /// 3. each Tool's `ui` reference, in turn, names a View URI under
    ///    `motif` (`ViewOutsideMotif`) that is listed
    ///    (`UnknownViewReference`);
    /// 4. every listed view is named by a Tool (`UnreferencedView`): a view
    ///    no Tool names could never be read.
    ///
    /// The [`MAX_MANIFEST_BYTES`] limit is [`ToolManifest::from_json`]'s: a
    /// manifest built in code is not size-checked here.
    pub fn with_views(
        motif: MotifId,
        contract: ContractVersion,
        tools: Vec<ToolSpec>,
        views: Vec<ViewSpec>,
    ) -> Result<Self, CounterpointError> {
        let mut seen = BTreeSet::new();
        for tool in &tools {
            if tool.name().motif() != &motif {
                return Err(CounterpointError::ToolOutsideMotif {
                    tool: tool.name().clone(),
                    motif,
                });
            }
            if !seen.insert(tool.name()) {
                return Err(CounterpointError::DuplicateTool(tool.name().clone()));
            }
        }
        check_views(&motif, &tools, &views)?;
        Ok(Self {
            motif,
            contract,
            tools,
            views,
        })
    }

    /// Reads a Tool manifest from JSON. Use this for untrusted input.
    ///
    /// Two checks run first, before any parsing: input longer than
    /// [`MAX_MANIFEST_BYTES`] is refused (`ManifestTooLarge`), then a byte scan
    /// refuses brackets nested deeper than an input schema may go
    /// (`NestingTooDeep`). So a manifest that breaks several rules can give
    /// one of these here and a different first failure through plain serde.
    /// Then the JSON is parsed for shape only (`MalformedManifest`: syntax,
    /// or a missing, unknown, repeated or wrongly typed field), and every
    /// other rule runs in order: the Motif id, the Contract version, then
    /// each Tool's name, required Scope, duplicate schema keys
    /// (`DuplicateSchemaKey`), and the checks of [`ToolSpec::new`], then those
    /// of [`ToolManifest::new`]. The first failure is returned as its own
    /// variant.
    ///
    /// `serde_json::from_str::<ToolManifest>` runs the same rules (its error
    /// message starts with the same variant's text) but has no size limit
    /// and no pre-parse scan, only serde_json's own recursion limit.
    /// `serde_json::from_value::<ToolManifest>` on a caller-built `Value` has
    /// no depth bound at all (the `Value` already exists, however deep), so
    /// untrusted bytes must come through here, never through a `Value`.
    pub fn from_json(json: &str) -> Result<Self, CounterpointError> {
        if json.len() > MAX_MANIFEST_BYTES {
            return Err(CounterpointError::ManifestTooLarge { len: json.len() });
        }
        if scan_nesting(json.as_bytes(), MAX_SCHEMA_DEPTH + LEVELS_ABOVE_SCHEMA).is_none() {
            return Err(CounterpointError::NestingTooDeep);
        }
        let raw: RawToolManifest =
            serde_json::from_str(json).map_err(|e| CounterpointError::malformed(&e))?;
        Self::try_from(raw)
    }

    /// The Motif these Tools belong to.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// The Contract version the Motif was built against.
    pub fn contract(&self) -> &ContractVersion {
        &self.contract
    }

    /// The Tools, in the order the Motif listed them.
    pub fn tools(&self) -> &[ToolSpec] {
        &self.tools
    }

    /// The views, in the order the Motif listed them.
    pub fn views(&self) -> &[ViewSpec] {
        &self.views
    }
}

/// [`ToolManifest::with_views`]' view rules, in their order.
fn check_views(
    motif: &MotifId,
    tools: &[ToolSpec],
    views: &[ViewSpec],
) -> Result<(), CounterpointError> {
    for view in views {
        if view.uri().motif() != motif {
            return Err(CounterpointError::ViewOutsideMotif {
                view: view.uri().clone(),
                motif: motif.clone(),
            });
        }
    }
    let mut listed = BTreeSet::new();
    for view in views {
        if !listed.insert(view.uri()) {
            return Err(CounterpointError::DuplicateView(view.uri().clone()));
        }
    }
    for tool in tools {
        let Some(ui) = tool.ui() else { continue };
        if ui.view().motif() != motif {
            return Err(CounterpointError::ViewOutsideMotif {
                view: ui.view().clone(),
                motif: motif.clone(),
            });
        }
        if !listed.contains(ui.view()) {
            return Err(CounterpointError::UnknownViewReference {
                tool: tool.name().clone(),
                view: ui.view().clone(),
            });
        }
    }
    for view in views {
        if !tools
            .iter()
            .any(|t| t.ui().is_some_and(|u| u.view() == view.uri()))
        {
            return Err(CounterpointError::UnreferencedView(view.uri().clone()));
        }
    }
    Ok(())
}

/// The deepest bracket nesting in `bytes`, or `None` as soon as it passes
/// `limit`. Brackets inside JSON strings don't count; a backslash inside a
/// string skips the next byte; a closer at depth 0 stays at 0. Malformed
/// input (an unterminated string, unbalanced closers) is left for the JSON
/// parser to report. UTF-8 continuation bytes are all >= 0x80, so they never
/// look like `"`, `\`, a bracket or a brace.
pub(crate) fn scan_nesting(bytes: &[u8], limit: usize) -> Option<usize> {
    let mut in_string = false;
    let mut escaped = false;
    let mut depth: usize = 0;
    let mut deepest: usize = 0;
    for &b in bytes {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
        } else {
            match b {
                b'"' => in_string = true,
                b'[' | b'{' => {
                    depth += 1;
                    if depth > limit {
                        return None;
                    }
                    deepest = deepest.max(depth);
                }
                b']' | b'}' => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
    }
    Some(deepest)
}

// A Tool manifest as it arrives: shape only. Every rule runs in
// `ToolManifest::try_from`. The doc comment is the exported schema's text.
/// A Motif's list of Tools, plus the Contract version it was built against,
/// and the views its Tools open. Every Tool is named under the manifest's
/// Motif, and no Tool appears twice. Every view is under the manifest's
/// Motif, listed once, and named by a Tool.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ToolManifest")]
struct RawToolManifest {
    /// The Motif these Tools belong to.
    #[schemars(with = "MotifId")]
    motif: String,
    /// The Contract version the Motif was built against.
    #[schemars(with = "ContractVersion")]
    contract: String,
    /// The Tools.
    tools: Vec<RawToolSpec>,
    /// The views the Tools open, each with the SHA-256 of its HTML. Absent
    /// means none.
    #[serde(default)]
    views: Vec<RawViewSpec>,
}

// One Tool as it arrives: shape only. Every rule runs in
// `ToolSpec::try_from`. The doc comment is the exported schema's text.
/// One Tool: its name, description, input JSON Schema and the Scope a caller
/// needs to see and call it.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "ToolSpec")]
struct RawToolSpec {
    /// The Tool's name, under the manifest's Motif.
    #[schemars(with = "ToolName")]
    name: String,
    /// What the Tool does. No invisible, bidi, variation-selector, tag or
    /// control characters other than tab and newline.
    #[schemars(length(min = 1, max = 1024))]
    description: String,
    /// The JSON Schema of the Tool's arguments: an object with "type":
    /// "object", nested at most 32 deep, only local references, no $id, no
    /// x-mcp-header, no duplicate keys.
    #[schemars(with = "Map<String, Value>")]
    input_schema: StrictValue,
    /// The Scope a caller needs, belonging to the Tool's Motif.
    #[schemars(with = "Scope")]
    required_scope: String,
    /// The view the Tool opens, one its manifest lists, and who the Tool is
    /// for. Never changes who may see or call the Tool.
    #[serde(default)]
    ui: Option<RawToolUi>,
    /// MCP's Tool annotations: hints, never enforcement.
    #[serde(default)]
    annotations: Option<RawToolAnnotations>,
}

impl TryFrom<RawToolSpec> for ToolSpec {
    type Error = CounterpointError;
    fn try_from(raw: RawToolSpec) -> Result<Self, Self::Error> {
        let name = ToolName::try_from(raw.name)?;
        let required_scope = Scope::try_from(raw.required_scope)?;
        if raw.input_schema.duplicate_key {
            return Err(CounterpointError::DuplicateSchemaKey);
        }
        let mut spec = Self::new(
            name,
            raw.description,
            raw.input_schema.value,
            required_scope,
        )?;
        if let Some(ui) = raw.ui {
            spec = spec.with_ui(ToolUi::try_from(ui)?);
        }
        if let Some(annotations) = raw.annotations {
            spec = spec.with_annotations(ToolAnnotations::try_from(annotations)?);
        }
        Ok(spec)
    }
}

impl TryFrom<RawToolManifest> for ToolManifest {
    type Error = CounterpointError;
    fn try_from(raw: RawToolManifest) -> Result<Self, Self::Error> {
        let motif = MotifId::try_from(raw.motif)?;
        let contract = ContractVersion::try_from(raw.contract)?;
        let tools = raw
            .tools
            .into_iter()
            .map(ToolSpec::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        let views = raw
            .views
            .into_iter()
            .map(ViewSpec::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        Self::with_views(motif, contract, tools, views)
    }
}

impl JsonSchema for ToolSpec {
    fn schema_name() -> Cow<'static, str> {
        RawToolSpec::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        RawToolSpec::schema_id()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawToolSpec::json_schema(generator)
    }
}

impl JsonSchema for ToolManifest {
    fn schema_name() -> Cow<'static, str> {
        RawToolManifest::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        RawToolManifest::schema_id()
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        RawToolManifest::json_schema(generator)
    }
}

/// A JSON value that remembers whether any object in it had the same key
/// twice. serde_json's `Value` keeps the last of two equal keys, which would
/// hide the first from anyone reading the schema.
struct StrictValue {
    value: Value,
    duplicate_key: bool,
}

impl StrictValue {
    fn plain(value: Value) -> Self {
        Self {
            value,
            duplicate_key: false,
        }
    }
}

impl<'de> Deserialize<'de> for StrictValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        // deserialize_any keeps serde_json's own recursion limit in force.
        deserializer.deserialize_any(StrictVisitor)
    }
}

struct StrictVisitor;

impl<'de> Visitor<'de> for StrictVisitor {
    type Value = StrictValue;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("any JSON value")
    }

    fn visit_bool<E: de::Error>(self, v: bool) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::Bool(v)))
    }

    fn visit_i64<E: de::Error>(self, v: i64) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::from(v)))
    }

    fn visit_u64<E: de::Error>(self, v: u64) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::from(v)))
    }

    fn visit_f64<E: de::Error>(self, v: f64) -> Result<StrictValue, E> {
        // serde_json's text parser refuses numbers out of f64's range itself,
        // so this refusal is for any other deserializer: a non-finite number
        // has no JSON form and is never quietly turned into null.
        serde_json::Number::from_f64(v)
            .map(|n| StrictValue::plain(Value::Number(n)))
            .ok_or_else(|| E::custom("non-finite number"))
    }

    fn visit_str<E: de::Error>(self, v: &str) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::String(v.to_owned())))
    }

    fn visit_string<E: de::Error>(self, v: String) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::String(v)))
    }

    fn visit_unit<E: de::Error>(self) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::Null))
    }

    fn visit_none<E: de::Error>(self) -> Result<StrictValue, E> {
        Ok(StrictValue::plain(Value::Null))
    }

    fn visit_some<D: Deserializer<'de>>(self, deserializer: D) -> Result<StrictValue, D::Error> {
        StrictValue::deserialize(deserializer)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<StrictValue, A::Error> {
        let mut items = Vec::new();
        let mut duplicate_key = false;
        while let Some(item) = seq.next_element::<StrictValue>()? {
            duplicate_key |= item.duplicate_key;
            items.push(item.value);
        }
        Ok(StrictValue {
            value: Value::Array(items),
            duplicate_key,
        })
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<StrictValue, A::Error> {
        let mut object = Map::new();
        let mut duplicate_key = false;
        while let Some(key) = map.next_key::<String>()? {
            let item = map.next_value::<StrictValue>()?;
            duplicate_key |= item.duplicate_key;
            if object.insert(key, item.value).is_some() {
                duplicate_key = true;
            }
        }
        Ok(StrictValue {
            value: Value::Object(object),
            duplicate_key,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{LEVELS_ABOVE_SCHEMA, MAX_SCHEMA_DEPTH, StrictVisitor, scan_nesting};
    use proptest::prelude::*;
    use serde::de::Visitor;
    use serde_json::Value;

    const LIMIT: usize = MAX_SCHEMA_DEPTH + LEVELS_ABOVE_SCHEMA;

    fn deep(n: usize) -> String {
        "[".repeat(n)
    }

    #[test]
    fn a_non_finite_number_is_refused_not_turned_into_null() {
        for v in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
            assert!(
                StrictVisitor.visit_f64::<serde_json::Error>(v).is_err(),
                "{v}"
            );
        }
        let finite = StrictVisitor.visit_f64::<serde_json::Error>(1.5).unwrap();
        assert_eq!(finite.value, serde_json::json!(1.5));
    }

    #[test]
    fn a_number_out_of_range_in_manifest_text_is_malformed() {
        let json = format!(
            r#"{{"motif":"echo","contract":"{}","tools":[{{"name":"echo.say","description":"Say.","input_schema":{{"type":"object","default":1e400}},"required_scope":"echo:read"}}]}}"#,
            crate::CONTRACT_VERSION
        );
        assert!(matches!(
            crate::ToolManifest::from_json(&json),
            Err(crate::CounterpointError::MalformedManifest { .. })
        ));
    }

    #[test]
    fn brackets_inside_strings_and_keys_do_not_count() {
        let json = format!(r#"{{"{}": "{}"}}"#, deep(40), "{".repeat(40));
        assert_eq!(scan_nesting(json.as_bytes(), LIMIT), Some(1));
    }

    #[test]
    fn an_escaped_quote_does_not_end_a_string() {
        let json = format!(r#"["\"{}"]"#, deep(40));
        assert_eq!(scan_nesting(json.as_bytes(), LIMIT), Some(1));
    }

    #[test]
    fn an_escaped_backslash_before_a_quote_ends_the_string() {
        let json = format!(r#"["a\\", {}"#, deep(40));
        assert_eq!(scan_nesting(json.as_bytes(), LIMIT), None);
    }

    #[test]
    fn an_escaped_backslash_then_an_escaped_quote_stays_in_the_string() {
        let json = format!(r#"["\\\"{}", 1]"#, deep(40));
        assert_eq!(scan_nesting(json.as_bytes(), LIMIT), Some(1));
    }

    #[test]
    fn a_unicode_escaped_bracket_does_not_count() {
        assert_eq!(scan_nesting(br#"["["]"#, LIMIT), Some(1));
    }

    #[test]
    fn leading_closers_saturate_at_zero_and_do_not_hide_depth() {
        let json = format!("]]]{}", deep(40));
        assert_eq!(scan_nesting(json.as_bytes(), LIMIT), None);
    }

    #[test]
    fn an_unterminated_string_is_left_to_the_parser() {
        let json = format!(r#"["abc{}"#, deep(40));
        assert_eq!(scan_nesting(json.as_bytes(), LIMIT), Some(1));
    }

    #[test]
    fn nesting_at_the_limit_passes_and_one_more_is_refused() {
        assert_eq!(scan_nesting(deep(LIMIT).as_bytes(), LIMIT), Some(LIMIT));
        assert_eq!(scan_nesting(deep(LIMIT + 1).as_bytes(), LIMIT), None);
    }

    fn value_depth(value: &Value) -> usize {
        match value {
            Value::Array(items) => 1 + items.iter().map(value_depth).max().unwrap_or(0),
            Value::Object(map) => 1 + map.values().map(value_depth).max().unwrap_or(0),
            _ => 0,
        }
    }

    fn tricky_string() -> impl Strategy<Value = String> {
        proptest::collection::vec(
            prop_oneof![
                Just('"'),
                Just('\\'),
                Just('['),
                Just('{'),
                Just(']'),
                Just('}'),
                Just('é'),
                Just('\u{202E}'),
                Just('😀'),
                proptest::char::range('a', 'z'),
            ],
            0..8,
        )
        .prop_map(|chars| chars.into_iter().collect())
    }

    fn json_value() -> impl Strategy<Value = Value> {
        let leaf = prop_oneof![
            Just(Value::Null),
            any::<bool>().prop_map(Value::Bool),
            any::<i64>().prop_map(Value::from),
            tricky_string().prop_map(Value::String),
        ];
        leaf.prop_recursive(12, 64, 4, |inner| {
            prop_oneof![
                proptest::collection::vec(inner.clone(), 0..4).prop_map(Value::Array),
                proptest::collection::vec((tricky_string(), inner), 0..4)
                    .prop_map(|pairs| Value::Object(pairs.into_iter().collect())),
            ]
        })
    }

    proptest! {
        #[test]
        fn the_depth_scan_agrees_with_the_depth_of_the_parsed_value(value in json_value()) {
            let json = serde_json::to_string(&value).unwrap();
            prop_assert_eq!(scan_nesting(json.as_bytes(), usize::MAX), Some(value_depth(&value)));
            let pretty = serde_json::to_string_pretty(&value).unwrap();
            prop_assert_eq!(scan_nesting(pretty.as_bytes(), usize::MAX), Some(value_depth(&value)));
        }
    }
}
