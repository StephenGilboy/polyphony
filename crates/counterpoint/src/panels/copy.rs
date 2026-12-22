//! A Copy's key (CTR-0009, D-384): what a last good answer is stored under.
//! It is made from the Panel's kind, its checked arguments and the Viewer
//! tier, and nothing else, so two Viewers of one tier share a Copy and no
//! other tier can ever reach it.

use std::borrow::Cow;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;
use serde_json::Value;

use super::args::{PanelArgs, PanelBlockRefusal};
use super::page::MAX_PAGE_BLOCKS_BYTES;
use super::plan::ViewerTier;
use super::unique::unique_value;
use super::vocabulary::{PanelKind, PanelVocabulary};
use crate::digest::Sha256Digest;
use crate::error::CounterpointError;

/// What every Copy key starts with; the version moves if the key's inputs
/// ever change, so an old Copy is never read under a new rule.
pub const COPY_KEY_PREFIX: &str = "panel-copy:v1:";

/// A Copy's key: [`COPY_KEY_PREFIX`] and the lower-case hex SHA-256 of the
/// canonical JSON of `{"args", "kind", "tier"}` (members sorted, no
/// whitespace).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct CopyKey(String);

impl CopyKey {
    /// The key as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl JsonSchema for CopyKey {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("CopyKey")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^panel-copy:v1:[0-9a-f]{64}$",
        })
    }
}

/// The key of the Copy for a Panel of `kind` with `args`, seen by `tier`.
/// `None` for a kind that reads nothing (a `site.*` kind has no answer to
/// copy) and for every tier but Public (D-384: Copies are public only).
///
/// ```
/// use counterpoint::{PanelVocabulary, ViewerTier, copy_key};
/// use serde_json::json;
///
/// let v = PanelVocabulary::shipped().unwrap();
/// let read = v.kind("fugue.read").unwrap();
/// let args = read.check_args(&json!({"slug": "hello"})).unwrap();
/// let key = copy_key(read, &args, ViewerTier::Public).unwrap();
/// assert!(key.as_str().starts_with("panel-copy:v1:"));
/// assert_eq!(copy_key(read, &args, ViewerTier::Owner), None);
///
/// let chat = v.kind("site.chat").unwrap();
/// assert_eq!(copy_key(chat, &chat.check_args(&json!({})).unwrap(), ViewerTier::Public), None);
/// ```
pub fn copy_key(kind: &PanelKind, args: &PanelArgs, tier: ViewerTier) -> Option<CopyKey> {
    if kind.reads_nothing() || tier != ViewerTier::Public {
        return None;
    }
    // Written member by member in sorted order, so the text doesn't depend on
    // whether serde_json keeps insertion order. The arguments are already
    // canonical; a kind name serialises as a JSON string.
    let canonical = format!(
        r#"{{"args":{},"kind":{},"tier":{}}}"#,
        args.canonical_json(),
        Value::from(kind.name()),
        Value::from(tier_name(tier)),
    );
    let digest = Sha256Digest::of(canonical.as_bytes());
    Some(CopyKey(format!("{COPY_KEY_PREFIX}{}", digest.as_str())))
}

/// A tier's name on the wire.
fn tier_name(tier: ViewerTier) -> &'static str {
    match tier {
        ViewerTier::Public => "public",
        ViewerTier::Owner => "owner",
    }
}

/// [`copy_key`] for a Panel given as its kind's name and its arguments' JSON
/// text, as the WASM export takes them: the text at most
/// [`MAX_PAGE_BLOCKS_BYTES`] bytes (`PageBlocksTooLarge`), one JSON object
/// with no repeated key, the kind listed byte for byte and the arguments
/// within its bounds (else `InvalidPanel`, a fixed reason, never the text).
pub fn copy_key_of(
    kind: &str,
    args_json: &str,
    tier: ViewerTier,
) -> Result<Option<CopyKey>, CounterpointError> {
    let (kind, args) = panel_of(kind, args_json)?;
    Ok(copy_key(kind, &args, tier))
}

/// The listed kind named `kind` and its checked arguments, from their JSON
/// text; [`copy_key_of`] says what is refused.
pub(super) fn panel_of(
    kind: &str,
    args_json: &str,
) -> Result<(&'static PanelKind, PanelArgs), CounterpointError> {
    if args_json.len() > MAX_PAGE_BLOCKS_BYTES {
        return Err(CounterpointError::PageBlocksTooLarge {
            len: args_json.len(),
        });
    }
    let refused = |why| CounterpointError::InvalidPanel { why };
    let mut de = serde_json::Deserializer::from_str(args_json);
    let args = unique_value(&mut de)
        .and_then(|v| de.end().map(|()| v))
        .map_err(|_| refused(PanelBlockRefusal::ArgsNotObject))?;
    let kind = PanelVocabulary::shipped()?
        .kind(kind)
        .ok_or(refused(PanelBlockRefusal::UnknownKind))?;
    let args = kind.check_args(&args).map_err(refused)?;
    Ok((kind, args))
}
