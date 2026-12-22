//! Reading the Library (REP-0003 `read` and `search`): stored Records come
//! back only through the core's `read_record`, and what a viewer sees only
//! through the core's `lookup`, `view` and `render_lessons`, so a Lesson
//! outside the viewer's Audience answers exactly as a missing one (D-352).

use std::collections::BTreeSet;

use repertoire_core::limits::MAX_RECORD_BYTES;
use repertoire_core::{
    Environment, IndexRow, Lookup, Record, RepertoireError, Rule, SearchMatch, SearchScope,
    Synthetic, View, deployable, index_row as core_index_row, lookup as core_lookup, read_record,
    render_lessons, render_library, search_scope as core_search_scope,
    search_words as core_search_words,
};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::config;
use crate::envelope::{BindingError, invalid_wire, stored_invalid, too_large};
use crate::wire::{caller, day, environment, lesson_id, lesson_ids, viewer};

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
    records_as(text, "records", env)
}

/// [`records`] for a list passed as `argument`, in the order given.
pub(crate) fn records_as(
    text: &str,
    argument: &str,
    env: Environment,
) -> Result<Vec<Record>, BindingError> {
    stored_list(text, argument, MAX_RECORD_BYTES, env, |b| {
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

/// What `framed_lookup` answers: the Lesson as the caller may see it with
/// the framed text, or `not_found`, the same for a hidden Lesson and a
/// missing one (D-352).
#[derive(Debug, Serialize, JsonSchema)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum FramedLookup {
    /// The Lesson, and the framed text with the licence line.
    Found {
        /// What the caller may see of it.
        view: View,
        /// The framed text for a model.
        text: String,
    },
    /// No such Lesson, or one the caller can't see.
    NotFound,
}

/// The MATCH string for a search's words.
#[derive(Debug, Serialize, JsonSchema)]
pub struct SearchWordsAnswer {
    /// The FTS5 MATCH string, to bind as one parameter.
    #[serde(rename = "match")]
    pub match_string: SearchMatch,
}

pub(crate) fn search_words(words: &str) -> Result<SearchWordsAnswer, BindingError> {
    fit("search_words", &[("words", words)])?;
    core_search_words(words)
        .map(|match_string| SearchWordsAnswer { match_string })
        .map_err(|e| BindingError::refused("words", vec![e]))
}

pub(crate) fn index_row(stored: &str, env: &str) -> Result<IndexRow, BindingError> {
    fit("index_row", &[("record", stored), ("environment", env)])?;
    let env = environment(env)?;
    let record = read_record(stored.as_bytes()).map_err(|_| BindingError::StoredInvalid {
        argument: "record".to_owned(),
        index: None,
    })?;
    deployable(&record, env).map_err(|rule| BindingError::rule("record", rule))?;
    Ok(core_index_row(&record))
}

pub(crate) fn search_scope(caller_text: &str) -> Result<SearchScope, BindingError> {
    fit("search_scope", &[("caller", caller_text)])?;
    Ok(core_search_scope(&caller(caller_text)?))
}

pub(crate) fn framed_lessons(
    config_text: &str,
    caller_text: &str,
    ids: &str,
    stored: &str,
    today: &str,
    env: &str,
) -> Result<LessonsAnswer, BindingError> {
    fit(
        "framed_lessons",
        &[
            ("config", config_text),
            ("caller", caller_text),
            ("ids", ids),
            ("records", stored),
            ("today", today),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = config::read(config_text, env)?;
    let viewer = caller(caller_text)?;
    let ids = lesson_ids(ids, "ids")?;
    let today = day(today)?;
    let held = records(stored, env)?;
    let refs: Vec<&Record> = held.iter().collect();
    let found = ids
        .iter()
        .filter_map(|id| match core_lookup(&viewer, *id, &refs) {
            Lookup::Found(v) => Some(v),
            Lookup::NotFound => None,
        })
        .collect();
    let text = render_library(config.content_licence(), &viewer, &ids, &refs, today);
    Ok(LessonsAnswer { found, text })
}

pub(crate) fn framed_lookup(
    config_text: &str,
    caller_text: &str,
    id: &str,
    stored: &str,
    today: &str,
    env: &str,
) -> Result<FramedLookup, BindingError> {
    fit(
        "framed_lookup",
        &[
            ("config", config_text),
            ("caller", caller_text),
            ("id", id),
            ("records", stored),
            ("today", today),
            ("environment", env),
        ],
    )?;
    let env = environment(env)?;
    let config = config::read(config_text, env)?;
    let viewer = caller(caller_text)?;
    let id = lesson_id(id, "id")?;
    let today = day(today)?;
    let held = records(stored, env)?;
    let refs: Vec<&Record> = held.iter().collect();
    Ok(match core_lookup(&viewer, id, &refs) {
        Lookup::Found(view) => FramedLookup::Found {
            view,
            text: render_library(config.content_licence(), &viewer, &[id], &refs, today),
        },
        Lookup::NotFound => FramedLookup::NotFound,
    })
}
