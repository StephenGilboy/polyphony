//! Checking a Panel's answer (CTR-0009, D-382): a Motif's answer is used
//! only in its kind's shape, under its kind's caps. Until Tool results carry
//! structured content (FU-011), an answer is one text content holding one
//! JSON object.
//!
//! The checks run in a fixed order, cheapest and most general first: an
//! input-required result (never shown on a Panel, CTR-0010), the
//! result's kind, one text, its bytes, its nesting, its JSON (no repeated
//! key), an object, its top-level members, then the not-found shape where
//! the kind has one, then the items. The first that fails is the answer's
//! one refusal code, so the shell logs a code and never the text.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::de::Deserializer;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::unique::unique_value;
use super::vocabulary::{AnswerSpec, PanelKind};
use crate::manifest::scan_nesting;
use crate::result::{Content, ToolResult};

/// The deepest nesting of `[` and `{` a Panel's answer may have. The
/// deepest Motif documents a Panel reads are Tonic's Profile (16, Tonic's
/// `MAX_DEPTH`) and a Fugue Post (8, `fugue-core`'s `MAX_DEPTH`), each one
/// or two levels further down in its answer; this leaves room for both and
/// bounds the parse.
pub const MAX_PANEL_ANSWER_DEPTH: usize = 32;

/// Why a Panel's answer was refused: a fixed code, never the answer's text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PanelAnswerRefusal {
    /// The kind reads nothing (a `site.*` kind), so it has no answer.
    ReadsNothing,
    /// The Tool answered an error.
    ErrResult,
    /// The result is not exactly one text content.
    NotOneText,
    /// The text is over the kind's byte cap.
    TooLarge,
    /// The text nests deeper than [`MAX_PANEL_ANSWER_DEPTH`].
    TooDeep,
    /// The text is not JSON.
    NotJson,
    /// An object in the text repeats a key, which a parse would quietly
    /// collapse to its last value.
    RepeatedKey,
    /// The JSON is not an object.
    NotObject,
    /// A top-level member the kind doesn't list.
    UnknownMember,
    /// A required top-level member is missing.
    MissingMember,
    /// The kind's not-found answer: the object its shape names has exactly
    /// the not-found members. The shell treats it as the `not_found` code.
    NotFound,
    /// The object the not-found shape names is neither a not-found answer
    /// nor has every member a real answer always has.
    BodyShape,
    /// The member the items path names is missing or not an array.
    ItemsNotArray,
    /// More items than the kind's `max_items`.
    TooManyItems,
    /// The Tool asked for the person's input (CTR-0010): a Panel never
    /// shows a form. A Motif fault, not a withdrawal: the shell treats it
    /// as a failed read, so a saved Copy is kept.
    InputRequired,
}

/// An accepted Panel answer: the answer's JSON, with its items array (if the
/// kind has one) cut to the kind's `show` count, and how many items it kept
/// (1 for a single-object answer).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PanelAnswer {
    /// The answer, in the kind's shape.
    pub value: Map<String, Value>,
    /// How many items it kept: from 0 to the kind's `show`.
    pub items: u32,
}

/// A Panel answer's check as it crosses into a Worker: accepted, with the
/// answer, or refused, with its code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum PanelAnswerCheck {
    /// The answer is in its kind's shape.
    Accepted(PanelAnswer),
    /// Why it isn't.
    Refused(PanelAnswerRefusal),
}

impl From<Result<PanelAnswer, PanelAnswerRefusal>> for PanelAnswerCheck {
    fn from(r: Result<PanelAnswer, PanelAnswerRefusal>) -> Self {
        match r {
            Ok(a) => Self::Accepted(a),
            Err(why) => Self::Refused(why),
        }
    }
}

/// Checks the Tool result `result` against the kind `kind`'s answer shape
/// and caps. Accepted: an `ok` result with exactly one text content, at
/// most the kind's `max_bytes`, nested at most [`MAX_PANEL_ANSWER_DEPTH`],
/// one JSON object with no repeated key, whose top-level members are all
/// listed for the kind with every required one present; where the kind has
/// a not-found shape, the object it names is a real answer's (exactly the
/// not-found members is refused as `NotFound`); and the array at the kind's
/// items path holds at most `max_items`, of which the first `show` are kept.
///
/// ```
/// use counterpoint::{Content, PanelAnswerRefusal, PanelVocabulary, ToolResult, check_panel_answer};
///
/// let kinds = PanelVocabulary::shipped().unwrap();
/// let read = kinds.kind("fugue.read").unwrap();
/// let gone = ToolResult::Ok { content: vec![Content::Text {
///     text: r#"{"body":{"message":"Nothing is published here."},"licence":{},"about":"a","source":"https://x"}"#.into(),
/// }] };
/// assert_eq!(check_panel_answer(read, &gone), Err(PanelAnswerRefusal::NotFound));
/// ```
pub fn check_panel_answer(
    kind: &PanelKind,
    result: &ToolResult,
) -> Result<PanelAnswer, PanelAnswerRefusal> {
    use PanelAnswerRefusal as R;
    if let ToolResult::InputRequired(_) = result {
        return Err(R::InputRequired);
    }
    let (spec, max_items, show, max_bytes) = kind.read_spec().ok_or(R::ReadsNothing)?;
    let text = match result {
        ToolResult::Err { .. } => return Err(R::ErrResult),
        ToolResult::InputRequired(_) => return Err(R::InputRequired),
        ToolResult::Ok { content } => match content.as_slice() {
            [Content::Text { text }] => text,
            _ => return Err(R::NotOneText),
        },
    };
    if u64::try_from(text.len()).map_or(true, |len| len > max_bytes) {
        return Err(R::TooLarge);
    }
    if scan_nesting(text.as_bytes(), MAX_PANEL_ANSWER_DEPTH).is_none() {
        return Err(R::TooDeep);
    }
    let value = parse(text)?;
    let Value::Object(mut object) = value else {
        return Err(R::NotObject);
    };
    check_members(spec, &object)?;
    if let Some(n) = &spec.not_found {
        let keys = at(&object, &n.at)
            .and_then(Value::as_object)
            .map(|o| o.keys().cloned().collect::<BTreeSet<_>>())
            .ok_or(R::BodyShape)?;
        if keys == n.members {
            return Err(R::NotFound);
        }
        if !n.found.is_subset(&keys) {
            return Err(R::BodyShape);
        }
    }
    let items = match &spec.items {
        None => 1,
        Some(path) => cut_items(&mut object, path, max_items, show)?,
    };
    Ok(PanelAnswer {
        value: object,
        items,
    })
}

/// The text as JSON, with no repeated key in any object.
fn parse(text: &str) -> Result<Value, PanelAnswerRefusal> {
    struct Unique(Value);
    impl<'de> Deserialize<'de> for Unique {
        fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            unique_value(d).map(Unique)
        }
    }
    match serde_json::from_str::<Unique>(text) {
        Ok(Unique(v)) => Ok(v),
        // A repeated key is the only data error a JSON value can raise.
        Err(e) if e.is_data() => Err(PanelAnswerRefusal::RepeatedKey),
        Err(_) => Err(PanelAnswerRefusal::NotJson),
    }
}

fn check_members(spec: &AnswerSpec, object: &Map<String, Value>) -> Result<(), PanelAnswerRefusal> {
    if object.keys().any(|k| !spec.members.contains(k)) {
        return Err(PanelAnswerRefusal::UnknownMember);
    }
    if spec.required.iter().any(|k| !object.contains_key(k)) {
        return Err(PanelAnswerRefusal::MissingMember);
    }
    Ok(())
}

/// The value at `path` below `object`, through objects only.
fn at<'a>(object: &'a Map<String, Value>, path: &[String]) -> Option<&'a Value> {
    let (first, rest) = path.split_first()?;
    rest.iter()
        .try_fold(object.get(first)?, |v, name| v.as_object()?.get(name))
}

/// Counts the array at `path` and keeps its first `show` items.
fn cut_items(
    object: &mut Map<String, Value>,
    path: &[String],
    max_items: u32,
    show: u32,
) -> Result<u32, PanelAnswerRefusal> {
    let Some((first, rest)) = path.split_first() else {
        return Err(PanelAnswerRefusal::ItemsNotArray);
    };
    let mut v = object
        .get_mut(first)
        .ok_or(PanelAnswerRefusal::ItemsNotArray)?;
    for name in rest {
        v = v
            .as_object_mut()
            .and_then(|o| o.get_mut(name))
            .ok_or(PanelAnswerRefusal::ItemsNotArray)?;
    }
    let items = v.as_array_mut().ok_or(PanelAnswerRefusal::ItemsNotArray)?;
    let count = u32::try_from(items.len()).map_err(|_| PanelAnswerRefusal::TooManyItems)?;
    if count > max_items {
        return Err(PanelAnswerRefusal::TooManyItems);
    }
    // show is at most max_items (the loader's rule), so it fits a usize.
    items.truncate(usize::try_from(show).unwrap_or(usize::MAX));
    Ok(count.min(show))
}
