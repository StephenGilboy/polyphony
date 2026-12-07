//! Boards, their two views, who may see which, and the publish check.
//! Stub: nothing is decided yet.

use counterpoint::{ScopeSet, SubjectId};
use schemars::JsonSchema;
use serde::Serialize;

use crate::error::RankingError;
use crate::ids::BoardId;
use crate::option::{Options, RankOption};
use crate::rubric::Rubric;
use crate::text::{Label, Notes, Summary};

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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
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

/// The Configured Owner's SubjectId, which the shell builds from its secret
/// (D-72). A newtype so it can't be swapped with the caller by accident.
/// `Debug` never prints it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnerSubject(SubjectId);

impl OwnerSubject {
    /// The Owner, from the configured SubjectId.
    pub fn new(subject: SubjectId) -> Self {
        Self(subject)
    }
}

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

/// The one builder of a Board's Public view (stub: keeps every score).
pub fn public_view(board: &Board) -> PublicBoard {
    PublicBoard {
        id: board.id.clone(),
        title: board.title.clone(),
        summary: board.summary.clone(),
        rubric: board.rubric.clone(),
        options: board.options(),
    }
}

/// Which view of a Board a caller may see (stub: none).
pub fn may_see(
    _board: &Board,
    _caller: &SubjectId,
    _scopes: &ScopeSet,
    _owner: &OwnerSubject,
) -> Option<BoardView> {
    None
}

/// Checks a Public view before it is published (stub: passes everything).
pub fn publish_check(_view: &PublicBoard) -> Result<(), Vec<RankingError>> {
    Ok(())
}

/// Checks a stored Board's JSON (stub: refuses everything, naming nothing).
pub fn check_board(_json: &str) -> Result<Board, Vec<RankingError>> {
    Err(Vec::new())
}
