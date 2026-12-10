//! Boards: the Owner's writes, who may see a stored Board, and publishing.

use arpeggio_core::{Board, BoardView, PublicBoard, public_view};
use counterpoint::{OwnerSubject, ScopeSet, Subject};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::envelope::BindingError;

/// What `may_see` answers: the view the caller may see, or `null`, exactly
/// as for a Board that doesn't exist.
#[derive(Debug, Serialize, JsonSchema)]
pub struct Seen {
    /// The Owner or Public view, or `null`.
    pub view: Option<BoardView>,
}

/// A stored Board, or `StoredBoardInvalid` with nothing from it (FU-078).
fn stored(text: &str) -> Result<Board, BindingError> {
    arpeggio_core::check_board(text).map_err(|_| BindingError::StoredBoardInvalid)
}

pub(crate) fn check_board(text: &str) -> Result<Board, BindingError> {
    fit("check_board", &[("board", text)])?;
    arpeggio_core::check_board(text).map_err(|p| BindingError::refused("board", p))
}

pub(crate) fn may_see(
    board: &str,
    subject: &str,
    scopes: &str,
    owner: &str,
) -> Result<Seen, BindingError> {
    fit(
        "may_see",
        &[
            ("board", board),
            ("subject", subject),
            ("scopes", scopes),
            ("owner", owner),
        ],
    )?;
    let owner = OwnerSubject::try_from(owner).map_err(|_| BindingError::InvalidOwner)?;
    let caller = Subject::try_from(subject).map_err(|_| BindingError::InvalidSubject)?;
    let held = ScopeSet::parse_oauth_string(scopes).map_err(|_| BindingError::InvalidScopes)?;
    let board = stored(board)?;
    let view = arpeggio_core::may_see(&board, &caller, &held, &owner)
        .map_err(|_| BindingError::InvalidScopes)?;
    Ok(Seen { view })
}

pub(crate) fn publish_check(board: &str) -> Result<PublicBoard, BindingError> {
    fit("publish_check", &[("board", board)])?;
    let view = public_view(&stored(board)?);
    arpeggio_core::publish_check(&view).map_err(|p| BindingError::refused("board", p))?;
    Ok(view)
}
