//! Text, plain Owner text, links, reply contacts and defanging.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::error::{ContactError, Rule};
use crate::limits::{
    MAX_CLOSING_CHARS, MAX_EMAIL_BYTES, MAX_HELP_CHARS, MAX_LABEL_CHARS, MAX_LINK_BYTES,
    MAX_LONG_CHARS, MAX_REQUEST_CHARS, MAX_SHORT_CHARS, MAX_SUMMARY_CHARS,
};

/// Non-empty text of at most `MAX` characters with no character from
/// Counterpoint's refused table (`counterpoint::refused`). With `LINES`, `\n`
/// is allowed too; a tab never is. Text is kept exactly as written, never
/// normalised.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Text<const MAX: usize, const LINES: bool>(String);

/// A Message's request text: what the sender wants. May hold line breaks.
pub type RequestText = Text<MAX_REQUEST_CHARS, true>;
/// A one-line text from a sender: a stated name, organisation or role, or a
/// short-text answer.
pub type ShortText = Text<MAX_SHORT_CHARS, false>;
/// A long-text answer; may hold line breaks.
pub type LongText = Text<MAX_LONG_CHARS, true>;
/// A Triage suggestion's machine summary: one line. Shown to the Owner only,
/// defanged and labelled as machine output.
pub type Summary = Text<MAX_SUMMARY_CHARS, false>;

impl<const MAX: usize, const LINES: bool> Text<MAX, LINES> {
    /// The text as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks `s`, naming the rule it breaks.
    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        if s.is_empty() {
            return Err(Rule::Empty);
        }
        if s.chars().count() > MAX {
            return Err(Rule::TooLong);
        }
        if s.chars()
            .any(|c| !(LINES && c == '\n') && counterpoint::refused::is_refused(c))
        {
            return Err(Rule::RefusedCharacter);
        }
        Ok(Self(s.to_owned()))
    }

    /// The number of characters.
    pub(crate) fn chars(&self) -> usize {
        self.0.chars().count()
    }
}

impl<const MAX: usize, const LINES: bool> TryFrom<&str> for Text<MAX, LINES> {
    type Error = ContactError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::check(s).map_err(|rule| ContactError::with_sample("$", rule, s))
    }
}

impl<const MAX: usize, const LINES: bool> fmt::Debug for Text<MAX, LINES> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0)
    }
}

impl<const MAX: usize, const LINES: bool> JsonSchema for Text<MAX, LINES> {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        Cow::Owned(format!("Text{MAX}"))
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "minLength": 1,
            "maxLength": MAX,
        })
    }
}

/// Owner text a visitor, a model or an email sees: one line of at most `MAX`
/// characters, no refused character, no link and no email address. Every
/// Category label, Tag label, Field label, Field help text, option label and
/// Closing line is one.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct PlainText<const MAX: usize>(Text<MAX, false>);

/// A Category, Tag, Field or option label.
pub type Label = PlainText<MAX_LABEL_CHARS>;
/// A Field's one line of help text.
pub type Help = PlainText<MAX_HELP_CHARS>;
/// A Category's Closing line, returned with the Acknowledgement.
pub type ClosingLine = PlainText<MAX_CLOSING_CHARS>;

impl<const MAX: usize> PlainText<MAX> {
    /// The text as a string.
    pub fn as_str(&self) -> &str {
        self.0.as_str()
    }

    /// Checks `s`, naming the rule it breaks.
    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        let text = Text::<MAX, false>::check(s)?;
        if contains_link(s) {
            return Err(Rule::ContainsLink);
        }
        if contains_email_address(s) {
            return Err(Rule::EmailAddress);
        }
        Ok(Self(text))
    }
}

impl<const MAX: usize> TryFrom<&str> for PlainText<MAX> {
    type Error = ContactError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::check(s).map_err(|rule| ContactError::with_sample("$", rule, s))
    }
}

impl<const MAX: usize> fmt::Debug for PlainText<MAX> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.0.as_str())
    }
}

impl<const MAX: usize> JsonSchema for PlainText<MAX> {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        Cow::Owned(format!("PlainText{MAX}"))
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "minLength": 1,
            "maxLength": MAX,
        })
    }
}

/// An `https` link: ASCII, at most [`MAX_LINK_BYTES`] bytes, with a
/// non-empty host and no userinfo (`@` before the path), and only the
/// characters a URL may hold unescaped.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Link(String);

/// RFC 3986 unreserved and reserved characters, and `%`.
fn is_url_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || b"-._~:/?#[]@!$&'()*+,;=%".contains(&c)
}

impl Link {
    /// The link as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str) -> Result<Self, Rule> {
        let ok = s.len() <= MAX_LINK_BYTES
            && s.bytes().all(is_url_byte)
            && s.strip_prefix("https://").is_some_and(|rest| {
                let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
                !host.is_empty() && !host.contains('@')
            });
        if ok {
            Ok(Self(s.to_owned()))
        } else {
            Err(Rule::InvalidLink)
        }
    }
}

impl fmt::Debug for Link {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Link({:?})", self.0)
    }
}

impl JsonSchema for Link {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Link")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^https://[^@/?#]+([/?#].*)?$",
            "maxLength": MAX_LINK_BYTES,
        })
    }
}

/// An email address a sender volunteers as their reply contact. Unverified.
/// Never printed by `Debug`, never echoed in an error.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct EmailAddress(String);

fn is_local_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&c)
}

fn is_domain(d: &str) -> bool {
    let labels: Vec<&str> = d.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|l| {
            (1..=63).contains(&l.len())
                && l.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                && !l.starts_with('-')
                && !l.ends_with('-')
        })
        && labels
            .last()
            .is_some_and(|t| t.len() >= 2 && t.bytes().all(|c| c.is_ascii_alphabetic()))
}

impl EmailAddress {
    /// The address as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str) -> Option<Self> {
        let (local, domain) = s.split_once('@')?;
        let ok = s.len() <= MAX_EMAIL_BYTES
            && (1..=64).contains(&local.len())
            && local.bytes().all(is_local_byte)
            && !local.starts_with('.')
            && !local.ends_with('.')
            && !local.contains("..")
            && is_domain(domain);
        ok.then(|| Self(s.to_owned()))
    }
}

impl fmt::Debug for EmailAddress {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("EmailAddress(..)")
    }
}

impl JsonSchema for EmailAddress {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("EmailAddress")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({ "type": "string", "maxLength": MAX_EMAIL_BYTES })
    }
}

/// How the sender asks to be answered: an email address or an `https` link
/// they chose to share. Unverified; Antiphon never sends to it (D-95). Never
/// printed by `Debug`, never echoed in an error.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReplyContact {
    /// An email address.
    Email(EmailAddress),
    /// An `https` link, e.g. to a public profile.
    Link(Link),
}

impl ReplyContact {
    /// The contact as written.
    pub fn as_str(&self) -> &str {
        match self {
            Self::Email(e) => e.as_str(),
            Self::Link(l) => l.as_str(),
        }
    }

    pub(crate) fn check(s: &str) -> Option<Self> {
        if s.starts_with("https://") {
            Link::check(s).ok().map(Self::Link)
        } else {
            EmailAddress::check(s).map(Self::Email)
        }
    }
}

impl fmt::Debug for ReplyContact {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ReplyContact(..)")
    }
}

// ------------------------------------------------------------ the nets

/// Top-level domains that make a bare `name.tld` read as a link.
const COMMON_TLDS: [&str; 16] = [
    "com", "org", "net", "io", "dev", "ai", "co", "app", "me", "info", "biz", "xyz", "uk", "de",
    "ly", "gg",
];

/// Whether `s` holds a link: a scheme (`://`, `http:`, `https:`, `mailto:`,
/// `ftp:`, `javascript:`, `data:`), `www.`, or a bare `name.tld` with a
/// common top-level domain or followed by a `/`. A net, not the boundary: it
/// errs towards refusing.
pub fn contains_link(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    if [
        "://",
        "http:",
        "https:",
        "mailto:",
        "ftp:",
        "javascript:",
        "data:",
        "www.",
    ]
    .iter()
    .any(|m| lower.contains(m))
    {
        return true;
    }
    lower.split_whitespace().any(bare_domain)
}

/// Whether a whitespace-free token reads as `name.tld` or `name.tld/...`.
fn bare_domain(token: &str) -> bool {
    let token = token.trim_matches(|c: char| !c.is_alphanumeric() && c != '/');
    let (host, slash) = match token.split_once('/') {
        Some((h, _)) => (h, true),
        None => (token, false),
    };
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2
        || !labels
            .iter()
            .all(|l| !l.is_empty() && l.chars().all(|c| c.is_alphanumeric() || c == '-'))
    {
        return false;
    }
    labels.last().is_some_and(|tld| {
        tld.chars().all(|c| c.is_ascii_alphabetic())
            && tld.len() >= 2
            && (slash || COMMON_TLDS.contains(tld))
    })
}

/// The at-signs: `@`, full-width `＠` (U+FF20) and small `﹫` (U+FE6B).
fn is_at(c: char) -> bool {
    matches!(c, '@' | '\u{FF20}' | '\u{FE6B}')
}

fn is_label_char(c: char) -> bool {
    c.is_alphanumeric() || c == '-'
}

/// Whether `s` holds an email address: a non-whitespace character, an
/// at-sign, then `label(.label)+`. So `@handle` passes and
/// `name@host.example` is refused.
pub fn contains_email_address(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    chars.iter().enumerate().any(|(i, &c)| {
        if !is_at(c) {
            return false;
        }
        let local = i > 0 && chars.get(i - 1).is_some_and(|p| !p.is_whitespace());
        local && domain_follows(chars.get(i + 1..).unwrap_or_default())
    })
}

/// Whether `rest` starts with `label(.label)+`.
fn domain_follows(rest: &[char]) -> bool {
    let mut i = 0;
    let mut labels = 0;
    loop {
        let start = i;
        while rest.get(i).is_some_and(|c| is_label_char(*c)) {
            i += 1;
        }
        if i == start {
            return false;
        }
        labels += 1;
        if labels >= 2 {
            return true;
        }
        if rest.get(i) == Some(&'.') {
            i += 1;
        } else {
            return false;
        }
    }
}

/// `text` made safe to show the Owner as plain text: control and refused
/// characters removed (line breaks kept only with `lines`), every token that
/// reads as a link or holds an at-sign defanged (`http` becomes `hxxp`, `:`
/// becomes `[:]`, `.` becomes `[.]`, an at-sign becomes `[at]`), and the
/// result cut to `max` characters, ending in `…` when cut.
pub fn defang(text: &str, max: usize, lines: bool) -> String {
    let clean: String = text
        .chars()
        .filter(|&c| (lines && c == '\n') || !counterpoint::refused::is_refused(c))
        .collect();
    let mut out = String::new();
    let mut token = String::new();
    for c in clean.chars() {
        if c.is_whitespace() {
            out.push_str(&defang_token(&token));
            token.clear();
            out.push(c);
        } else {
            token.push(c);
        }
    }
    out.push_str(&defang_token(&token));
    cut(&out, max)
}

fn defang_token(token: &str) -> String {
    let risky = contains_link(token) || token.chars().any(is_at);
    if !risky {
        return token.to_owned();
    }
    let mut out = String::new();
    let mut rest = token;
    while !rest.is_empty() {
        let lower = rest.to_ascii_lowercase();
        if lower.starts_with("http") {
            out.push_str("hxxp");
            rest = rest.get(4..).unwrap_or_default();
            continue;
        }
        let mut chars = rest.chars();
        let Some(c) = chars.next() else { break };
        match c {
            '.' => out.push_str("[.]"),
            ':' => out.push_str("[:]"),
            c if is_at(c) => out.push_str("[at]"),
            c => out.push(c),
        }
        rest = chars.as_str();
    }
    out
}

/// `s` cut to `max` characters, ending in `…` when cut.
pub(crate) fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_owned()
    } else {
        let mut out: String = s.chars().take(max.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}
