//! Shape limits (D-06): how many Categories, Tags, Fields, options and Fit
//! hints, how long each text, how large each number. They are the same for
//! everyone and live in code; every rate threshold, flood level, Urgent cap and
//! Digest time is config, passed in ([`NotifyConfig`](crate::NotifyConfig),
//! [`PolicyConfig`](crate::PolicyConfig)), never a constant here.
//!
//! **These are ceilings, not targets.** They bound the work any one input can
//! cause. The byte caps are *derived* from the count and length limits (never
//! typed in), so that anything built within the limits can always be read
//! back. The `const` assertions at the end of this file check the arithmetic.

use crate::calendar::{Days, MINUTES_PER_DAY, Minutes};

/// The most Categories in a Vocabulary.
pub const MAX_CATEGORIES: usize = 16;
/// The most Tags in a Vocabulary.
pub const MAX_TAGS: usize = 64;
/// The most Fields on one Intake form.
pub const MAX_FIELDS: usize = 12;
/// The most options one choice or several-choices Field offers.
pub const MAX_OPTIONS: usize = 12;
/// The most Fit hints on one Category.
pub const MAX_HINTS: usize = 16;
/// The most Tags one Triage suggestion may name.
pub const MAX_SUGGESTED_TAGS: usize = 8;

/// The most characters in an id (Category, Tag, Field, option).
pub const MAX_ID_CHARS: usize = 32;
/// The most characters in a label (Category, Tag, Field, option).
pub const MAX_LABEL_CHARS: usize = 80;
/// The most characters in a Field's help text.
pub const MAX_HELP_CHARS: usize = 160;
/// The most characters in a Closing line.
pub const MAX_CLOSING_CHARS: usize = 200;
/// The most characters in a Message's request text.
pub const MAX_REQUEST_CHARS: usize = 4_000;
/// The most characters in a short text: a stated name, organisation or role,
/// or a short-text answer.
pub const MAX_SHORT_CHARS: usize = 200;
/// The most characters in a long-text answer.
pub const MAX_LONG_CHARS: usize = 2_000;
/// The most characters in a Triage suggestion's machine summary.
pub const MAX_SUMMARY_CHARS: usize = 280;
/// The most bytes in a link (a Link answer or a reply link).
pub const MAX_LINK_BYTES: usize = 512;
/// The most bytes in a reply email address (RFC 5321's path limit).
pub const MAX_EMAIL_BYTES: usize = 254;
/// The largest magnitude of a whole number or money amount, and of a Fit
/// hint's value.
pub const MAX_NUMBER: i64 = 1_000_000_000_000_000;
/// The most days ahead a date Fit hint may ask for (about ten years).
pub const MAX_HINT_DAYS: Days = Days(3_660);
/// The most a config count (flood threshold, release threshold, Urgent daily
/// cap) may be. A ceiling on the type, not a suggested value.
pub const MAX_CONFIG_COUNT: i64 = 1_000_000;
/// The longest a confirmation claim may live (one day). A ceiling on the
/// config value, not a suggested one.
pub const MAX_CLAIM_LIFETIME: Minutes = Minutes(1_440);

/// The most characters of the request text an Owner email shows.
pub const MAX_EMAIL_REQUEST_CHARS: usize = 1_500;
/// The most characters in an Owner email's body.
pub const MAX_EMAIL_BODY_CHARS: usize = 8_000;

/// The deepest nesting of `[` and `{` any input may have. The deepest legal
/// document is a Vocabulary, 6 levels: the root, `categories`, a Category,
/// its `form`, a Field, its `options`, one option (or `hints`, a hint, its
/// `options`). Deeper input is refused before it is parsed.
pub const MAX_DEPTH: usize = 8;
/// The most problems one check returns; the last is then
/// `too_many_problems`.
pub const MAX_PROBLEMS: usize = 64;
/// The most characters of an offending value an error echoes.
pub const MAX_SAMPLE_CHARS: usize = counterpoint::MAX_ECHO_CHARS;

// ---------------------------------------------------------------- byte caps
//
// Worst-case sizes as serde_json writes them (compact): 4 bytes per character
// (refused characters exclude every control character but `\n`, written as 2
// bytes), every key with its quotes, colon and comma, every bracket, and 20
// bytes per integer. Input with `\uXXXX` escapes or extra whitespace can be
// larger and is then refused as `too_large`.

const INT: usize = 20;
const BOOL: usize = 5;
const WORD: usize = 2 + 32;

const fn text(chars: usize) -> usize {
    2 + 4 * chars
}

const ID: usize = 2 + MAX_ID_CHARS;
/// A Message key for one part of a money range: `<id>.currency`.
const MONEY_KEY: usize = MAX_ID_CHARS + ".currency".len();

const fn field(key_len: usize, value: usize) -> usize {
    key_len + 4 + value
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

const OPTION: usize = object(field(2, ID) + field(5, text(MAX_LABEL_CHARS)));
const FIELD: usize = object(
    field(2, ID)
        + field(5, text(MAX_LABEL_CHARS))
        + field(4, text(MAX_HELP_CHARS))
        + field(8, BOOL)
        + field(4, WORD)
        + field(3, INT)
        + field(3, INT)
        + field(7, array(MAX_OPTIONS, OPTION))
        + field(9, INT),
);
const HINT: usize = object(
    field(5, ID)
        + field(4, WORD)
        + field(5, INT)
        + field(8, WORD)
        + field(7, array(MAX_OPTIONS, ID))
        + field(6, ID)
        + field(4, INT)
        + field(3, ID)
        + field(7, WORD),
);
const CATEGORY: usize = object(
    field(2, ID)
        + field(5, text(MAX_LABEL_CHARS))
        + field(18, WORD)
        + field(7, text(MAX_CLOSING_CHARS))
        + field(4, array(MAX_FIELDS, FIELD))
        + field(5, array(MAX_HINTS, HINT)),
);
const TAG: usize = OPTION;

/// The most bytes in a Vocabulary's JSON, derived from the limits above.
pub const MAX_VOCABULARY_BYTES: usize =
    object(field(10, array(MAX_CATEGORIES, CATEGORY)) + field(4, array(MAX_TAGS, TAG)));

const ANSWER: usize = max(
    field(
        ID,
        max(
            text(max(MAX_LONG_CHARS, MAX_SHORT_CHARS)),
            max(array(MAX_OPTIONS, ID), 2 + MAX_LINK_BYTES),
        ),
    ),
    3 * field(2 + MONEY_KEY, max(INT, WORD)),
);

/// The most bytes in a Message's JSON (as sent, or as accepted through
/// elicitation), derived from the limits above.
pub const MAX_MESSAGE_BYTES: usize = object(
    field(8, ID)
        + field(7, text(MAX_REQUEST_CHARS))
        + 3 * field(12, text(MAX_SHORT_CHARS))
        + field(8, 2 + max(MAX_LINK_BYTES, MAX_EMAIL_BYTES))
        + MAX_FIELDS * ANSWER,
);

/// One Answer as a Stored Message writes it: `{"kind":..,"value":..}`, or a
/// money range's four keys.
const STORED_ANSWER: usize = object(
    field(4, WORD)
        + max(
            field(
                5,
                max(
                    text(max(MAX_LONG_CHARS, MAX_SHORT_CHARS)),
                    max(array(MAX_OPTIONS, ID), 2 + MAX_LINK_BYTES),
                ),
            ),
            2 * field(4, INT) + field(8, WORD),
        ),
);

/// A stated value as a Stored Message writes it: `{"stated":..}`.
const STATED: usize = object(field(6, text(MAX_SHORT_CHARS)));

/// The most bytes in a Stored Message (ANT-0002): the sender, the
/// confirmation and the Message in its canonical, nested form, derived from
/// the limits above. Larger than [`MAX_MESSAGE_BYTES`] (the `stated` and
/// `kind` wrappers).
pub const MAX_STORED_MESSAGE_BYTES: usize = object(
    field(12, WORD)
        + field(6, object(field(8, 2 + 43)))
        + field(
            7,
            object(
                field(8, ID)
                    + field(7, text(MAX_REQUEST_CHARS))
                    + 3 * field(12, STATED)
                    + field(
                        8,
                        object(field(8, 2 + max(MAX_LINK_BYTES, MAX_EMAIL_BYTES))),
                    )
                    + field(
                        7,
                        object(
                            field(13, 2 + 16)
                                + field(6, object(MAX_FIELDS * field(ID, STORED_ANSWER))),
                        ),
                    ),
            ),
        ),
);

/// A Priority cap as a Decision writes it: `{"by":..,"priority":..}`.
const CAP: usize = object(field(2, WORD) + field(8, WORD));
/// Each step a Decision gives, at its largest (`{"cap":..,"step":..}`).
const REASON: usize = object(field(3, CAP) + field(4, WORD) + field(3, WORD));
/// The most steps a Decision gives: untriaged, a Fit hint, a cap, the spam
/// flag.
const MAX_REASONS: usize = 4;
const STORED_SUGGESTION: usize = object(
    field(8, ID)
        + field(4, array(MAX_SUGGESTED_TAGS, ID))
        + field(8, WORD)
        + field(4, BOOL)
        + field(7, text(MAX_SUMMARY_CHARS)),
);
const STORED_TRIAGE: usize = max(
    object(field(5, WORD) + field(10, STORED_SUGGESTION)),
    object(field(8, 2) + field(5, WORD) + field(3, WORD)),
);
const DECISION: usize = object(
    field(8, WORD)
        + field(3, CAP)
        + field(4, array(MAX_TAGS, ID))
        + field(7, array(MAX_REASONS, REASON))
        + field(8, ID)
        + field(14, ID),
);

/// The most bytes in a Stored triage record (ANT-0002): the Message hash,
/// the Triage result without problems, the Fit hint result, the sender
/// facts, the policy and the Decision, derived from the limits above.
pub const MAX_STORED_TRIAGE_BYTES: usize = object(
    field(12, 2 + 64)
        + field(6, STORED_TRIAGE)
        + field(5, object(field(4, array(MAX_TAGS, ID)) + field(7, WORD)))
        + field(5, object(field(7, WORD) + field(8, WORD)))
        + field(6, object(field(14, WORD)))
        + field(8, DECISION),
);

/// What a Correction may set: a Priority, a Category and Tags.
const CORRECTION: usize = field(8, WORD) + field(8, ID) + field(4, array(MAX_TAGS, ID));

/// The most bytes in the change [`correct`](crate::correct) reads, derived
/// from the limits above.
pub const MAX_CHANGE_BYTES: usize = object(CORRECTION);

/// The most bytes in a Stored correction (ANT-0006): the Message hash and
/// what the Owner set, derived from the limits above.
pub const MAX_STORED_CORRECTION_BYTES: usize = object(field(12, 2 + 64) + CORRECTION);

/// The most bytes in a Triage suggestion's JSON, derived from the limits
/// above.
pub const MAX_SUGGESTION_BYTES: usize = object(
    field(8, ID)
        + field(4, array(MAX_SUGGESTED_TAGS, ID))
        + field(8, WORD)
        + field(4, BOOL)
        + field(7, text(MAX_SUMMARY_CHARS)),
);

/// The most bytes in a config document (policy or notification).
pub const MAX_CONFIG_BYTES: usize = object(4 * field(16, INT) + field(14, WORD));

/// The most bytes in a confirmation claim, derived from its fields.
pub const MAX_CLAIM_BYTES: usize = object(
    field(8, ID)
        + field(13, 2 + 16)
        + field(12, 2 + 64)
        + field(5, 2 + 32)
        + field(6, INT)
        + field(7, INT)
        + field(6, object(field(8, 2 + 43))),
);

// ------------------------------------------------------------ bound checks

const _: () = assert!(MAX_DEPTH >= 6);
const _: () = assert!(MAX_PROBLEMS >= 2);
const _: () = assert!(MAX_SHORT_CHARS <= MAX_LONG_CHARS);
const _: () = assert!(MAX_LONG_CHARS <= MAX_REQUEST_CHARS);
const _: () = assert!(MAX_NUMBER < (1_i64 << 53));
const _: () = assert!(MAX_SUGGESTED_TAGS <= MAX_TAGS);
const _: () = assert!(MAX_VOCABULARY_BYTES < 2 * 1024 * 1024);
const _: () = assert!(MAX_MESSAGE_BYTES < 256 * 1024);
const _: () = assert!(MAX_STORED_TRIAGE_BYTES >= MAX_SUGGESTION_BYTES + DECISION);
const _: () = assert!(MAX_STORED_TRIAGE_BYTES < 64 * 1024);
const _: () = assert!(MAX_STORED_CORRECTION_BYTES < 4 * 1024);
const _: () = assert!(MAX_STORED_MESSAGE_BYTES >= MAX_MESSAGE_BYTES + 3 * 12 + MAX_FIELDS * 16);
const _: () = assert!(MAX_STORED_MESSAGE_BYTES < 256 * 1024);
const _: () = assert!(MAX_EMAIL_REQUEST_CHARS < MAX_EMAIL_BODY_CHARS);
const _: () = assert!(MAX_CLAIM_LIFETIME.0 <= MINUTES_PER_DAY);
