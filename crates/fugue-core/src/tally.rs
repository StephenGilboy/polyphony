//! Reactions and Votes: one per sender key, replaceable, counted in two
//! tallies (verified and web) that are never mixed.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::FugueError;
use crate::ids::{ChoiceId, PollId};
use crate::post::Post;
use crate::sender::{SenderKey, SenderKind};

/// A reader's one Reaction to a Post.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Reaction {
    /// Useful.
    Useful,
    /// More of this, please.
    MorePlease,
    /// Disagree.
    Disagree,
}

impl Reaction {
    pub(crate) const WORDS: [&'static str; 3] = ["useful", "more_please", "disagree"];

    pub(crate) fn from_word(s: &str) -> Option<Self> {
        match s {
            "useful" => Some(Self::Useful),
            "more_please" => Some(Self::MorePlease),
            "disagree" => Some(Self::Disagree),
            _ => None,
        }
    }
}

/// A reader's one Vote on a Poll.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
pub struct Vote {
    /// The Poll.
    pub poll: PollId,
    /// The choice.
    pub choice: ChoiceId,
}

/// Checks a Reaction's bytes: `{"reaction": "useful" | "more_please" |
/// "disagree"}`; anything else is `unknown_reaction`.
pub fn check_reaction(bytes: &[u8]) -> Result<Reaction, Vec<FugueError>> {
    let _ = bytes;
    Err(Vec::new())
}

/// Checks a Vote's bytes against its Post: `{"poll", "choice"}`, the Poll in
/// the Post (`unknown_poll`) and the choice in the Poll (`unknown_choice`).
pub fn check_vote(bytes: &[u8], post: &Post) -> Result<Vote, Vec<FugueError>> {
    let _ = (bytes, post);
    Err(Vec::new())
}

/// What setting a Reaction or Vote changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "change", rename_all = "snake_case")]
pub enum Change<T> {
    /// The same as before.
    Unchanged,
    /// The sender's first.
    Added {
        /// What was set.
        to: T,
    },
    /// Replaced the sender's earlier one: exactly one move.
    Moved {
        /// What it was.
        from: T,
        /// What it is now.
        to: T,
    },
}

/// Sets `next` over the sender's `previous`.
pub fn set<T: PartialEq>(previous: Option<T>, next: T) -> Change<T> {
    let _ = previous;
    Change::Added { to: next }
}

/// Counts by value, for verified senders and for web (chat) senders apart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Tallies<T: Ord> {
    /// From verified Subjects.
    pub(crate) verified: BTreeMap<T, u64>,
    /// From chat and web visitors.
    pub(crate) web: BTreeMap<T, u64>,
}

impl<T: Ord> Default for Tallies<T> {
    fn default() -> Self {
        Self {
            verified: BTreeMap::new(),
            web: BTreeMap::new(),
        }
    }
}

impl<T: Ord + Clone> Tallies<T> {
    /// No counts.
    pub fn empty() -> Self {
        Self::default()
    }
    /// The verified count for `value`.
    pub fn verified(&self, value: &T) -> u64 {
        self.verified.get(value).copied().unwrap_or(0)
    }
    /// The web count for `value`.
    pub fn web(&self, value: &T) -> u64 {
        self.web.get(value).copied().unwrap_or(0)
    }
    /// Whether every count is zero.
    pub fn is_empty(&self) -> bool {
        self.verified
            .values()
            .chain(self.web.values())
            .all(|n| *n == 0)
    }
    /// The tallies after a sender of `kind` made `change`: at most one count
    /// moves.
    pub fn apply(&self, kind: SenderKind, change: &Change<T>) -> Self {
        let _ = (kind, change);
        self.clone()
    }
}

/// The tallies of one row per sender key; the side comes from the key's tag.
pub fn tally<T: Ord + Clone>(rows: &BTreeMap<SenderKey, T>) -> Tallies<T> {
    let _ = rows;
    Tallies::empty()
}

/// Reaction tallies from the shell's grouped counts (`{"useful": 3, …}` for
/// each side); an unknown Reaction is `unknown_reaction`.
pub fn reaction_tallies(
    verified: &BTreeMap<String, u64>,
    web: &BTreeMap<String, u64>,
) -> Result<Tallies<Reaction>, FugueError> {
    let _ = (verified, web);
    Ok(Tallies::empty())
}

/// A Poll's tallies from the shell's grouped counts; the Poll must be in the
/// Post (`unknown_poll`) and each choice in the Poll (`unknown_choice`).
pub fn poll_tallies(
    post: &Post,
    poll: &PollId,
    verified: &BTreeMap<String, u64>,
    web: &BTreeMap<String, u64>,
) -> Result<Tallies<ChoiceId>, FugueError> {
    let _ = (post, poll, verified, web);
    Ok(Tallies::empty())
}
