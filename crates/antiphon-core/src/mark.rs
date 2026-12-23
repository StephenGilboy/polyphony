//! Marks (ANT-0006): the Owner's word on a sender, whom it can be set on,
//! and the standing it gives them with their handled Messages (D-93, D-445).

use counterpoint::SubjectId;
use schemars::JsonSchema;
use serde::Serialize;

use crate::message::Sender;
use crate::stored::StoredMessage;
use crate::triage::Standing;

/// What the Owner says about a sender. A sender the Owner never marked, or
/// whose Mark was taken back, has [`Mark::None`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Mark {
    /// No Mark.
    None,
    /// Someone the Owner knows.
    Known,
    /// Someone the Owner doesn't want to hear from.
    Blocked,
}

impl Mark {
    /// The Mark with this name: `none`, `known` or `blocked`.
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "none" => Some(Self::None),
            "known" => Some(Self::Known),
            "blocked" => Some(Self::Blocked),
            _ => None,
        }
    }
}

/// A verified sender's standing. `handled` is whether any of their earlier
/// Messages was marked handled while its Priority in effect isn't Spam:
/// tidying spam away must not raise a spammer's cap (D-445).
pub fn standing(mark: Mark, handled: bool) -> Standing {
    match (mark, handled) {
        (Mark::Blocked, _) => Standing::Blocked,
        (Mark::Known, _) => Standing::Known,
        (Mark::None, true) => Standing::Recognised,
        (Mark::None, false) => Standing::FirstTime,
    }
}

/// The Subject a Mark set through this Message is stored under. `None` for a
/// chat sender: every chat visitor shares one Subject, so a Mark would reach
/// all of them.
pub fn marked_sender(stored: &StoredMessage) -> Option<&SubjectId> {
    match stored.sender() {
        Sender::Verified(subject) => Some(subject),
        Sender::Chat(_) => None,
    }
}
