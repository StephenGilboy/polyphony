//! Wire inputs the Worker builds: strict forms read without serde's
//! messages, which echo values.

use std::collections::BTreeSet;

use repertoire_core::{Date, Environment, GroupId, LessonId, Viewer};
use schemars::JsonSchema;
use serde::Deserialize;

use crate::envelope::{BindingError, invalid_wire, too_large};
use crate::reading::MAX_RECORDS_PER_CALL;

/// Where the call runs, as the Worker passes it: the word itself (not JSON
/// text), from its own deploy variable (D-349). `local` is `wrangler dev`
/// and the tests. Anything else is `InvalidEnvironment`.
#[derive(Debug, Clone, Copy, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum EnvironmentWire {
    /// A developer's machine and the tests.
    Local,
    /// Staging (D-46).
    Staging,
    /// Production.
    Production,
}

/// The environment, or `InvalidEnvironment` with nothing from the input.
pub(crate) fn environment(text: &str) -> Result<Environment, BindingError> {
    Environment::parse(text).map_err(|_| BindingError::InvalidEnvironment)
}

/// A random id as the core writes it: a two-character prefix and ten
/// Crockford characters (`L-`, `S-`, `P-`, `G-`).
pub(crate) const ID_CHARS: usize = 12;

/// The most Groups one viewer's membership list holds. A code constant
/// (like `MAX_RECORDS_PER_CALL`), not a limit setting; REP-0011 can raise
/// it with its Invites.
pub const MAX_VIEWER_GROUPS: usize = 256;

/// Who is asking, as the Worker passes it: `{"chat": {}}` for the public
/// chat's Subject, `{"visitor": {"groups": [GroupId, ...]}}` for a Visitor
/// with the Groups and person Audiences their membership rows hold, or
/// `{"owner": {}}`, built only from `Subject::owner()` on verified claims
/// (plan drift 4). One key, once; anything else is `InvalidViewer`.
#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum ViewerWire {
    /// The public chat's Subject: public Lessons only.
    Chat(NoFields),
    /// A Visitor and their memberships.
    Visitor(VisitorWire),
    /// The Owner, Agent Grants included.
    Owner(NoFields),
}

/// An empty object, `{}`.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NoFields {}

/// A Visitor's memberships.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct VisitorWire {
    /// The Group and person Audience ids, each once, at most
    /// [`MAX_VIEWER_GROUPS`].
    pub groups: Vec<String>,
}

/// The viewer, or `InvalidViewer` with nothing from the input. A Group id
/// twice, or one the core couldn't have made, is refused, not ignored.
pub(crate) fn viewer(text: &str) -> Result<Viewer, BindingError> {
    let wire: ViewerWire = serde_json::from_str(text).map_err(|_| BindingError::InvalidViewer)?;
    if !objects_only(text) {
        return Err(BindingError::InvalidViewer);
    }
    match wire {
        ViewerWire::Chat(NoFields {}) => Ok(Viewer::Chat),
        ViewerWire::Owner(NoFields {}) => Ok(Viewer::Owner),
        ViewerWire::Visitor(VisitorWire { groups: list }) => {
            if list.len() > MAX_VIEWER_GROUPS {
                return Err(BindingError::InvalidViewer);
            }
            let mut groups = BTreeSet::new();
            for g in &list {
                let id = GroupId::parse(g).map_err(|_| BindingError::InvalidViewer)?;
                if !groups.insert(id) {
                    return Err(BindingError::InvalidViewer);
                }
            }
            Ok(Viewer::Visitor { groups })
        }
    }
}

/// Whether every struct in a wire `text` was written as an object. serde
/// also reads a struct from a JSON array (`{"chat": []}`,
/// `{"visitor": [[]]}`), which is no wire form; the typed read has already
/// refused duplicate and unknown keys, so this only looks at shape: the
/// value is an object, and so is the value under each of its keys.
pub(crate) fn objects_only(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| {
        v.as_object()
            .is_some_and(|o| o.values().all(serde_json::Value::is_object))
    })
}

/// A day, `YYYY-MM-DD` as the word itself, or `InvalidDate`.
pub(crate) fn day(text: &str) -> Result<Date, BindingError> {
    Date::parse(text).map_err(|_| BindingError::InvalidDate)
}

/// One Lesson id as the word itself, or `InvalidWire` naming `argument`.
pub(crate) fn lesson_id(text: &str, argument: &str) -> Result<LessonId, BindingError> {
    LessonId::parse(text).map_err(|_| invalid_wire(argument))
}

/// A JSON array of Lesson ids, each once, at most [`MAX_RECORDS_PER_CALL`]:
/// over it `TooLarge`, anything else wrong (a repeated id too)
/// `InvalidWire`, naming `argument`.
pub(crate) fn lesson_ids(text: &str, argument: &str) -> Result<Vec<LessonId>, BindingError> {
    let list: Vec<String> = serde_json::from_str(text).map_err(|_| invalid_wire(argument))?;
    if list.len() > MAX_RECORDS_PER_CALL {
        return Err(too_large(argument));
    }
    let ids = list
        .iter()
        .map(|id| lesson_id(id, argument))
        .collect::<Result<Vec<_>, _>>()?;
    let distinct: BTreeSet<LessonId> = ids.iter().copied().collect();
    if distinct.len() != ids.len() {
        return Err(invalid_wire(argument));
    }
    Ok(ids)
}
