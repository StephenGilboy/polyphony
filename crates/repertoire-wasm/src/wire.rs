//! Wire inputs the Worker builds: strict forms read without serde's
//! messages, which echo values.

use std::collections::BTreeSet;

use counterpoint::{OwnerSubject, Subject, ToolName};
use repertoire_core::{Date, Environment, GroupId, LessonId, NetInput, Viewer, viewer_for};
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

/// The most Tool names one context holds. A code constant, not a limit
/// setting: Cadence serves a few dozen.
pub const MAX_TOOL_NAMES: usize = 256;

/// The longest client name the context carries: past Fermata's own cap on
/// a registered name (200 characters). A longer name is refused with the
/// context rather than cut; Repertoire shows at most
/// `MAX_CLIENT_NAME_CHARS` of one and falls back to the client id past it.
pub const MAX_CONTEXT_CLIENT_NAME_CHARS: usize = 256;

/// The longest client id the context carries, the core's plain-id cap.
pub const MAX_CONTEXT_CLIENT_ID_CHARS: usize = 128;

/// Random bits, as the Worker passes them: 16 lower-case hex digits from
/// `crypto.getRandomValues`.
pub(crate) const RANDOM_CHARS: usize = 16;

/// Everything a writing export needs beyond its own input, as one JSON
/// object, so no export goes past seven arguments (plan, shared shapes).
/// Every key once; anything else is `InvalidWire` naming `context`.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ContextWire {
    /// Every Tool name Cadence serves (`motif.tool`), for the injection
    /// net; at most [`MAX_TOOL_NAMES`].
    pub tool_names: Vec<String>,
    /// The calling client's registered name, if it has one.
    #[serde(default)]
    pub client_name: Option<String>,
    /// The calling client's OAuth client id.
    pub client_id: String,
    /// 16 lower-case hex digits from `crypto.getRandomValues`, for the new
    /// id.
    pub random: String,
    /// Today, `YYYY-MM-DD`.
    pub today: String,
    /// The Worker's own environment word (D-349).
    pub environment: String,
}

/// A context read and checked.
pub(crate) struct Context {
    pub(crate) tool_names: Vec<ToolName>,
    pub(crate) client_name: Option<String>,
    pub(crate) client_id: String,
    pub(crate) random: u64,
    pub(crate) today: Date,
    pub(crate) environment: Environment,
}

impl Context {
    /// What the nets need.
    pub(crate) fn nets(&self) -> NetInput<'_> {
        NetInput {
            tool_names: &self.tool_names,
        }
    }
}

/// Random bits, exactly 16 lower-case hex digits, or `InvalidRandom`.
pub(crate) fn random(text: &str) -> Result<u64, BindingError> {
    let hex = text.len() == RANDOM_CHARS
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !hex {
        return Err(BindingError::InvalidRandom);
    }
    u64::from_str_radix(text, 16).map_err(|_| BindingError::InvalidRandom)
}

/// The context, checked in order: its shape (an object), the environment, the day,
/// the random bits, then the Tool names (over [`MAX_TOOL_NAMES`]
/// `TooLarge`, one that isn't a Tool name `InvalidWire`). Nothing from the
/// input is in any answer.
pub(crate) fn context(text: &str) -> Result<Context, BindingError> {
    let wire: ContextWire = serde_json::from_str(text).map_err(|_| invalid_wire("context"))?;
    // serde also reads a struct from an array; the context is an object.
    if !serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| v.is_object()) {
        return Err(invalid_wire("context"));
    }
    let environment = environment(&wire.environment)?;
    let today = day(&wire.today)?;
    let random = random(&wire.random)?;
    if wire.tool_names.len() > MAX_TOOL_NAMES {
        return Err(too_large("context"));
    }
    let tool_names = wire
        .tool_names
        .iter()
        .map(|t| ToolName::try_from(t.as_str()).map_err(|_| invalid_wire("context")))
        .collect::<Result<Vec<_>, _>>()?;
    let name_ok = wire
        .client_name
        .as_ref()
        .is_none_or(|n| n.chars().count() <= MAX_CONTEXT_CLIENT_NAME_CHARS);
    if !name_ok || wire.client_id.chars().count() > MAX_CONTEXT_CLIENT_ID_CHARS {
        return Err(invalid_wire("context"));
    }
    Ok(Context {
        tool_names,
        client_name: wire.client_name,
        client_id: wire.client_id,
        random,
        today,
        environment,
    })
}

/// The longest Owner value the caller wire carries: a SubjectId is 43
/// characters; anything longer is refused with the wire rather than read.
pub const MAX_CALLER_OWNER_CHARS: usize = 64;

/// Who is asking, as the Worker passes it to the reading exports (REP-0003,
/// FU-789): `subject` from verified claims (a SubjectId, or `chat`),
/// `owner` from the Worker's own `OWNER_SUBJECT_ID` deploy variable, never
/// a caller's value, and `groups`, the Group and person Audience ids from
/// membership rows (always `[]` until REP-0011). The Viewer is worked out
/// only in Rust ([`repertoire_core::viewer_for`]). Every key once; any
/// other shape is `InvalidViewer`, a malformed or unfilled Owner value
/// `InvalidOwner`, a Subject that is neither `InvalidSubject`.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CallerWire {
    /// The verified Subject.
    pub subject: String,
    /// The Worker's configured Owner SubjectId.
    pub owner: String,
    /// The caller's Group and person Audience ids, each once, at most
    /// [`MAX_VIEWER_GROUPS`].
    pub groups: Vec<String>,
}

/// The caller's Viewer, checked in order: shape, Owner, Subject, Groups.
/// Nothing from the input is in any answer.
pub(crate) fn caller(text: &str) -> Result<Viewer, BindingError> {
    let wire: CallerWire = serde_json::from_str(text).map_err(|_| BindingError::InvalidViewer)?;
    if !serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| v.is_object()) {
        return Err(BindingError::InvalidViewer);
    }
    let owner =
        OwnerSubject::try_from(wire.owner.as_str()).map_err(|_| BindingError::InvalidOwner)?;
    let subject =
        Subject::try_from(wire.subject.as_str()).map_err(|_| BindingError::InvalidSubject)?;
    if wire.groups.len() > MAX_VIEWER_GROUPS {
        return Err(BindingError::InvalidViewer);
    }
    let mut groups = BTreeSet::new();
    for g in &wire.groups {
        let id = GroupId::parse(g).map_err(|_| BindingError::InvalidViewer)?;
        if !groups.insert(id) {
            return Err(BindingError::InvalidViewer);
        }
    }
    Ok(viewer_for(&subject, &owner, groups))
}
