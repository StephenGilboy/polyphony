//! Reactions and Votes: one per sender key, replaceable, counted in two
//! tallies (verified and web) that are never mixed.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;

use crate::block::Block;
use crate::error::{FugueError, Problems, Rule};
use crate::ids::{ChoiceId, PollId};
use crate::json::{self, J};
use crate::limits::{MAX_COUNT_KEYS, MAX_TALLY_BYTES};
use crate::post::Post;
use crate::response::for_reader;
use crate::sender::{SenderKey, SenderKind};

/// A string field whose value must be one of `known`; anything else is
/// `unknown`.
fn known<T>(
    p: &mut Problems,
    v: &J,
    path: &str,
    unknown: Rule,
    find: impl FnOnce(&str) -> Option<T>,
) -> Option<T> {
    let s = json::string(p, v, path)?;
    let found = find(s);
    if found.is_none() {
        p.push(FugueError::new(path, unknown));
    }
    found
}

/// The Poll `id` in `post`, with its choices.
fn poll<'a>(post: &'a Post, id: &str) -> Option<(&'a PollId, &'a [crate::block::Choice])> {
    post.blocks().iter().find_map(|b| match b {
        Block::Poll {
            id: poll, choices, ..
        } if poll.as_str() == id => Some((poll, choices.as_slice())),
        _ => None,
    })
}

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
    let root = json::read(bytes, MAX_TALLY_BYTES).map_err(for_reader)?;
    let mut p = Problems::new();
    let reaction = json::object(&mut p, &root, "$", &["reaction"], &[]).and_then(|o| {
        known(
            &mut p,
            o.get("reaction")?,
            "$.reaction",
            Rule::UnknownReaction,
            Reaction::from_word,
        )
    });
    match reaction {
        Some(r) if p.is_empty() => Ok(r),
        _ => Err(for_reader(p.into_vec())),
    }
}

/// Checks a Vote's bytes against its Post: `{"poll", "choice"}`, the Poll in
/// the Post (`unknown_poll`) and the choice in the Poll (`unknown_choice`).
pub fn check_vote(bytes: &[u8], post: &Post) -> Result<Vote, Vec<FugueError>> {
    let root = json::read(bytes, MAX_TALLY_BYTES).map_err(for_reader)?;
    let mut p = Problems::new();
    let vote = json::object(&mut p, &root, "$", &["poll", "choice"], &[]).and_then(|o| {
        let found = known(&mut p, o.get("poll")?, "$.poll", Rule::UnknownPoll, |s| {
            poll(post, s)
        })?;
        let (poll_id, choices) = found;
        let choice = known(
            &mut p,
            o.get("choice")?,
            "$.choice",
            Rule::UnknownChoice,
            |s| {
                choices
                    .iter()
                    .find(|c| c.id.as_str() == s)
                    .map(|c| c.id.clone())
            },
        )?;
        Some(Vote {
            poll: poll_id.clone(),
            choice,
        })
    });
    match vote {
        Some(v) if p.is_empty() => Ok(v),
        _ => Err(for_reader(p.into_vec())),
    }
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
    match previous {
        None => Change::Added { to: next },
        Some(prev) if prev == next => Change::Unchanged,
        Some(prev) => Change::Moved {
            from: prev,
            to: next,
        },
    }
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
        let mut out = self.clone();
        let side = match kind {
            SenderKind::Verified => &mut out.verified,
            SenderKind::Chat => &mut out.web,
        };
        match change {
            Change::Unchanged => {}
            Change::Added { to } => *side.entry(to.clone()).or_insert(0) += 1,
            Change::Moved { from, to } => {
                if let Some(n) = side.get_mut(from) {
                    *n = n.saturating_sub(1);
                    if *n == 0 {
                        side.remove(from);
                    }
                }
                *side.entry(to.clone()).or_insert(0) += 1;
            }
        }
        out
    }
}

/// The tallies of one row per sender key; the side comes from the key's tag.
pub fn tally<T: Ord + Clone>(rows: &BTreeMap<SenderKey, T>) -> Tallies<T> {
    let mut out = Tallies::empty();
    for (key, value) in rows {
        let side = match key.kind() {
            SenderKind::Verified => &mut out.verified,
            SenderKind::Chat => &mut out.web,
        };
        *side.entry(value.clone()).or_insert(0) += 1;
    }
    out
}

/// One side's counts, each key read by `read` (refused as `unknown`), zero
/// counts left out.
fn side<T: Ord>(
    counts: &BTreeMap<String, u64>,
    unknown: Rule,
    read: impl Fn(&str) -> Option<T>,
) -> Result<BTreeMap<T, u64>, FugueError> {
    if counts.len() > MAX_COUNT_KEYS {
        return Err(FugueError::new("$", Rule::TooMany));
    }
    let mut out = BTreeMap::new();
    for (k, n) in counts {
        let value = read(k).ok_or_else(|| FugueError::new("$", unknown))?;
        if *n > 0 {
            out.insert(value, *n);
        }
    }
    Ok(out)
}

/// One side's counts, keeping only the keys `read` knows: a key it doesn't
/// is left out, not refused (FU-366). Still `too_many` over the key ceiling.
fn known_side<T: Ord>(
    counts: &BTreeMap<String, u64>,
    read: impl Fn(&str) -> Option<T>,
) -> Result<BTreeMap<T, u64>, FugueError> {
    if counts.len() > MAX_COUNT_KEYS {
        return Err(FugueError::new("$", Rule::TooMany));
    }
    Ok(counts
        .iter()
        .filter(|(_, n)| **n > 0)
        .filter_map(|(k, n)| read(k).map(|v| (v, *n)))
        .collect())
}

/// Reaction tallies from the shell's grouped counts (`{"useful": 3, …}` for
/// each side); an unknown Reaction is `unknown_reaction`.
pub fn reaction_tallies(
    verified: &BTreeMap<String, u64>,
    web: &BTreeMap<String, u64>,
) -> Result<Tallies<Reaction>, FugueError> {
    Ok(Tallies {
        verified: side(verified, Rule::UnknownReaction, Reaction::from_word)?,
        web: side(web, Rule::UnknownReaction, Reaction::from_word)?,
    })
}

/// A Poll's tallies from the shell's grouped counts; the Poll must be in the
/// Post (`unknown_poll`) and each choice in the Poll (`unknown_choice`).
pub fn poll_tallies(
    post: &Post,
    poll: &PollId,
    verified: &BTreeMap<String, u64>,
    web: &BTreeMap<String, u64>,
) -> Result<Tallies<ChoiceId>, FugueError> {
    let Some((_, choices)) = self::poll(post, poll.as_str()) else {
        return Err(FugueError::new("$", Rule::UnknownPoll));
    };
    let read = |s: &str| {
        choices
            .iter()
            .find(|c| c.id.as_str() == s)
            .map(|c| c.id.clone())
    };
    Ok(Tallies {
        verified: side(verified, Rule::UnknownChoice, read)?,
        web: side(web, Rule::UnknownChoice, read)?,
    })
}

/// The tallies a reader sees for the Poll `poll` of the served Post, from
/// the shell's grouped counts: votes cast on an earlier revision for a
/// choice this one no longer offers are left out, never refused (FU-366).
/// A Poll the Post doesn't have is `unknown_poll`, so a caller building a
/// whole Post leaves that Poll out; over the key ceiling it is `too_many`.
pub fn served_poll_tallies(
    post: &Post,
    poll: &str,
    verified: &BTreeMap<String, u64>,
    web: &BTreeMap<String, u64>,
) -> Result<Tallies<ChoiceId>, FugueError> {
    if verified.len() > MAX_COUNT_KEYS || web.len() > MAX_COUNT_KEYS {
        return Err(FugueError::new("$", Rule::TooMany));
    }
    let Some((_, choices)) = self::poll(post, poll) else {
        return Err(FugueError::new("$", Rule::UnknownPoll));
    };
    let read = |s: &str| {
        choices
            .iter()
            .find(|c| c.id.as_str() == s)
            .map(|c| c.id.clone())
    };
    Ok(Tallies {
        verified: known_side(verified, read)?,
        web: known_side(web, read)?,
    })
}
