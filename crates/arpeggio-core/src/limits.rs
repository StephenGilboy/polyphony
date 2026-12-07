//! Shape limits (D-06): how many Criteria, Must-haves, Options, numbers and
//! scores, how long each text, how large each number. They are the same for
//! everyone, the Owner's Boards included.
//!
//! **These are ceilings, not targets.** They bound the work any one input can
//! cause and the size of every integer, so that nothing can overflow or run
//! away. The byte caps are *derived* from the count and length limits (never
//! typed in), so that anything built within the limits can always be read
//! back. They are large (about 0.1 MiB for a Rubric, 18 MiB for Options and
//! 20 MiB for a Board, dominated by `MAX_OPTIONS` × `MAX_SCORES` ×
//! `MAX_EVIDENCE_CHARS`), far above what a Tool argument may carry, and a
//! shell that stores or ships Boards measures them against its own memory and
//! storage. If a shell can't hold a Board at these limits, lower the dominant
//! limit here rather than add a second, shell-only limit.
//!
//! # Arithmetic bound
//!
//! - Σweight ≤ `MAX_CRITERIA` × `MAX_WEIGHT` = 3,200, so a Total's
//!   denominator 5 × Σweight ≤ 16,000.
//! - Points ≤ 500, so a Total's numerator ≤ 3,200 × 500 = 1,600,000.
//! - Comparing two Totals multiplies a numerator by a denominator:
//!   ≤ 1.6·10^6 × 1.6·10^4 = 2.56·10^10, far inside `u64` and below 2^53.
//! - Rounding for display computes 20 × numerator + denominator ≤ 3.2·10^7.
//! - A Numeric criterion computes 500 × (number − zero_at), with
//!   |number − zero_at| ≤ 2 × `MAX_NUMBER`, so ≤ 10^18: inside `i64`, and
//!   computed in `i128` anyway, clamped before it becomes Points.
//! - Every integer Arpeggio exports (numbers, Totals, revisions, places,
//!   counts) is at most 2^53 − 1, so JavaScript reads it exactly (RFC 8259 §6).
//!
//! The `const` assertions at the end of this file check each line at compile
//! time.

/// The most Criteria in a Rubric.
pub const MAX_CRITERIA: usize = 32;
/// The most Must-haves in a Rubric.
pub const MAX_MUST_HAVES: usize = 32;
/// The most Options ranked together, or on one Board.
pub const MAX_OPTIONS: usize = 200;
/// The most numbers one Option holds.
pub const MAX_NUMBERS: usize = 32;
/// The most Criterion scores one Option holds: one from each setter (agent,
/// person) for each Criterion.
pub const MAX_SCORES: usize = 2 * MAX_CRITERIA;

/// The largest weight.
pub const MAX_WEIGHT: u8 = 100;
/// The largest Judged score.
pub const MAX_SCORE: u8 = 5;
/// The largest Points value: 100 × `MAX_SCORE`.
pub const MAX_POINTS: u16 = 500;
/// The largest magnitude of a number (an Option's number, `zero_at`,
/// `five_at`, a Must-have's `value`).
pub const MAX_NUMBER: i64 = 1_000_000_000_000_000;
/// 2^53 − 1, the largest integer JavaScript holds exactly.
pub const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

/// The most characters in an id (Criterion, Must-have, Option, number name).
pub const MAX_ID_CHARS: usize = 32;
/// The most characters in a label (Criterion, Option) or a Board title.
pub const MAX_LABEL_CHARS: usize = 120;
/// The most characters in a Judged criterion's `five_means`.
pub const MAX_FIVE_MEANS_CHARS: usize = 200;
/// The most characters in a piece of Evidence.
pub const MAX_EVIDENCE_CHARS: usize = 300;
/// The most characters in a Board summary.
pub const MAX_SUMMARY_CHARS: usize = 1000;
/// The most characters in an Option's notes on a Board.
pub const MAX_NOTES_CHARS: usize = 2000;
/// The most bytes in a link.
pub const MAX_LINK_BYTES: usize = 2048;

/// The deepest nesting of `[` and `{` any input may have. The deepest legal
/// document is a Board, 5 levels: the root, `options`, an Option, its
/// `scores`, one score (Option fields and Must-have rules are flat, not
/// nested). Deeper input is refused before it is parsed.
pub const MAX_DEPTH: usize = 8;
/// The most problems one check returns; the last is then
/// `too_many_problems`.
pub const MAX_PROBLEMS: usize = 64;
/// The most characters of an offending value an error echoes.
pub const MAX_SAMPLE_CHARS: usize = counterpoint::MAX_ECHO_CHARS;

// ---------------------------------------------------------------- byte caps
//
// Worst-case sizes as serde_json writes them (compact): 4 bytes per character
// (refused characters exclude every control character but `\n`, which is
// written as 2 bytes, so no `\u00XX` escape appears; `"` and `\` are written
// as 2), every key with its quotes, colon and comma, every bracket, and 20
// bytes per integer. Input written with `\uXXXX` escapes for non-ASCII text,
// or with extra whitespace, can be larger and is then refused as `too_large`.

const INT: usize = 20;
const BOOL: usize = 5;

const fn text(chars: usize) -> usize {
    2 + 4 * chars
}

const ID: usize = 2 + MAX_ID_CHARS;

const fn field(key: &str, value: usize) -> usize {
    key.len() + 4 + value
}

const fn object(fields: usize) -> usize {
    2 + fields
}

const fn array(count: usize, each: usize) -> usize {
    2 + count * (each + 1)
}

const fn max(a: usize, b: usize) -> usize {
    if a > b { a } else { b }
}

const JUDGED: usize = object(
    field("kind", 8)
        + field("id", ID)
        + field("label", text(MAX_LABEL_CHARS))
        + field("weight", INT)
        + field("five_means", text(MAX_FIVE_MEANS_CHARS)),
);
const NUMERIC: usize = object(
    field("kind", 9)
        + field("id", ID)
        + field("label", text(MAX_LABEL_CHARS))
        + field("weight", INT)
        + field("number", ID)
        + field("zero_at", INT)
        + field("five_at", INT),
);
const MUST_HAVE: usize = object(
    field("id", ID)
        + field("kind", 11)
        + max(
            field("criterion", ID) + field("min", INT),
            field("number", ID) + field("value", INT),
        ),
);
const SCORE: usize = object(
    field("criterion", ID)
        + field("score", INT)
        + field("evidence", text(MAX_EVIDENCE_CHARS))
        + field("guess", BOOL)
        + field("set_by", 8),
);
const NUMBERS: usize = object(MAX_NUMBERS * (ID + 1 + INT + 1));
const OPTION: usize = object(
    field("id", ID)
        + field("label", text(MAX_LABEL_CHARS))
        + field("link", 2 + MAX_LINK_BYTES)
        + field("numbers", NUMBERS)
        + field("scores", array(MAX_SCORES, SCORE)),
);
const BOARD_OPTION: usize = OPTION + field("notes", text(MAX_NOTES_CHARS));

/// The most bytes in a Rubric's JSON, derived from the limits above.
pub const MAX_RUBRIC_BYTES: usize = object(
    field("criteria", array(MAX_CRITERIA, max(JUDGED, NUMERIC)))
        + field("must_haves", array(MAX_MUST_HAVES, MUST_HAVE)),
);
/// The most bytes in an Options list's JSON, derived from the limits above.
pub const MAX_OPTIONS_BYTES: usize = array(MAX_OPTIONS, OPTION);
/// The most bytes in a Board's JSON, derived from the limits above.
pub const MAX_BOARD_BYTES: usize = object(
    field("id", 34)
        + field("owner", 45)
        + field("title", text(MAX_LABEL_CHARS))
        + field("summary", text(MAX_SUMMARY_CHARS))
        + field("visibility", 9)
        + field("revision", INT)
        + field("rubric", MAX_RUBRIC_BYTES)
        + field("options", array(MAX_OPTIONS, BOARD_OPTION)),
);

// ------------------------------------------------------------ bound checks

const MAX_WEIGHT_SUM: u64 = MAX_CRITERIA as u64 * MAX_WEIGHT as u64;
const MAX_DENOMINATOR: u64 = 5 * MAX_WEIGHT_SUM;
const MAX_NUMERATOR: u64 = MAX_WEIGHT_SUM * MAX_POINTS as u64;

const _: () = assert!(MAX_POINTS == 100 * MAX_SCORE as u16);
const _: () = assert!(MAX_SCORES == 2 * MAX_CRITERIA);
const _: () = assert!(MAX_DENOMINATOR == 16_000);
const _: () = assert!(MAX_NUMERATOR == 1_600_000);
const _: () = assert!(MAX_NUMERATOR.checked_mul(MAX_DENOMINATOR).is_some());
const _: () = assert!(MAX_NUMERATOR * MAX_DENOMINATOR <= MAX_SAFE_INTEGER);
const _: () = assert!(20 * MAX_NUMERATOR + MAX_DENOMINATOR <= MAX_SAFE_INTEGER);
const _: () = assert!((MAX_NUMBER as i128) * 2 * (MAX_POINTS as i128) <= i64::MAX as i128);
const _: () = assert!(MAX_NUMBER as u64 <= MAX_SAFE_INTEGER);
const _: () = assert!(MAX_OPTIONS as u64 <= u32::MAX as u64);
const _: () = assert!((u32::MAX as u64) <= MAX_SAFE_INTEGER);
const _: () = assert!(MAX_DEPTH >= 5);
const _: () = assert!(MAX_PROBLEMS >= 2);
const _: () = assert!(MAX_RUBRIC_BYTES < MAX_BOARD_BYTES);
const _: () = assert!(MAX_BOARD_BYTES < 32 * 1024 * 1024);
