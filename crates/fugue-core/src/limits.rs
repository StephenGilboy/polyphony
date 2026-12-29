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
/// The most unpublished records one Post index keeps. Records are never
/// dropped (a republished Post must not be new to the Feed), so this is a
/// ceiling on Posts ever unpublished, separate from [`MAX_INDEX_POSTS`].
pub const MAX_INDEX_UNPUBLISHED: usize = 10_000;
/// The most Pages one Page index lists (FUG-0014).
pub const MAX_INDEX_PAGES: usize = 1_000;
/// The most unpublished records one Page index keeps: like
/// [`MAX_INDEX_UNPUBLISHED`], never dropped, so a republished Page can't go
/// back a revision.
pub const MAX_INDEX_PAGES_UNPUBLISHED: usize = 1_000;
/// The most characters in a Slot's name (FUG-0014).
pub const MAX_SLOT_CHARS: usize = 16;
/// The largest Post index generation: 2^53 − 1, like [`MAX_REVISION`], so the
/// wasm binding and D1 read it exactly.
pub const MAX_GENERATION: i64 = (1 << 53) - 1;
/// The largest feed log sequence number: 2^53 − 1.
pub const MAX_SEQ: u64 = (1 << 53) - 1;
/// The latest time a [`UnixSeconds`](crate::UnixSeconds) may hold:
/// `9999-12-31T23:59:59Z`, the last second a [`Timestamp`](crate::Timestamp)
/// can write, so the two convert both ways without loss.
pub const MAX_UNIX_SECONDS: u64 = 253_402_300_799;

// ------------------------------------------------------------ readers' words

/// The ceiling on a Response's text; config chooses a length at or under it.
pub const MAX_RESPONSE_CHARS: usize = 4_000;
/// The ceiling on a display name; config chooses a length at or under it.
pub const MAX_DISPLAY_NAME_CHARS: usize = 80;
/// The ceiling on a featured Response's text; config chooses a length at or
/// under it.
pub const MAX_FEATURED_CHARS: usize = 2_000;
/// The most protected names config may list.
pub const MAX_PROTECTED_NAMES: usize = 16;
/// The most characters in one protected name, in config.
pub const MAX_PROTECTED_NAME_CHARS: usize = 120;
/// The shortest skeleton a protected name may have: a shorter one would
/// refuse a large share of ordinary names.
pub const MIN_PROTECTED_SKELETON: usize = 4;
/// The most characters in a sorter summary as the model writes it; it is cut
/// to [`MAX_SUMMARY_CHARS`] after cleaning.
pub const MAX_SORTER_SUMMARY_CHARS: usize = 1_000;
/// The most leading and trailing whitespace a model output may carry, for its
/// byte cap.
pub const MAX_MODEL_WHITESPACE: usize = 64;
/// The most Poll choices or Reactions a counts map may hold, for the shell's
/// grouped counts.
pub const MAX_COUNT_KEYS: usize = 16;

/// The ceiling on any count limit or cap in config (sender, IP and tally
/// limits, the stored and moderation caps, the mute and flood thresholds).
pub const MAX_CONFIG_COUNT: i64 = 1_000_000;
/// The ceiling on a retention period in days.
pub const MAX_RETENTION_DAYS: i64 = 3_650;
/// The ceiling on the duplicate-key window in hours.
pub const MAX_DUPLICATE_KEY_HOURS: i64 = 24 * 31;
/// The ceiling on the Feed page size.
pub const MAX_PAGE_SIZE: i64 = 100;
/// The ceiling on a Feed cursor's lifetime in seconds.
pub const MAX_CURSOR_LIFETIME_SECS: i64 = 366 * 24 * 3_600;
/// The ceiling on how far in the future a Feed cursor's issue time may be.
pub const MAX_CURSOR_FUTURE_SKEW_SECS: i64 = 3_600;
/// The ceiling on how far past now a draft's dates may be (`owner.date_skew_secs`).
pub const MAX_DATE_SKEW_SECS: i64 = 24 * 3_600;
/// The most earlier Feed cursor keys still accepted besides the current one.
pub const MAX_ACCEPTED_CURSOR_KEYS: usize = 8;
/// The most bytes in a signing key id (Counterpoint's `KeyId`).
pub const MAX_KEY_ID_BYTES: usize = 32;
/// The most characters in a reader's search words: a summary's length.
pub const MAX_SEARCH_CHARS: usize = MAX_SUMMARY_CHARS;
/// The most words in one search: as many as a Post's Tags.
pub const MAX_SEARCH_WORDS: usize = MAX_TAGS;
/// The most bytes of a Post's or Note's plain text in the full-text index:
/// 1 MiB, half of D1's 2 MB row size, so a row with its key columns always
/// fits. A longer Post is indexed by its first 1 MiB of words.
pub const MAX_SEARCH_TEXT_BYTES: usize = 1 << 20;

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
const PROMPT_BLOCK: usize =
    object(field("kind", KIND) + field("id", ID) + field("question", text(MAX_QUESTION_CHARS)));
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

/// The most bytes of one Panel Block's JSON in a Page (FUG-0014): its kind
/// word, the Panel kind's name and its arguments. Counterpoint bounds every
/// argument far below this; a Page is refused by its whole cap first.
const PANEL_BLOCK: usize = 4 * 1024;

/// The most bytes in a Page document's JSON (FUG-0014), derived from the
/// limits above: a Post without summary and Tags, each Block either one of
/// the Post's or a Panel Block.
pub const MAX_PAGE_BYTES: usize = object(
    field("slug", SLUG)
        + field("title", text(MAX_TITLE_CHARS))
        + field("published", TIMESTAMP)
        + field("updated", TIMESTAMP)
        + field("revision", INT)
        + field("blocks", array(MAX_BLOCKS, max(BLOCK, PANEL_BLOCK))),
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

/// The most bytes in a Post index's JSON, derived from the limits above:
/// `generation`, every listed entry with its feed revision, feed time and
/// mark, and every unpublished record with its mark.
pub const MAX_INDEX_BYTES: usize = object(
    field("environment", 2 + 10)
        + field("generation", INT)
        + field(
            "posts",
            array(
                MAX_INDEX_POSTS,
                object(
                    field("slug", SLUG)
                        + field("version", HASH)
                        + field("revision", INT)
                        + field("feed_revision", INT)
                        + field("feed_at", TIMESTAMP)
                        + field("discoverable", 5),
                ),
            ),
        )
        + field(
            "unpublished",
            array(
                MAX_INDEX_UNPUBLISHED,
                object(
                    field("slug", SLUG)
                        + field("revision", INT)
                        + field("feed_revision", INT)
                        + field("feed_at", TIMESTAMP)
                        + field("discoverable", 5),
                ),
            ),
        ),
);

/// The most bytes in a Page index's JSON (FUG-0014), derived from the
/// limits above: `generation`, every listed Page with its Slot, and every
/// unpublished record.
pub const MAX_PAGE_INDEX_BYTES: usize = object(
    field("environment", 2 + 10)
        + field("generation", INT)
        + field(
            "pages",
            array(
                MAX_INDEX_PAGES,
                object(
                    field("slug", SLUG)
                        + field("version", HASH)
                        + field("revision", INT)
                        + field("slot", 2 + MAX_SLOT_CHARS),
                ),
            ),
        )
        + field(
            "unpublished",
            array(
                MAX_INDEX_PAGES_UNPUBLISHED,
                object(field("slug", SLUG) + field("revision", INT)),
            ),
        ),
);

const RESPONSE_KIND: usize = 2 + 10;

/// The most bytes in a Response's JSON, derived from the limits above.
pub const MAX_RESPONSE_BYTES: usize = object(
    field("post", SLUG)
        + field("prompt", ID)
        + field("kind", RESPONSE_KIND)
        + field("text", text(MAX_RESPONSE_CHARS))
        + field("display_name", text(MAX_DISPLAY_NAME_CHARS))
        + field("feature_consent", 5),
);

/// The most bytes in a stored Response row passed to featuring, derived from
/// the limits above.
pub const MAX_FEATURED_ROW_BYTES: usize = object(
    field("disposition", 2 + 9)
        + field("consent", 2 + 16)
        + field("kind", RESPONSE_KIND)
        + field("text", text(MAX_RESPONSE_CHARS))
        + field("display_name", text(MAX_DISPLAY_NAME_CHARS)),
);

/// The most bytes in a Reaction's or Vote's JSON.
pub const MAX_TALLY_BYTES: usize =
    object(field("poll", ID) + field("choice", ID)) + object(field("reaction", 2 + 11));

/// The most bytes in the safety classifier's output: the larger of the
/// object form and the string form with all 14 codes, plus whitespace.
pub const MAX_SAFETY_BYTES: usize = max(
    object(field("safe", 5) + field("categories", array(14, 2 + 3))),
    2 + 2 * (6 + 1) + 14 * 6,
) + MAX_MODEL_WHITESPACE;

/// The most bytes in the sorter's output, derived from the limits above.
pub const MAX_SORTER_BYTES: usize = object(
    field("spam", INT)
        + field("on_topic", INT)
        + field("constructive", INT)
        + field("summary", text(MAX_SORTER_SUMMARY_CHARS))
        + field("harassment", 5),
) + MAX_MODEL_WHITESPACE;

/// The most bytes in a Feed cursor's binary form: version, environment, key
/// id (length-prefixed), `low`, the drain flag with `upper` and `high`,
/// `issued` and the 32-byte tag.
pub const MAX_CURSOR_BYTES: usize = 1 + 1 + 1 + MAX_KEY_ID_BYTES + 8 + 1 + 8 + 8 + 8 + 32;
/// The most characters in a Feed cursor: its binary form in unpadded
/// base64url. Longer input is refused before it is decoded.
pub const MAX_CURSOR_CHARS: usize = MAX_CURSOR_BYTES.div_ceil(3) * 4;

/// The most bytes in a Fugue config's JSON, derived from the limits above.
pub const MAX_CONFIG_BYTES: usize = object(
    field("notes", object(field("note_max_chars", INT)))
        + field(
            "readers",
            object(
                field("response_max_chars", INT)
                    + field("display_name_max_chars", INT)
                    + field("featured_max_chars", INT)
                    + field(
                        "protected_names",
                        array(MAX_PROTECTED_NAMES, text(MAX_PROTECTED_NAME_CHARS)),
                    )
                    + field("chat_subject", 2 + 43),
            ),
        )
        + field(
            "limits",
            object(
                field("post_per_hour", INT)
                    + field("post_per_day", INT)
                    + field("total_per_hour", INT)
                    + field("total_per_day", INT)
                    + field("ip_per_hour", INT)
                    + field("ip_per_day", INT)
                    + field("tally_per_hour", INT)
                    + field("daily_stored_cap", INT),
            ),
        )
        + field(
            "moderation",
            object(
                field("drop_set", array(14, 2 + 3))
                    + field("spam_drop_at", INT)
                    + field("spam_collect_below", INT)
                    + field("on_topic_min", INT)
                    + field("constructive_min", INT)
                    + field("mute_after_drops", INT)
                    + field("daily_call_cap", INT)
                    + field("sorter_harassment_drops", 5),
            ),
        )
        + field(
            "flood",
            object(field("flood_on", INT) + field("flood_off", INT)),
        )
        + field(
            "feed",
            object(
                field("page_size", INT)
                    + field("cursor_lifetime_secs", INT)
                    + field("cursor_future_skew_secs", INT)
                    + field("push_edits_default", 5),
            ),
        )
        + field(
            "owner",
            object(field("subject", 2 + 43) + field("date_skew_secs", INT)),
        )
        + field(
            "retention",
            object(
                field("held_days", INT)
                    + field("collected_days", INT)
                    + field("handled_days", INT)
                    + field("duplicate_key_hours", INT)
                    + field("drop_count_days", INT),
            ),
        )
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
const _: () = assert!(MAX_PAGE_BYTES <= MAX_POST_BYTES);
const _: () = assert!(MAX_INDEX_BYTES < 32 * 1024 * 1024);
const _: () = assert!(MAX_PAGE_INDEX_BYTES < MAX_INDEX_BYTES);
const _: () = assert!(MAX_SLOT_CHARS <= MAX_SLUG_CHARS);
const _: () = assert!(MAX_CONFIG_BYTES < 64 * 1024);
const _: () = assert!(MAX_GENERATION < (1 << 53));
const _: () = assert!(MAX_SEQ < (1 << 53));
const _: () = assert!(MAX_FEATURED_CHARS <= MAX_RESPONSE_CHARS);
const _: () = assert!(MAX_SUMMARY_CHARS <= MAX_SORTER_SUMMARY_CHARS);
const _: () = assert!(MIN_PROTECTED_SKELETON >= 2);
const _: () = assert!(MAX_RESPONSE_BYTES < 64 * 1024);
const _: () = assert!(MAX_CURSOR_CHARS < 256);
