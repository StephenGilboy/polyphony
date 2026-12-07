//! Shape limits (D-06). Stub: the byte caps are not derived yet.

/// The most Criteria in a Rubric.
pub const MAX_CRITERIA: usize = 32;
/// The most Must-haves in a Rubric.
pub const MAX_MUST_HAVES: usize = 32;
/// The most Options ranked together.
pub const MAX_OPTIONS: usize = 200;
/// The most numbers one Option holds.
pub const MAX_NUMBERS: usize = 32;
/// The most Criterion scores one Option holds.
pub const MAX_SCORES: usize = 64;
/// The largest weight.
pub const MAX_WEIGHT: u8 = 100;
/// The largest Judged score.
pub const MAX_SCORE: u8 = 5;
/// The largest Points value.
pub const MAX_POINTS: u16 = 500;
/// The largest magnitude of a number.
pub const MAX_NUMBER: i64 = 1_000_000_000_000_000;
/// 2^53 − 1.
pub const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
/// The most characters in an id.
pub const MAX_ID_CHARS: usize = 32;
/// The most characters in a label or title.
pub const MAX_LABEL_CHARS: usize = 120;
/// The most characters in `five_means`.
pub const MAX_FIVE_MEANS_CHARS: usize = 200;
/// The most characters in Evidence.
pub const MAX_EVIDENCE_CHARS: usize = 300;
/// The most characters in a summary.
pub const MAX_SUMMARY_CHARS: usize = 1000;
/// The most characters in notes.
pub const MAX_NOTES_CHARS: usize = 2000;
/// The most bytes in a link.
pub const MAX_LINK_BYTES: usize = 2048;
/// The deepest nesting.
pub const MAX_DEPTH: usize = 8;
/// The most problems one check returns.
pub const MAX_PROBLEMS: usize = 64;
/// The most characters of a value an error echoes.
pub const MAX_SAMPLE_CHARS: usize = 64;
/// The most bytes in a Rubric's JSON (stub).
pub const MAX_RUBRIC_BYTES: usize = 0;
/// The most bytes in an Options list's JSON (stub).
pub const MAX_OPTIONS_BYTES: usize = 0;
/// The most bytes in a Board's JSON (stub).
pub const MAX_BOARD_BYTES: usize = 0;
