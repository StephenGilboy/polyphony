//! Why an input was refused: a path, a rule and maybe a short sample.

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::limits::{MAX_ID_CHARS, MAX_SAMPLE_CHARS};

/// One problem with an input: where it is (`path`), which rule it breaks
/// (`rule`) and, for most scalar values, the first [`MAX_SAMPLE_CHARS`]
/// characters of the offending value (`sample`).
///
/// A sample is escaped to printable ASCII (`\"`, `\\` and `\uXXXX` for
/// everything else), so a newline, a bidi override or a terminal escape in the
/// input can't reach a log or a model as itself. There is no sample for
/// structure problems.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, thiserror::Error)]
#[error("{rule} at {path}{}", display_sample(sample.as_deref()))]
pub struct FugueError {
    /// Where the problem is, as a JSON path from `$`, e.g.
    /// `$.blocks[2].choices[0].label`. Keys that aren't ids are written
    /// `["…"]`, escaped and cut to 64 characters.
    pub path: String,
    /// The rule that was broken.
    pub rule: Rule,
    /// The first characters of the offending value, escaped.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample: Option<String>,
    /// For a refusal a reader sees: a fixed sentence saying what to change.
    /// Never holds any part of the input.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

fn display_sample(sample: Option<&str>) -> String {
    sample.map(|s| format!(": \"{s}\"")).unwrap_or_default()
}

impl FugueError {
    /// A problem with no sample.
    pub(crate) fn new(path: impl Into<String>, rule: Rule) -> Self {
        Self {
            path: path.into(),
            rule,
            sample: None,
            hint: None,
        }
    }

    /// A refusal a reader sees: no sample (nothing of their words is echoed
    /// or logged, D-118) and the rule's fixed hint, if it has one.
    pub(crate) fn for_reader(self) -> Self {
        Self {
            sample: None,
            hint: self.rule.reader_hint().map(str::to_owned),
            ..self
        }
    }

    /// A problem echoing the first characters of `value`, escaped.
    pub(crate) fn with_sample(path: impl Into<String>, rule: Rule, value: &str) -> Self {
        Self {
            path: path.into(),
            rule,
            sample: Some(escape(value)),
            hint: None,
        }
    }
}

/// Which rule an input broke.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum Rule {
    /// The input is longer than its byte cap.
    TooLarge,
    /// The input is not valid UTF-8.
    InvalidUtf8,
    /// The input is nested deeper than `MAX_DEPTH`, or a Text's inline nesting is deeper than `MAX_INLINE_DEPTH`.
    TooDeep,
    /// The input is not JSON. The sample gives the line and column only.
    MalformedJson,
    /// An object has the same key twice.
    DuplicateKey,
    /// A `__proto__`, `constructor` or `prototype` key.
    ReservedKey,
    /// A field this object doesn't have.
    UnknownField,
    /// A field this object needs is absent.
    MissingField,
    /// A value of the wrong JSON type, or a word outside its fixed set.
    WrongType,
    /// A number with a fraction or exponent, or past the integer range.
    NotAnInteger,
    /// A whole number outside its range.
    OutOfRange,
    /// A list longer than its limit; its items aren't checked.
    TooMany,
    /// A list shorter than its minimum.
    TooFew,
    /// A text longer than its limit.
    TooLong,
    /// An empty text, heading, link text or code span.
    Empty,
    /// A text holding a refused character (Counterpoint's table), or a line break or tab where none is allowed.
    RefusedCharacter,
    /// An id, slug or code language that is not in its one canonical form.
    InvalidId,
    /// A time that is not a real UTC `YYYY-MM-DDTHH:MM:SSZ` from 1970 on.
    InvalidTimestamp,
    /// A content hash that is not 64 lower-case hex characters.
    InvalidHash,
    /// A link that is not an allowed `https` URL.
    InvalidLink,
    /// The same id twice where ids must be unique.
    DuplicateId,
    /// Two Poll choices whose labels are equal after the fold.
    DuplicateLabel,
    /// Text holding an email address (D-51).
    EmailAddress,
    /// Text holding a phone number (D-51).
    PhoneNumber,
    /// Text holding an HTML tag, comment, declaration or character reference outside Code. Refused, never escaped and kept (B16).
    RawHtml,
    /// Text or a link holding a `javascript:`, `vbscript:` or `data:` scheme outside Code.
    ScriptLink,
    /// A line starting with `>`: block quotes are not in the subset.
    BlockQuote,
    /// A line starting with a code fence: use a Code Block.
    CodeFence,
    /// A line indented by four or more spaces outside a list item: use a Code Block.
    IndentedCode,
    /// A line of `-`, `*` or `_` only: thematic breaks are not in the subset.
    ThematicBreak,
    /// A line of `=` or one or two `-` only: write headings with `##`.
    SetextHeading,
    /// A `[label]: …` line: reference links are not in the subset.
    ReferenceDefinition,
    /// A `[^label]` footnote: footnotes are not in the subset.
    Footnote,
    /// A heading of level 1, 5 or more: only `##`, `###` and `####`.
    HeadingLevel,
    /// An indented list marker: lists have one level.
    NestedList,
    /// A run of three or more `*` or `_`, two runs of different marks touching, or emphasis inside emphasis (strong inside strong).
    AmbiguousEmphasis,
    /// An emphasis mark with no closer in the same block, or two emphases crossing.
    UnclosedEmphasis,
    /// A link destination with no closing `)`.
    UnclosedLink,
    /// A link with a title after its URL.
    LinkTitle,
    /// An image (`![…](…)`): images are not in v1 (FU-175).
    ImageNotSupported,
    /// A code span whose content starts or ends with a backtick.
    CodeSpanBacktick,
    /// A Post's `updated` time is before its `published` time.
    UpdatedBeforePublished,
    /// A Note with anything but exactly one Text Block.
    NoteOneTextBlock,
    /// A Post index signed for another environment.
    WrongEnvironment,
    /// A Post the Post index doesn't list.
    NotListed,
    /// A publish or unpublish whose `replaces` is not the current index's
    /// generation (0 for none): someone else published since the Owner read.
    ReplacesStale,
    /// A Post version whose SHA-256 is not the one the Post index lists.
    HashMismatch,
    /// A Post version whose slug is not the one the Post index lists.
    SlugMismatch,
    /// A Post version whose revision is not the one the Post index lists.
    RevisionMismatch,
    /// A heading more than one level deeper than the one before it; a Post's
    /// or Note's first heading is level 2, under the page's title (D-121).
    HeadingSkipped,
    /// Link text that is a bare URL or says only "here", "link", "read more"
    /// or the like, which tells a screen-reader user nothing (D-121).
    VagueLinkText,
    /// Text holding `&` followed by one of HTML's legacy entity names (`&lt`, `&copy`, …), which browsers decode even without `;` (FU-214).
    LegacyEntity,
    /// A display name holding a link or link-like token.
    LinkInName,
    /// A display name that equals, holds or resembles a protected name or "a reader".
    ImpersonatesProtectedName,
    /// A Response naming a Post other than the one it was sent to.
    OtherPost,
    /// A Response naming a Prompt its Post doesn't have.
    UnknownPrompt,
    /// A Reaction outside the closed set.
    UnknownReaction,
    /// A Vote naming a Poll its Post doesn't have.
    UnknownPoll,
    /// A Vote naming a choice its Poll doesn't have.
    UnknownChoice,
    /// The chat Subject without a chat session and IP hash, or a chat session or IP hash with another Subject.
    SenderMismatch,
    /// A confirmation that doesn't fit the sender: a chat sender's must be the chat send card, a verified sender's never is.
    ConfirmationMismatch,
    /// A Dropped Response can't be featured.
    Dropped,
    /// A Response whose sender didn't consent to featuring.
    NoConsent,
    /// A featuring consent no person confirmed.
    ConsentUnconfirmed,
    /// A Response with nothing left to show once links are removed.
    NothingLeft,
    /// A drop set without all of S1, S2, S3 and S10 (D-114, D-131).
    DropFloorMissing,
    /// A drop set holding S11, self-harm, which is always Held (D-131).
    SelfHarmInDropSet,
    /// Config with no protected names.
    NoProtectedNames,
    /// A protected name whose skeleton is shorter than `MIN_PROTECTED_SKELETON`.
    ProtectedNameTooShort,
    /// A flood off threshold above the on threshold.
    FloodThresholdsCrossed,
    /// A spam collect ceiling above the spam drop level.
    CollectAboveDrop,
    /// A Post index entry whose feed revision is 0 or after its revision.
    FeedRevisionAhead,
    /// A feed time outside the version's published and updated times, or, at the version's own revision, neither of them.
    FeedTimeMismatch,
    /// A Post version whose revision is lower than the last signed index's.
    RevisionWentBack,
    /// The Post index's generation is at its ceiling.
    GenerationExhausted,
    /// The shell's fault: a feed entry from a newer Post index than the one passed. Reload the index and retry.
    StaleIndex,
    /// The shell's fault: a Post index at or after a feed entry's generation that can't account for it.
    IndexWentBack,
    /// The shell's fault: the feed log's last time is after now (clock skew). Retry later.
    FeedTailAfterNow,
    /// The shell's fault: the same feed item twice in one append.
    DuplicateCandidate,
    /// The shell's fault: fetched feed entries not strictly newest first, by seq and by feed time.
    FeedUnsorted,
    /// The shell's fault: a fetched feed entry outside the query's range, or more entries than asked for.
    FeedOutOfRange,
    /// The shell's fault: IP counts missing for a chat sender, or given for a verified one.
    CountsMismatch,
    /// A signed Post index that isn't `fugue-post-index-v1.<kid>.<payload>.<sig>` in canonical unpadded base64url.
    MalformedEnvelope,
    /// A signed Post index under a key id the verifying keys don't hold.
    UnknownKey,
    /// A signed Post index whose signature doesn't verify.
    BadSignature,
    /// A verifying key that isn't a canonical, torsion-free Ed25519 point of large order.
    WeakKey,
    /// The shell's fault: a page's Post version, or a search hit's, wasn't passed with it.
    MissingVersion,
    /// The shell's fault: search sync rows not in key order after the window's start, or more than a batch of them.
    SyncOutOfOrder,
    /// There were more problems than `MAX_PROBLEMS`.
    TooManyProblems,
    /// A credential shape: a token, a private key block, a JWK private
    /// member or an AWS access key id (FUG-0004).
    CredentialShape,
    /// 32 or more of `A-Za-z0-9_-` in a row: most bearer secrets, and also
    /// hashes and long names (FUG-0004). In a link URL, a random-looking
    /// token or the value of a credential-named parameter (FU-790).
    LongOpaqueRun,
    /// The run's own credential (the index signing key) (FUG-0004).
    RunCredential,
    /// A published or updated time later than now plus the configured skew
    /// (FUG-0004).
    DateInFuture,
    /// A `synthetic-` slug in production (FUG-0004).
    SyntheticSlug,
    /// Stored bytes that aren't the Post's canonical document (FUG-0004).
    NotCanonical,
    /// A Poll or Prompt Block on a Page (D-393): they belong to Posts.
    InteractiveOnPage,
    /// A Panel Block whose kind isn't in Counterpoint's closed list (D-382).
    UnknownPanelKind,
    /// A page source kind as a Panel Block (D-393): Pages never nest.
    PanelSource,
}

impl Rule {
    /// The rule's name, as it is serialised.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TooLarge => "too_large",
            Self::InvalidUtf8 => "invalid_utf8",
            Self::TooDeep => "too_deep",
            Self::MalformedJson => "malformed_json",
            Self::DuplicateKey => "duplicate_key",
            Self::ReservedKey => "reserved_key",
            Self::UnknownField => "unknown_field",
            Self::MissingField => "missing_field",
            Self::WrongType => "wrong_type",
            Self::NotAnInteger => "not_an_integer",
            Self::OutOfRange => "out_of_range",
            Self::TooMany => "too_many",
            Self::TooFew => "too_few",
            Self::TooLong => "too_long",
            Self::Empty => "empty",
            Self::RefusedCharacter => "refused_character",
            Self::InvalidId => "invalid_id",
            Self::InvalidTimestamp => "invalid_timestamp",
            Self::InvalidHash => "invalid_hash",
            Self::InvalidLink => "invalid_link",
            Self::DuplicateId => "duplicate_id",
            Self::DuplicateLabel => "duplicate_label",
            Self::EmailAddress => "email_address",
            Self::PhoneNumber => "phone_number",
            Self::RawHtml => "raw_html",
            Self::ScriptLink => "script_link",
            Self::BlockQuote => "block_quote",
            Self::CodeFence => "code_fence",
            Self::IndentedCode => "indented_code",
            Self::ThematicBreak => "thematic_break",
            Self::SetextHeading => "setext_heading",
            Self::ReferenceDefinition => "reference_definition",
            Self::Footnote => "footnote",
            Self::HeadingLevel => "heading_level",
            Self::NestedList => "nested_list",
            Self::AmbiguousEmphasis => "ambiguous_emphasis",
            Self::UnclosedEmphasis => "unclosed_emphasis",
            Self::UnclosedLink => "unclosed_link",
            Self::LinkTitle => "link_title",
            Self::ImageNotSupported => "image_not_supported",
            Self::CodeSpanBacktick => "code_span_backtick",
            Self::UpdatedBeforePublished => "updated_before_published",
            Self::NoteOneTextBlock => "note_one_text_block",
            Self::WrongEnvironment => "wrong_environment",
            Self::NotListed => "not_listed",
            Self::ReplacesStale => "replaces_stale",
            Self::HashMismatch => "hash_mismatch",
            Self::SlugMismatch => "slug_mismatch",
            Self::RevisionMismatch => "revision_mismatch",
            Self::HeadingSkipped => "heading_skipped",
            Self::VagueLinkText => "vague_link_text",
            Self::LegacyEntity => "legacy_entity",
            Self::LinkInName => "link_in_name",
            Self::ImpersonatesProtectedName => "impersonates_protected_name",
            Self::OtherPost => "other_post",
            Self::UnknownPrompt => "unknown_prompt",
            Self::UnknownReaction => "unknown_reaction",
            Self::UnknownPoll => "unknown_poll",
            Self::UnknownChoice => "unknown_choice",
            Self::SenderMismatch => "sender_mismatch",
            Self::ConfirmationMismatch => "confirmation_mismatch",
            Self::Dropped => "dropped",
            Self::NoConsent => "no_consent",
            Self::ConsentUnconfirmed => "consent_unconfirmed",
            Self::NothingLeft => "nothing_left",
            Self::DropFloorMissing => "drop_floor_missing",
            Self::SelfHarmInDropSet => "self_harm_in_drop_set",
            Self::NoProtectedNames => "no_protected_names",
            Self::ProtectedNameTooShort => "protected_name_too_short",
            Self::FloodThresholdsCrossed => "flood_thresholds_crossed",
            Self::CollectAboveDrop => "collect_above_drop",
            Self::FeedRevisionAhead => "feed_revision_ahead",
            Self::FeedTimeMismatch => "feed_time_mismatch",
            Self::RevisionWentBack => "revision_went_back",
            Self::GenerationExhausted => "generation_exhausted",
            Self::StaleIndex => "stale_index",
            Self::IndexWentBack => "index_went_back",
            Self::FeedTailAfterNow => "feed_tail_after_now",
            Self::DuplicateCandidate => "duplicate_candidate",
            Self::FeedUnsorted => "feed_unsorted",
            Self::FeedOutOfRange => "feed_out_of_range",
            Self::CountsMismatch => "counts_mismatch",
            Self::MalformedEnvelope => "malformed_envelope",
            Self::UnknownKey => "unknown_key",
            Self::BadSignature => "bad_signature",
            Self::WeakKey => "weak_key",
            Self::MissingVersion => "missing_version",
            Self::SyncOutOfOrder => "sync_out_of_order",
            Self::TooManyProblems => "too_many_problems",
            Self::CredentialShape => "credential_shape",
            Self::LongOpaqueRun => "long_opaque_run",
            Self::RunCredential => "run_credential",
            Self::DateInFuture => "date_in_future",
            Self::SyntheticSlug => "synthetic_slug",
            Self::NotCanonical => "not_canonical",
            Self::InteractiveOnPage => "interactive_on_page",
            Self::UnknownPanelKind => "unknown_panel_kind",
            Self::PanelSource => "panel_source",
        }
    }

    /// The fixed sentence a reader sees with this rule: what to change. Only
    /// rules a reader can break have one.
    pub fn reader_hint(self) -> Option<&'static str> {
        crate::hints::reader_hint(self)
    }
}

impl fmt::Display for Rule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The first [`MAX_SAMPLE_CHARS`] characters of `s`, escaped to printable
/// ASCII: `"` and `\` with a backslash, every other character outside
/// U+0020..U+007E as `\uXXXX` (UTF-16, so the result reads back as a JSON
/// string body).
pub(crate) fn escape(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars().take(MAX_SAMPLE_CHARS) {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            ' '..='~' => out.push(c),
            _ => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
            }
        }
    }
    out
}

/// Whether `key` may be written in a path as `.key`: an id-shaped name.
fn is_plain_key(key: &str) -> bool {
    let b = key.as_bytes();
    match b.split_first() {
        Some((first, rest)) => {
            b.len() <= MAX_ID_CHARS
                && first.is_ascii_lowercase()
                && rest
                    .iter()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
        }
        None => false,
    }
}

/// The path of a field we name: `parent.name`.
pub(crate) fn field(parent: &str, name: &str) -> String {
    format!("{parent}.{name}")
}

/// The path of a list item: `parent[index]`.
pub(crate) fn index(parent: &str, i: usize) -> String {
    format!("{parent}[{i}]")
}

/// The path of a key that may be anything: `.key` when it is id-shaped,
/// otherwise `["…"]`, escaped and cut to 64 characters.
pub(crate) fn key(parent: &str, key: &str) -> String {
    if is_plain_key(key) {
        field(parent, key)
    } else {
        format!("{parent}[\"{}\"]", escape(key))
    }
}

/// Problems found so far, at most [`MAX_PROBLEMS`](crate::limits::MAX_PROBLEMS):
/// once full, the last is `too_many_problems` and later ones are dropped.
#[derive(Debug, Default)]
pub(crate) struct Problems {
    list: Vec<FugueError>,
    seen: usize,
}

impl Problems {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn push(&mut self, e: FugueError) {
        use crate::limits::MAX_PROBLEMS;
        self.seen += 1;
        if self.list.len() + 1 < MAX_PROBLEMS {
            self.list.push(e);
        } else if self.list.len() + 1 == MAX_PROBLEMS {
            self.list.push(FugueError::new("$", Rule::TooManyProblems));
        }
    }

    /// How many problems were pushed, including dropped ones.
    pub(crate) fn seen(&self) -> usize {
        self.seen
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.seen == 0
    }

    pub(crate) fn into_vec(self) -> Vec<FugueError> {
        self.list
    }
}
