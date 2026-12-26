//! Limits (D-344, D-348): how long each text, how many of each list, how
//! deep any input. These are ceilings, the same for every Owner. Byte caps
//! are derived from the count and length limits (never typed in), so
//! anything built within the limits can always be read back; the `const`
//! assertions at the end check the arithmetic.

/// The deepest nesting of `[` and `{` in any input. A Proposal is an object
/// holding lists of objects (Evidence, Supersede links), three levels deep.
pub const MAX_DEPTH: usize = 6;
/// The most problems reported for one input. Once reached, the last problem
/// is `too_many_problems` and later ones are dropped.
pub const MAX_PROBLEMS: usize = 64;

/// A Lesson's Title (D-344).
pub const MAX_TITLE_CHARS: usize = 100;
/// A Lesson's What happened (D-344).
pub const MAX_WHAT_HAPPENED_CHARS: usize = 1_200;
/// A Lesson's What we learned (D-344).
pub const MAX_WHAT_WE_LEARNED_CHARS: usize = 800;
/// A Lesson's Applies when (D-344).
pub const MAX_APPLIES_WHEN_CHARS: usize = 300;
/// One described Evidence item: one sentence (D-344).
pub const MAX_DESCRIBED_CHARS: usize = 300;
/// The fewest Themes on a Lesson (D-344).
pub const MIN_THEMES: usize = 1;
/// The most Themes on a Lesson (D-344).
pub const MAX_THEMES: usize = 3;
/// The most Evidence items on a Lesson (D-344).
pub const MAX_EVIDENCE: usize = 5;
/// The most Lessons one Lesson supersedes.
pub const MAX_SUPERSEDES: usize = 5;
/// A Proposal's review note.
pub const MAX_REVIEW_NOTE_CHARS: usize = 600;
/// A client name shown beside a Sketch or a Proposal.
pub const MAX_CLIENT_NAME_CHARS: usize = 60;
/// A Sketch's text, in bytes of UTF-8 (D-348: 4 KiB).
pub const MAX_SKETCH_BYTES: usize = 4_096;
/// A Sketch's title.
pub const MAX_SKETCH_TITLE_CHARS: usize = 100;
/// A Shelf's name.
pub const MAX_SHELF_NAME_CHARS: usize = 40;
/// An Evidence link, in bytes.
pub const MAX_URL_BYTES: usize = 2_048;

/// Starting Themes, and security Themes, in config.
pub const MAX_VOCABULARY: usize = 64;
/// One Theme's name.
pub const MAX_THEME_CHARS: usize = 40;
/// The most words in a Theme the config doesn't name (D-401), so a Theme
/// can't be a list of search words.
pub const MAX_NEW_THEME_WORDS: usize = 3;
/// The most Themes in use one call takes (D-401): the Worker's query stops
/// there, most used first. Past it a rarely used Theme is left off the list.
pub const MAX_USED_THEMES: usize = 512;
/// The most close Themes, and the most other Proposals, named beside one new
/// Theme (D-401).
pub const MAX_CLOSE_THEMES: usize = 3;
/// The most Source labels in use one call takes (D-450), as
/// [`MAX_USED_THEMES`]. Past it a rarely used label reads as new.
pub const MAX_USED_LABELS: usize = 512;
/// The most close labels, and the most other Proposals, named beside a new
/// Source label (D-450).
pub const MAX_CLOSE_LABELS: usize = 3;
/// The most Evidence sites in use one call takes (D-451), as
/// [`MAX_USED_THEMES`]. Past it a rarely used site reads as new.
pub const MAX_USED_SITES: usize = 512;
/// The longest name of a new Evidence site: what fits with our words in its
/// box's title ([`MAX_FORM_TITLE_CHARS`], D-451).
pub const MAX_NEW_SITE_CHARS: usize = 48;
/// The most close sites named beside a new Evidence site (D-451).
pub const MAX_CLOSE_SITES: usize = 3;
/// The longest title of a form's field, Counterpoint's own cap (CTR-0010).
pub const MAX_FORM_TITLE_CHARS: usize = 80;
/// The longest description of a form's field, Counterpoint's own cap.
pub const MAX_FORM_DESCRIPTION_CHARS: usize = 300;
/// Source labels in config.
pub const MAX_SOURCE_LABELS: usize = 32;
/// One Source label.
pub const MAX_SOURCE_LABEL_CHARS: usize = 60;
/// The longest new Source label: what fits with our words in its box's title
/// ([`MAX_FORM_TITLE_CHARS`]).
pub const MAX_NEW_LABEL_CHARS: usize = 36;
/// Starting Evidence sites in config.
pub const MAX_EVIDENCE_HOSTS: usize = 64;
/// One host name, in bytes (DNS).
pub const MAX_HOST_BYTES: usize = 253;
/// Private terms the shareable net refuses (config).
pub const MAX_PRIVATE_TERMS: usize = 256;
/// One private term.
pub const MAX_PRIVATE_TERM_CHARS: usize = 80;
/// The content licence's name (config, D-104).
pub const MAX_LICENCE_CHARS: usize = 200;
/// The longest search, in characters: a Lesson's title.
pub const MAX_SEARCH_CHARS: usize = MAX_TITLE_CHARS;
/// The most words a search for close matches uses (FU-894): the first ones
/// that tell Lessons apart. Later ones are left out, not refused.
pub const MAX_CLOSE_WORDS: usize = 8;
/// Days a Sketch may stay unread before it expires (D-348, D-451).
pub const SKETCH_EXPIRY_DAYS: i64 = 180;
/// The most Proposals a caller may import at once. The Worker's own number is
/// lower (D-451); this one sizes the lists the binding takes.
pub const MAX_IMPORT_BATCH: usize = 50;
/// The most Proposals one Approval form holds: one, so the few lines a
/// client may show are about it alone (FU-895; D-345 allows up to ten).
pub const MAX_FORM_PROPOSALS: usize = 1;
/// The most likely duplicates shown beside one Proposal (REP-0005).
pub const MAX_LIKELY_DUPLICATES: usize = 3;
/// How much of two Lessons' telling words must be shared before one is
/// called a likely duplicate of the other, in percent of the shorter one's
/// words (FU-865). The one place to tune it: higher warns less and misses
/// more rewordings, lower warns more.
pub const LIKELY_DUPLICATE_PERCENT: usize = 40;
/// The most agents' Proposals one is compared with, the newest (D-465): as
/// many as may be open at once in all.
pub const MAX_AGENT_TEXTS: usize = 200;
/// The most agents' Proposals named as close to one import (D-465).
pub const MAX_CLOSE_AGENT_PROPOSALS: usize = 3;
/// The most Proposals the config may let agents have open: the 200 the Worker
/// keeps in all, less the 25 one import may hold, so that an import has room
/// whatever agents hand in (D-451).
pub const MAX_AGENT_OPEN_PROPOSALS: u32 = 175;
/// The most words from a Proposal's title one duplicate search uses.
pub const MAX_DUPLICATE_WORDS: usize = 8;

/// The most bytes one character of a JSON string can take: a character
/// outside the Basic Multilingual Plane written as an escaped surrogate
/// pair, `\uXXXX\uXXXX`.
const ESCAPED: usize = 12;
/// Quotes, a comma and room for a key, per item.
const ITEM: usize = 64;

/// The most bytes of a config input, derived from the limits above.
pub const MAX_CONFIG_BYTES: usize = 2 * MAX_VOCABULARY * (MAX_THEME_CHARS + ITEM)
    + MAX_SOURCE_LABELS * (MAX_SOURCE_LABEL_CHARS * ESCAPED + ITEM)
    + MAX_EVIDENCE_HOSTS * (MAX_HOST_BYTES + ITEM)
    + MAX_PRIVATE_TERMS * (MAX_PRIVATE_TERM_CHARS * ESCAPED + ITEM)
    + MAX_LICENCE_CHARS * ESCAPED
    + 16 * ITEM;

/// The most bytes of a Proposal, derived from the field limits.
pub const MAX_PROPOSAL_BYTES: usize = ESCAPED
    * (MAX_TITLE_CHARS
        + MAX_WHAT_HAPPENED_CHARS
        + MAX_WHAT_WE_LEARNED_CHARS
        + MAX_APPLIES_WHEN_CHARS
        + MAX_SOURCE_LABEL_CHARS
        + MAX_REVIEW_NOTE_CHARS
        + MAX_EVIDENCE * MAX_DESCRIBED_CHARS)
    + MAX_EVIDENCE * MAX_URL_BYTES
    + MAX_THEMES * (MAX_THEME_CHARS + ITEM)
    + (MAX_EVIDENCE + MAX_SUPERSEDES) * ITEM
    + 32 * ITEM;

/// The most bytes of a stored Record (REP-0002): a Proposal's text, which
/// [`MAX_PROPOSAL_BYTES`] bounds with every character escaped, plus the
/// Lesson's id, dates, hash and flags.
pub const MAX_RECORD_BYTES: usize = MAX_PROPOSAL_BYTES + 16 * ITEM;

/// The most bytes of a stored Proposal (REP-0002): the Proposal input's
/// bound plus its reference, date and client label.
pub const MAX_STORED_PROPOSAL_BYTES: usize =
    MAX_PROPOSAL_BYTES + MAX_CLIENT_NAME_CHARS * ESCAPED + 8 * ITEM;

/// The most bytes of what is left of a Proposal without its text.
pub const MAX_EMPTIED_PROPOSAL_BYTES: usize = 2 * ITEM;

/// The most bytes of a Sketch input, derived from the limits.
pub const MAX_SKETCH_INPUT_BYTES: usize = ESCAPED * (MAX_SKETCH_BYTES + MAX_SKETCH_TITLE_CHARS)
    + MAX_SHELF_NAME_CHARS
    + MAX_THEMES * (MAX_THEME_CHARS + ITEM)
    + 8 * ITEM;

/// The most bytes of a stored Sketch (REP-0002): the Sketch input's bound
/// plus its id, date and client label.
pub const MAX_STORED_SKETCH_BYTES: usize =
    MAX_SKETCH_INPUT_BYTES + MAX_CLIENT_NAME_CHARS * ESCAPED + 8 * ITEM;

const _: () = assert!(MAX_DEPTH >= 4);
const _: () = assert!(MAX_STORED_PROPOSAL_BYTES > MAX_PROPOSAL_BYTES);
const _: () = assert!(MAX_STORED_SKETCH_BYTES > MAX_SKETCH_INPUT_BYTES);
const _: () = assert!(MAX_SKETCH_INPUT_BYTES < 1 << 20);
const _: () = assert!(MAX_PROPOSAL_BYTES < 1 << 20);
const _: () = assert!(MAX_RECORD_BYTES > MAX_PROPOSAL_BYTES && MAX_RECORD_BYTES < 1 << 20);
const _: () = assert!(MAX_PROBLEMS >= 2);
const _: () = assert!(MIN_THEMES <= MAX_THEMES);
const _: () = assert!(MAX_SKETCH_BYTES >= 4 * MAX_SKETCH_TITLE_CHARS);
const _: () = assert!(MAX_CONFIG_BYTES < 1 << 20);
