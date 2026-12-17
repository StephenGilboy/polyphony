//! Limits on any input's structure. Field caps and the byte caps derived
//! from them arrive with the Lesson shape (REP-0001 PR 2).

/// The deepest nesting of `[` and `{` in any input. A Proposal is an object
/// holding lists of objects (Evidence, Supersede links), three levels deep.
pub const MAX_DEPTH: usize = 6;

/// The most problems reported for one input. Once reached, the last problem
/// is `too_many_problems` and later ones are dropped.
pub const MAX_PROBLEMS: usize = 64;

const _: () = assert!(MAX_DEPTH >= 4);
const _: () = assert!(MAX_PROBLEMS >= 2);
