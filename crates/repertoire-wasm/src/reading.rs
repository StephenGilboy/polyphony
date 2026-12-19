//! Reading the Library (REP-0003 `read` and `search`): stored Records come
//! back only through the core's `read_record`, and what a viewer sees only
//! through the core's `lookup`, `view` and `render_lessons`, so a Lesson
//! outside the viewer's Audience answers exactly as a missing one (D-352).

use std::collections::BTreeSet;

use repertoire_core::limits::MAX_RECORD_BYTES;
use repertoire_core::{
    Environment, Lookup, Record, RepertoireError, Rule, Synthetic, View, deployable,
    lookup as core_lookup, read_record, render_lessons,
};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::envelope::{BindingError, invalid_wire, stored_invalid, too_large};
use crate::wire::{day, environment, lesson_id, lesson_ids, viewer};

/// The most stored Records, or Lesson ids, one call takes: a page of
/// search hits plus the Lessons linked to or from them. A code constant,
/// not a limit setting (plan, shared shapes).
pub const MAX_RECORDS_PER_CALL: usize = 64;

/// The Lessons a viewer may see, in the order asked for, and the same
/// Lessons as framed text (`LIBRARY_FRAMING` first). A hidden or missing
/// id is in neither.
#[derive(Debug, Serialize, JsonSchema)]
pub struct LessonsAnswer {
    /// What the viewer may see of each Lesson found.
    pub found: Vec<View>,
    /// The framed text for a model.
    pub text: String,
}

/// Stored Records as the Worker passes them: a JSON array of strings, each
/// the exact bytes `Record::to_bytes` wrote (serde_json can't hand back an
/// element's own bytes without `raw_value`, so each crosses as a string).
/// At most [`MAX_RECORDS_PER_CALL`]; each read by `read_record`, one id
/// once, and none synthetic in production (D-349).
pub(crate) fn records(text: &str, env: Environment) -> Result<Vec<Record>, BindingError> {
    stored_list(text, "records", MAX_RECORD_BYTES, env, |b| {
        read_record(b).ok().map(|r| (r.id(), r))
    })
}

/// A stored list for `argument`: a JSON array of strings, at most
/// [`MAX_RECORDS_PER_CALL`] (over it `TooLarge`, any other shape
/// `InvalidWire`). Each element is held to `cap` bytes and read by `read`,
/// which gives its id and value; one id once. An element that fails any of
/// that is `StoredInvalid` with its index and nothing from it; a synthetic
/// one in production is the core's rule at its index.
pub(crate) fn stored_list<K: Ord, T: Synthetic>(
    text: &str,
    argument: &str,
    cap: usize,
    env: Environment,
    read: impl Fn(&[u8]) -> Option<(K, T)>,
) -> Result<Vec<T>, BindingError> {
    let list: Vec<String> = serde_json::from_str(text).map_err(|_| invalid_wire(argument))?;
    if list.len() > MAX_RECORDS_PER_CALL {
        return Err(too_large(argument));
    }
    let mut ids = BTreeSet::new();
    let mut out = Vec::with_capacity(list.len());
    for (i, stored) in list.iter().enumerate() {
        if stored.len() > cap {
            return Err(stored_invalid(argument, i));
        }
        let (id, value) = read(stored.as_bytes()).ok_or_else(|| stored_invalid(argument, i))?;
        if !ids.insert(id) {
            return Err(stored_invalid(argument, i));
        }
        deployable(&value, env).map_err(|rule| synthetic(argument, i, rule))?;
        out.push(value);
    }
    Ok(out)
}

/// The core's rule for element `i`, as `Refused`: a path and a rule only.
fn synthetic(argument: &str, i: usize, rule: Rule) -> BindingError {
    BindingError::refused(
        argument,
        vec![RepertoireError {
            path: format!("$[{i}]"),
            rule,
        }],
    )
}

pub(crate) fn lessons(
    viewer_text: &str,
    ids: &str,
    stored: &str,
    today: &str,
    env: &str,
) -> Result<LessonsAnswer, BindingError> {
    fit(
        "lessons",
        &[
            ("viewer", viewer_text),
            ("ids", ids),
            ("records", stored),
            ("today", today),
            ("environment", env),
        ],
    )?;
    let viewer = viewer(viewer_text)?;
    let ids = lesson_ids(ids, "ids")?;
    let today = day(today)?;
    let records = records(stored, environment(env)?)?;
    let refs: Vec<&Record> = records.iter().collect();
    let found = ids
        .iter()
        .filter_map(|id| match core_lookup(&viewer, *id, &refs) {
            Lookup::Found(v) => Some(v),
            Lookup::NotFound => None,
        })
        .collect();
    let text = render_lessons(&viewer, &ids, &refs, today);
    Ok(LessonsAnswer { found, text })
}

pub(crate) fn lookup(
    viewer_text: &str,
    id: &str,
    stored: &str,
    env: &str,
) -> Result<Lookup, BindingError> {
    fit(
        "lookup",
        &[
            ("viewer", viewer_text),
            ("id", id),
            ("records", stored),
            ("environment", env),
        ],
    )?;
    let viewer = viewer(viewer_text)?;
    let id = lesson_id(id, "id")?;
    let records = records(stored, environment(env)?)?;
    let refs: Vec<&Record> = records.iter().collect();
    Ok(core_lookup(&viewer, id, &refs))
}
