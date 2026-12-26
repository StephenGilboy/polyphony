//! Why an input was refused: a path and a rule, and nothing of the input.
//!
//! Unlike `fugue-core`'s error, there is no sample: a value the shareable or
//! injection net refuses is exactly what must not reach a log or a model.
//! Paths are built from names this crate passes in (field names it knows)
//! and positions, never from a key the caller wrote.

use schemars::JsonSchema;
use serde::Serialize;

/// One problem with an input: where it is and which rule it breaks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema, thiserror::Error)]
#[error("{rule} at {path}")]
pub struct RepertoireError {
    /// Where the problem is, as a JSON path from `$`, e.g.
    /// `$.evidence[1].link`. A key this crate doesn't know is written by its
    /// position in its object, `#3` (counted from 0), never by name.
    pub path: String,
    /// The rule that was broken.
    pub rule: Rule,
}

impl RepertoireError {
    pub(crate) fn new(path: impl Into<String>, rule: Rule) -> Self {
        Self {
            path: path.into(),
            rule,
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
    /// The input is not UTF-8.
    InvalidUtf8,
    /// The input nests deeper than [`MAX_DEPTH`](crate::limits::MAX_DEPTH).
    TooDeep,
    /// The input is not JSON.
    MalformedJson,
    /// A key that reaches a JavaScript prototype (`__proto__`, `constructor`,
    /// `prototype`).
    ReservedKey,
    /// The same key twice in one object.
    DuplicateKey,
    /// A refused character (Counterpoint's table) in a key or a string.
    RefusedCharacter,
    /// A field the shape doesn't have.
    UnknownField,
    /// A required field is missing.
    MissingField,
    /// A value of the wrong JSON type, or a word outside its set.
    WrongType,
    /// A list longer than its cap.
    TooMany,
    /// More problems than [`MAX_PROBLEMS`](crate::limits::MAX_PROBLEMS).
    TooManyProblems,
    /// Empty or only whitespace.
    Empty,
    /// Longer than its limit.
    TooLong,
    /// A list shorter than its minimum.
    TooFew,
    /// Anything tag-shaped: `<` then a letter, `/`, `!` or `?`.
    RawHtml,
    /// A fenced or indented code block, or a run of backticks.
    CodeBlock,
    /// An inline code span outside What we learned.
    InlineCode,
    /// An inline code span left open on its line.
    UnclosedCode,
    /// Markdown link or image syntax.
    MarkdownLink,
    /// A heading, quote or table row at a line start.
    MarkdownBlock,
    /// Not an id's canonical spelling.
    InvalidId,
    /// Not lowercase letters, digits and `-`.
    NotASlug,
    /// Not a lowercase host name.
    NotAHost,
    /// Not a new Source label's shape: plain letters, digits, single spaces
    /// and `. - & '`, with a letter or digit at both ends, and no `www.`.
    LabelShape,
    /// The same entry twice in one list.
    DuplicateEntry,
    /// A synthetic fixture where it would be deployed.
    SyntheticInDeployed,
    /// Not `public`, `owner`, `group:G-…` or `person:G-…`.
    InvalidAudience,
    /// Not a `YYYY-MM` month or a `YYYY-MM-DD` date that exists.
    InvalidDate,
    /// Not an `https` link with a plain host, no userinfo and no port.
    InvalidLink,
    /// An Evidence link to a new site whose name isn't in a new one's shape:
    /// too long for its box, an `xn--` label, or an ending kept for special
    /// use or common on private networks (D-451).
    SiteShape,
    /// An Evidence item with both or neither of `link` and `described`.
    OneOf,
    /// The confirmed hash isn't the hash of the text being published.
    HashMismatch,
    /// The text touches a security control and the Owner's security tick
    /// wasn't given (REP-0005).
    SecurityUnconfirmed,
    /// No public Lesson shows the Source label yet, or it is new, and the
    /// Owner's box for it wasn't ticked (D-450).
    SourceUnconfirmed,
    /// An Evidence link goes to a new site, or to one no public Lesson links
    /// to yet, and the Owner didn't confirm that site by name (D-451).
    SiteUnconfirmed,
    /// The Source label is a known one, spelled another way (D-450).
    UseKnownLabel,
    /// A link (`://` or `www.`) anywhere but an Evidence link.
    LinkOutsideEvidence,
    /// A long base64 or hex run.
    EncodedRun,
    /// A role marker such as `system:` at a line start.
    RoleMarker,
    /// A chat-template token such as `<|` or `[INST]`.
    ChatTemplate,
    /// Text telling a model to ignore its instructions.
    InstructionPhrase,
    /// Text telling a model to become something else ("you are now").
    PersonaSwitch,
    /// JSON shaped like a tool call.
    ToolCallShape,
    /// A Tool name, `mcp__`, or a `word.word(` call.
    ToolName,
    /// An email address (D-347).
    EmailAddress,
    /// A phone number (D-347).
    PhoneNumber,
    /// An IPv4 or IPv6 address.
    IpAddress,
    /// A UUID.
    Uuid,
    /// An id of 32 or more hex digits.
    HexId,
    /// A token or key shape: GitHub, AWS, a private key block or a JWK private member.
    CredentialShape,
    /// 32 or more letters, digits, `-` or `_` in a row, like most bearer secrets.
    LongOpaqueRun,
    /// One of the Owner's private terms.
    PrivateTerm,
    /// Stored bytes that are not the exact spelling the core writes.
    NotCanonical,
    /// A withdrawn Lesson's tombstone where a published Lesson is needed:
    /// its Audience never changes again (REP-0005).
    AlreadyWithdrawn,
    /// An Audience curation doesn't offer yet: only `public` and `owner`
    /// until REP-0011 adds Groups.
    AudienceNotOffered,
    /// An Audience other than `owner` on a Proposal an agent hands in: an
    /// agent leaves it out (D-465).
    AudienceNotYours,
    /// A Proposal an agent handed in, which can't be approved until a page
    /// shows the Owner all of it (D-465).
    HandedInByAgent,
    /// A number that isn't a whole one from 1 up, or that doesn't fit the
    /// others beside it.
    OutOfRange,
}

impl Rule {
    /// The rule's wire name, as serialised.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TooLarge => "too_large",
            Self::InvalidUtf8 => "invalid_utf8",
            Self::TooDeep => "too_deep",
            Self::MalformedJson => "malformed_json",
            Self::ReservedKey => "reserved_key",
            Self::DuplicateKey => "duplicate_key",
            Self::RefusedCharacter => "refused_character",
            Self::UnknownField => "unknown_field",
            Self::MissingField => "missing_field",
            Self::WrongType => "wrong_type",
            Self::TooMany => "too_many",
            Self::TooManyProblems => "too_many_problems",
            Self::Empty => "empty",
            Self::TooLong => "too_long",
            Self::TooFew => "too_few",
            Self::RawHtml => "raw_html",
            Self::CodeBlock => "code_block",
            Self::InlineCode => "inline_code",
            Self::UnclosedCode => "unclosed_code",
            Self::MarkdownLink => "markdown_link",
            Self::MarkdownBlock => "markdown_block",
            Self::InvalidId => "invalid_id",
            Self::NotASlug => "not_a_slug",
            Self::NotAHost => "not_a_host",
            Self::LabelShape => "label_shape",
            Self::DuplicateEntry => "duplicate_entry",
            Self::SyntheticInDeployed => "synthetic_in_deployed",
            Self::InvalidAudience => "invalid_audience",
            Self::InvalidDate => "invalid_date",
            Self::InvalidLink => "invalid_link",
            Self::SiteShape => "site_shape",
            Self::OneOf => "one_of",
            Self::HashMismatch => "hash_mismatch",
            Self::SecurityUnconfirmed => "security_unconfirmed",
            Self::SourceUnconfirmed => "source_unconfirmed",
            Self::SiteUnconfirmed => "site_unconfirmed",
            Self::UseKnownLabel => "use_known_label",
            Self::LinkOutsideEvidence => "link_outside_evidence",
            Self::EncodedRun => "encoded_run",
            Self::RoleMarker => "role_marker",
            Self::ChatTemplate => "chat_template",
            Self::InstructionPhrase => "instruction_phrase",
            Self::PersonaSwitch => "persona_switch",
            Self::ToolCallShape => "tool_call_shape",
            Self::ToolName => "tool_name",
            Self::EmailAddress => "email_address",
            Self::PhoneNumber => "phone_number",
            Self::IpAddress => "ip_address",
            Self::Uuid => "uuid",
            Self::HexId => "hex_id",
            Self::CredentialShape => "credential_shape",
            Self::LongOpaqueRun => "long_opaque_run",
            Self::PrivateTerm => "private_term",
            Self::NotCanonical => "not_canonical",
            Self::AlreadyWithdrawn => "already_withdrawn",
            Self::AudienceNotOffered => "audience_not_offered",
            Self::AudienceNotYours => "audience_not_yours",
            Self::HandedInByAgent => "handed_in_by_agent",
            Self::OutOfRange => "out_of_range",
        }
    }
}

impl std::fmt::Display for Rule {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The path of a field this crate names: `parent.name`. `name` is always a
/// field name from this crate's code, never input.
pub(crate) fn field(parent: &str, name: &str) -> String {
    format!("{parent}.{name}")
}

/// The path of a list item: `parent[i]`.
pub(crate) fn index(parent: &str, i: usize) -> String {
    format!("{parent}[{i}]")
}

/// The path of the key at position `i` of an object: its name when it is one
/// of the `known` field names, else `#i`. `known` is `'static`, so only
/// names written in this crate's code can be named; a caller's key never is.
pub(crate) fn key(parent: &str, k: &str, i: usize, known: &[&'static str]) -> String {
    match known.iter().find(|n| **n == k) {
        Some(name) => field(parent, name),
        None => format!("{parent}.#{i}"),
    }
}

/// Problems found so far, at most [`MAX_PROBLEMS`](crate::limits::MAX_PROBLEMS):
/// once full, the last is `too_many_problems` and later ones are dropped.
#[derive(Debug, Default)]
pub(crate) struct Problems {
    list: Vec<RepertoireError>,
    seen: usize,
}

impl Problems {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn push(&mut self, e: RepertoireError) {
        use crate::limits::MAX_PROBLEMS;
        self.seen += 1;
        if self.list.len() + 1 < MAX_PROBLEMS {
            self.list.push(e);
        } else if self.list.len() + 1 == MAX_PROBLEMS {
            self.list
                .push(RepertoireError::new("$", Rule::TooManyProblems));
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.seen == 0
    }

    pub(crate) fn into_vec(self) -> Vec<RepertoireError> {
        self.list
    }
}
