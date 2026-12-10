//! Boards, their two views, who may see which, and the publish check.

use std::fmt;

use counterpoint::{OwnerSubject, ScopeSet, Subject, SubjectId, check_held_scopes, is_owner};
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::Value;

use crate::error::{Problems, RankingError, Rule, field, index, key};
use crate::ids::BoardId;
use crate::json::{self, J};
use crate::limits::MAX_BOARD_BYTES;
use crate::option::{Options, RankOption, walk_options};
use crate::pii::{contains_email_address, contains_phone_number};
use crate::rubric::{Rubric, walk_rubric};
use crate::text::{Label, Notes, Summary};

/// The Scope that lets a caller read public Boards.
const READ: &str = "arpeggio:read";
/// The Scope that lets the Owner read their own Boards, private ones too.
const READ_PRIVATE: &str = "arpeggio:read_private";

/// Whether a Board is public (any Visitor may read its Public view) or
/// private (only the Owner sees it).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Visibility {
    /// Anyone with `arpeggio:read` sees the Public view.
    Public,
    /// Only the Owner sees it.
    Private,
}

/// An Option on a Board, with the Owner's notes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct BoardOption {
    /// The Option.
    #[serde(flatten)]
    option: RankOption,
    /// The Owner's notes. Never in the Public view.
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<Notes>,
}

impl BoardOption {
    /// The Option.
    pub fn option(&self) -> &RankOption {
        &self.option
    }

    /// The Owner's notes.
    pub fn notes(&self) -> Option<&Notes> {
        self.notes.as_ref()
    }
}

/// One decision: a Rubric with its Options and scores, a title, a summary, a
/// revision and a Visibility, owned by one Subject. Obtained only from
/// `check_board`.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Board {
    /// The Board's id.
    id: BoardId,
    /// The Subject that owns it.
    owner: SubjectId,
    /// Its title.
    title: Label,
    /// Its summary.
    summary: Summary,
    /// Public or private.
    visibility: Visibility,
    /// How many times it has been changed.
    revision: u32,
    /// What matters.
    rubric: Rubric,
    /// What is being ranked, with notes.
    options: Vec<BoardOption>,
}

impl fmt::Debug for Board {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Board")
            .field("id", &self.id)
            .field("owner", &format_args!(".."))
            .field("title", &self.title)
            .field("summary", &self.summary)
            .field("visibility", &self.visibility)
            .field("revision", &self.revision)
            .field("rubric", &self.rubric)
            .field("options", &self.options)
            .finish()
    }
}

impl Board {
    /// The Board's id.
    pub fn id(&self) -> &BoardId {
        &self.id
    }

    /// Its Visibility.
    pub fn visibility(&self) -> Visibility {
        self.visibility
    }

    /// Its revision.
    pub fn revision(&self) -> u32 {
        self.revision
    }

    /// Its Rubric.
    pub fn rubric(&self) -> &Rubric {
        &self.rubric
    }

    /// Its Options with notes.
    pub fn board_options(&self) -> &[BoardOption] {
        &self.options
    }

    /// Its Options, ready to rank.
    pub fn options(&self) -> Options {
        Options::from_checked(self.options.iter().map(|o| o.option.clone()).collect())
    }
}

/// The chat Subject held a Scope beyond the Public scope set (D-198). It
/// names no Scope, so a refusal can't echo what the caller sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the caller holds a Scope it may not hold")]
pub struct InvalidScopes;

/// What a Visitor sees of a public Board: its id, title, summary, Rubric and
/// Options with only the score in effect for each Criterion. It has no notes,
/// owner or revision field at all. Built only by [`public_view`].
///
/// An Explanation built from it shows `overrides_agent: false` everywhere,
/// since the overridden proposal isn't in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicBoard {
    /// The Board's id.
    id: BoardId,
    /// Its title.
    title: Label,
    /// Its summary.
    summary: Summary,
    /// What matters.
    rubric: Rubric,
    /// What is being ranked, with only the scores in effect.
    options: Options,
}

impl PublicBoard {
    /// The Board's id.
    pub fn id(&self) -> &BoardId {
        &self.id
    }

    /// Its Rubric.
    pub fn rubric(&self) -> &Rubric {
        &self.rubric
    }

    /// Its Options, ready to rank.
    pub fn options(&self) -> &Options {
        &self.options
    }
}

/// What the Owner sees of their own Board: everything but the owner itself,
/// notes included.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct OwnerBoard {
    /// The Board's id.
    id: BoardId,
    /// Its title.
    title: Label,
    /// Its summary.
    summary: Summary,
    /// Public or private.
    visibility: Visibility,
    /// How many times it has been changed.
    revision: u32,
    /// What matters.
    rubric: Rubric,
    /// What is being ranked, with notes.
    options: Vec<BoardOption>,
}

impl OwnerBoard {
    /// Its Rubric.
    pub fn rubric(&self) -> &Rubric {
        &self.rubric
    }

    /// Its Options, ready to rank.
    pub fn options(&self) -> Options {
        Options::from_checked(self.options.iter().map(|o| o.option.clone()).collect())
    }
}

/// What `may_see` lets a caller see.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "view", rename_all = "snake_case")]
pub enum BoardView {
    /// The Public view.
    Public(PublicBoard),
    /// The Owner view.
    Owner(OwnerBoard),
}

/// The one builder of a Board's Public view.
pub fn public_view(board: &Board) -> PublicBoard {
    PublicBoard {
        id: board.id.clone(),
        title: board.title.clone(),
        summary: board.summary.clone(),
        rubric: board.rubric.clone(),
        options: Options::from_checked(
            board
                .options
                .iter()
                .map(|o| o.option.effective_only())
                .collect(),
        ),
    }
}

fn owner_view(board: &Board) -> OwnerBoard {
    OwnerBoard {
        id: board.id.clone(),
        title: board.title.clone(),
        summary: board.summary.clone(),
        visibility: board.visibility,
        revision: board.revision,
        rubric: board.rubric.clone(),
        options: board.options.clone(),
    }
}

fn allows(scopes: &ScopeSet, scope: &str) -> bool {
    scopes.iter().any(|s| s.as_str() == scope)
}

/// Which view of a Board a caller may see, if any (D-24, D-72, D-198).
///
/// - The chat Subject holding any Scope beyond the Public scope set is
///   refused first, with [`InvalidScopes`], by Counterpoint's own
///   [`check_held_scopes`], as `ScopeClaims::new` does.
/// - The Owner view when the Board is owned by the configured Owner, the
///   caller is that Owner ([`is_owner`]: never the chat Subject) and holds
///   `arpeggio:read_private`.
/// - Otherwise the Public view when the Board is public, is owned by the
///   configured Owner, and the caller holds `arpeggio:read`.
/// - Otherwise `None`, exactly as for a Board that doesn't exist.
pub fn may_see(
    board: &Board,
    caller: &Subject,
    scopes: &ScopeSet,
    owner: &OwnerSubject,
) -> Result<Option<BoardView>, InvalidScopes> {
    if caller.is_chat() {
        check_held_scopes(scopes, caller, Some(owner)).map_err(|_| InvalidScopes)?;
    }
    if board.owner != *owner.subject_id() {
        return Ok(None);
    }
    if is_owner(caller, Some(owner)) && allows(scopes, READ_PRIVATE) {
        return Ok(Some(BoardView::Owner(owner_view(board))));
    }
    if board.visibility == Visibility::Public && allows(scopes, READ) {
        return Ok(Some(BoardView::Public(public_view(board))));
    }
    Ok(None)
}

/// Checks a Public view before it is published (D-71): every object key and
/// every string value, at any depth, except the Board's own random `id`, is
/// refused if it holds an email address or a phone number. It walks the
/// serialised view, so a field added to [`PublicBoard`] is checked without a
/// second list. Problems carry the path and rule only, never the value.
pub fn publish_check(view: &PublicBoard) -> Result<(), Vec<RankingError>> {
    let problems = match serde_json::to_value(view) {
        Ok(value) => publish_check_value(&value),
        Err(_) => vec![RankingError::new("$", Rule::MalformedJson)],
    };
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems)
    }
}

/// The walk behind [`publish_check`], over any serialised view.
pub(crate) fn publish_check_value(value: &Value) -> Vec<RankingError> {
    let mut p = Problems::new();
    walk_public(&mut p, value, "$", false, true);
    p.into_vec()
}

fn check_text(p: &mut Problems, s: &str, path: &str) {
    if contains_email_address(s) {
        p.push(RankingError::new(path, Rule::EmailAddress));
    }
    if contains_phone_number(s) {
        p.push(RankingError::new(path, Rule::PhoneNumber));
    }
}

/// Serialised views are as deep as the types, a few levels, so the
/// recursion is bounded.
fn walk_public(p: &mut Problems, v: &Value, path: &str, data: bool, root: bool) {
    match v {
        Value::String(s) => check_text(p, s, path),
        Value::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                walk_public(p, item, &index(path, i), false, false);
            }
        }
        Value::Object(map) => {
            for (k, item) in map {
                let child = key(path, k, data);
                check_text(p, k, &child);
                if root && k == "id" {
                    continue;
                }
                walk_public(p, item, &child, k == "numbers", false);
            }
        }
        Value::Null | Value::Bool(_) | Value::Number(_) => {}
    }
}

/// Checks a stored Board's JSON and returns the Board, or every problem with
/// its path (at most `MAX_PROBLEMS`). Errors on `owner` and `id` never carry
/// a sample.
pub fn check_board(json: &str) -> Result<Board, Vec<RankingError>> {
    let root = json::read(json, MAX_BOARD_BYTES)?;
    let mut p = Problems::new();
    let board = walk_board(&mut p, &root);
    match board {
        Some(board) if p.is_empty() => Ok(board),
        _ => Err(p.into_vec()),
    }
}

fn walk_board(p: &mut Problems, v: &J) -> Option<Board> {
    let path = "$";
    // A Board that isn't an object echoes nothing: the shell could pass the
    // wrong text here, and a sample of it might be the Owner's SubjectId.
    if !matches!(v, J::Obj(_)) {
        p.push(RankingError::new(path, Rule::WrongType));
        return None;
    }
    let obj = json::object(
        p,
        v,
        path,
        &[
            "id",
            "owner",
            "title",
            "summary",
            "visibility",
            "revision",
            "rubric",
            "options",
        ],
        &[],
    )?;
    let id = obj
        .get("id")
        .and_then(|v| json::opaque(p, v, &field(path, "id"), BoardId::parse));
    let owner = obj
        .get("owner")
        .and_then(|v| json::opaque(p, v, &field(path, "owner"), |s| SubjectId::try_from(s).ok()));
    let title = obj
        .get("title")
        .and_then(|v| json::parsed(p, v, &field(path, "title"), Label::check));
    let summary = obj
        .get("summary")
        .and_then(|v| json::parsed(p, v, &field(path, "summary"), Summary::check));
    let visibility = obj.get("visibility").and_then(|v| {
        json::word(p, v, &field(path, "visibility"), &["public", "private"]).map(|w| {
            if w == "public" {
                Visibility::Public
            } else {
                Visibility::Private
            }
        })
    });
    let revision = obj.get("revision").and_then(|v| {
        json::int(p, v, &field(path, "revision"), 0, i64::from(u32::MAX))
            .and_then(|r| u32::try_from(r).ok())
    });
    let rubric = obj
        .get("rubric")
        .and_then(|v| walk_rubric(p, v, &field(path, "rubric")));
    let options = obj
        .get("options")
        .and_then(|v| walk_options(p, v, &field(path, "options"), rubric.as_ref(), true));
    Some(Board {
        id: id?,
        owner: owner?,
        title: title?,
        summary: summary?,
        visibility: visibility?,
        revision: revision?,
        rubric: rubric?,
        options: options?
            .into_iter()
            .map(|(option, notes)| BoardOption { option, notes })
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::publish_check_value;
    use crate::error::Rule;
    use serde_json::json;

    #[test]
    fn given_a_field_added_to_a_view_when_publish_checked_then_it_is_walked() {
        let view = json!({
            "id": "0123456789abcdef0123456789abcdef",
            "title": "Laptops",
            "a_new_field": {"deeper": ["write to someone@example.com"]},
        });
        let problems = publish_check_value(&view);
        assert_eq!(problems.len(), 1);
        assert_eq!(problems[0].path, "$.a_new_field.deeper[0]");
        assert_eq!(problems[0].rule, Rule::EmailAddress);
        assert_eq!(problems[0].sample, None);
    }

    #[test]
    fn given_a_phone_like_number_name_when_publish_checked_then_the_key_is_refused() {
        let view = json!({"options": [{"numbers": {"p0123456789": 1}}]});
        let problems = publish_check_value(&view);
        assert_eq!(problems.len(), 1);
        assert_eq!(problems[0].path, "$.options[0].numbers[\"p0123456789\"]");
        assert_eq!(problems[0].rule, Rule::PhoneNumber);
    }
}
