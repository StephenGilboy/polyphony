//! Shape limits (D-06): how many Blocks, choices and Tags, how long each
//! text, how deep the inline nesting. They are the same for every Owner and
//! live in code; the Note length an Owner wants is config
//! ([`NotesConfig`](crate::NotesConfig)), at or under [`MAX_NOTE_CHARS`].
//!
//! **These are ceilings, not targets.** They bound the work any one input can
//! cause. The byte caps are *derived* from the count and length limits (never
//! typed in), so that anything built within the limits can always be read
//! back. The `const` assertions at the end of this file check the arithmetic.

/// The most Blocks in a Post.
pub const MAX_BLOCKS: usize = 200;
/// The most characters in a Text or Code Block's text (and a Quote's text).
pub const MAX_BLOCK_CHARS: usize = 20_000;
/// The deepest nesting of emphasis, strong emphasis and links inside a Text.
pub const MAX_INLINE_DEPTH: usize = 4;
/// The most items in one list.
pub const MAX_LIST_ITEMS: usize = 100;
/// The lowest heading level a Text may use (`##`); level 1 is the title's.
pub const MIN_HEADING_LEVEL: u8 = 2;
/// The highest heading level a Text may use (`####`).
pub const MAX_HEADING_LEVEL: u8 = 4;
/// The most bytes in a link URL.
pub const MAX_URL_BYTES: usize = 2_048;
/// The most Prompts and Polls, together, in one Post.
pub const MAX_INTERACTIVE_BLOCKS: usize = 16;
/// The fewest choices a Poll has (D-111).
pub const MIN_POLL_CHOICES: usize = 2;
/// The most choices a Poll has (D-111).
pub const MAX_POLL_CHOICES: usize = 6;
/// The most characters in a Poll choice's label.
pub const MAX_CHOICE_LABEL_CHARS: usize = 80;
/// The most characters in a Prompt's or Poll's question.
pub const MAX_QUESTION_CHARS: usize = 280;
/// The most characters in a Post title.
pub const MAX_TITLE_CHARS: usize = 120;
/// The most characters in a Post summary.
pub const MAX_SUMMARY_CHARS: usize = 300;
/// The most characters in a Quote's attribution.
pub const MAX_ATTRIBUTION_CHARS: usize = 200;
/// The most Tags on a Post.
pub const MAX_TAGS: usize = 16;
/// The most characters in a Post slug.
pub const MAX_SLUG_CHARS: usize = 64;
/// The most characters in a Prompt, Poll, choice or Tag id.
pub const MAX_ID_CHARS: usize = 32;
/// The most characters in a Code Block's language tag.
pub const MAX_LANGUAGE_CHARS: usize = 32;
/// The ceiling on a Note's length; config chooses a length at or under it.
pub const MAX_NOTE_CHARS: usize = 2_000;
/// The most Posts one Post index lists.
pub const MAX_INDEX_POSTS: usize = 10_000;
/// The largest Post revision: 2^53 − 1, so JavaScript reads it exactly.
pub const MAX_REVISION: i64 = (1 << 53) - 1;

/// The most characters in the licence's name, in config.
pub const MAX_LICENCE_NAME_CHARS: usize = 120;
/// The most characters in a frame sentence (the licence notice, the
/// licence-request pointer, `about`), in config.
pub const MAX_FRAME_TEXT_CHARS: usize = 400;

/// The deepest nesting of `[` and `{` any input may have. The deepest legal
/// document is a Post, 5 levels: the root, `blocks`, a Poll Block, its
/// `choices`, one choice. Deeper input is refused before it is parsed.
pub const MAX_DEPTH: usize = 8;
/// The most problems one check returns; the last is then
/// `too_many_problems`.
pub const MAX_PROBLEMS: usize = 64;
/// The most characters of an offending value an error echoes.
pub const MAX_SAMPLE_CHARS: usize = counterpoint::MAX_ECHO_CHARS;

// ---------------------------------------------------------------- byte caps
//
// Worst-case sizes as serde_json writes them (compact): 4 bytes per character
// (refused characters exclude every control character but `\n` and `\t`,
// written as 2 bytes; `"` and `\` are written as 2), every key with its
// quotes, colon and comma, every bracket, and 20 bytes per integer. Input
// written with `\uXXXX` escapes for non-ASCII text, or with a lot of extra
// whitespace, can be larger and is then refused as `too_large`.

const INT: usize = 20;
const TIMESTAMP: usize = 2 + 20;
const HASH: usize = 2 + 64;

const fn text(chars: usize) -> usize {
    2 + 4 * chars
}

const ID: usize = 2 + MAX_ID_CHARS;
const SLUG: usize = 2 + MAX_SLUG_CHARS;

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

const KIND: usize = 2 + 6;

const TEXT_BLOCK: usize = object(field("kind", KIND) + field("text", text(MAX_BLOCK_CHARS)));
const CODE_BLOCK: usize = object(
    field("kind", KIND)
        + field("language", 2 + MAX_LANGUAGE_CHARS)
        + field("text", text(MAX_BLOCK_CHARS)),
);
const QUOTE_BLOCK: usize = object(
    field("kind", KIND)
        + field("text", text(MAX_BLOCK_CHARS))
        + field("attribution", text(MAX_ATTRIBUTION_CHARS)),
);
const PROMPT_BLOCK: usize = object(
    field("kind", KIND) + field("id", ID) + field("question", text(MAX_QUESTION_CHARS)),
);
const CHOICE: usize = object(field("id", ID) + field("label", text(MAX_CHOICE_LABEL_CHARS)));
const POLL_BLOCK: usize = object(
    field("kind", KIND)
        + field("id", ID)
        + field("question", text(MAX_QUESTION_CHARS))
        + field("choices", array(MAX_POLL_CHOICES, CHOICE)),
);
const BLOCK: usize = max(
    max(TEXT_BLOCK, CODE_BLOCK),
    max(QUOTE_BLOCK, max(PROMPT_BLOCK, POLL_BLOCK)),
);

/// The most bytes in a Post document's JSON, derived from the limits above.
pub const MAX_POST_BYTES: usize = object(
    field("slug", SLUG)
        + field("title", text(MAX_TITLE_CHARS))
        + field("summary", text(MAX_SUMMARY_CHARS))
        + field("tags", array(MAX_TAGS, ID))
        + field("published", TIMESTAMP)
        + field("updated", TIMESTAMP)
        + field("revision", INT)
        + field("blocks", array(MAX_BLOCKS, BLOCK)),
);

/// The most bytes in a Note's JSON, derived from the limits above. A Note
/// holding more than one Block is refused by its shape, not by this cap.
pub const MAX_NOTE_BYTES: usize = object(
    field("published", TIMESTAMP)
        + field(
            "blocks",
            array(
                1,
                object(field("kind", KIND) + field("text", text(MAX_NOTE_CHARS))),
            ),
        ),
);

/// The most bytes in a Post index's JSON, derived from the limits above.
pub const MAX_INDEX_BYTES: usize = object(
    field("environment", 2 + 10)
        + field(
            "posts",
            array(
                MAX_INDEX_POSTS,
                object(field("slug", SLUG) + field("version", HASH) + field("revision", INT)),
            ),
        ),
);

/// The most bytes in a Fugue config's JSON, derived from the limits above.
pub const MAX_CONFIG_BYTES: usize = object(
    field("notes", object(field("note_max_chars", INT)))
        + field(
            "frame",
            object(
                field(
                    "licence",
                    object(
                        field("name", text(MAX_LICENCE_NAME_CHARS))
                            + field("url", 2 + MAX_URL_BYTES)
                            + field("notice", text(MAX_FRAME_TEXT_CHARS))
                            + field("requests", text(MAX_FRAME_TEXT_CHARS)),
                    ),
                ) + field("about", text(MAX_FRAME_TEXT_CHARS))
                    + field("source", 2 + MAX_URL_BYTES),
            ),
        ),
);

// ------------------------------------------------------------ bound checks

const _: () = assert!(MIN_POLL_CHOICES == 2 && MAX_POLL_CHOICES == 6);
const _: () = assert!(MIN_HEADING_LEVEL >= 2 && MIN_HEADING_LEVEL <= MAX_HEADING_LEVEL);
const _: () = assert!(MAX_NOTE_CHARS <= MAX_BLOCK_CHARS);
const _: () = assert!(MAX_INTERACTIVE_BLOCKS <= MAX_BLOCKS);
const _: () = assert!(MAX_REVISION < (1 << 53));
const _: () = assert!(MAX_DEPTH >= 5);
const _: () = assert!(MAX_PROBLEMS >= 2);
const _: () = assert!(MAX_NOTE_BYTES < MAX_POST_BYTES);
const _: () = assert!(MAX_POST_BYTES < 32 * 1024 * 1024);
const _: () = assert!(MAX_INDEX_BYTES < 32 * 1024 * 1024);
const _: () = assert!(MAX_CONFIG_BYTES < 64 * 1024);
