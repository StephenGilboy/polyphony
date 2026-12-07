//! Readers' text: a Response's text and display name, the legacy-entity and
//! link-like checks, and the display-name skeleton.
//!
//! Everything a reader writes is refused, never escaped and kept (B16), with
//! a hint and no sample. Renderers escape it anyway (FU-209).

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::ReadersConfig;
use crate::error::Rule;
use crate::fold::fold;
use crate::text::{no_markup, shape};

/// The checks every reader string passes after its shape, in order: markup
/// (tags and `&…;` references), legacy entities, script schemes.
fn no_reader_markup(s: &str) -> Result<(), Rule> {
    if crate::net::contains_markup(s) {
        return Err(Rule::RawHtml);
    }
    if contains_legacy_entity(s) {
        return Err(Rule::LegacyEntity);
    }
    no_markup(s)
}

/// A Response's text: non-empty, line breaks allowed, no other refused
/// character, at most `readers.response_max_chars`, no markup, no legacy
/// entity, no script scheme. Links stay as text here; featuring removes them.
/// Its `Debug` hides it.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct ReaderText(String);

impl ReaderText {
    /// The text.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str, max: usize) -> Result<Self, Rule> {
        shape(s, max, |c| c == '\n')?;
        no_reader_markup(s)?;
        Ok(Self(s.to_owned()))
    }
}

impl fmt::Debug for ReaderText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ReaderText({} chars)", self.0.chars().count())
    }
}

/// A stated display name: one line, at most `readers.display_name_max_chars`,
/// the same checks as [`ReaderText`], no link or link-like token, and not
/// resembling a protected name or "a reader". Its `Debug` hides it.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct DisplayName(String);

impl DisplayName {
    /// The name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str, readers: &ReadersConfig) -> Result<Self, Rule> {
        shape(s, readers.display_name_max_chars, |_| false)?;
        no_reader_markup(s)?;
        if contains_link_like(s) {
            return Err(Rule::LinkInName);
        }
        let skeleton = name_skeleton(s);
        if readers
            .skeletons
            .iter()
            .any(|protected| skeleton.contains(protected.as_str()))
        {
            return Err(Rule::ImpersonatesProtectedName);
        }
        Ok(Self(s.to_owned()))
    }
}

impl fmt::Debug for DisplayName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("DisplayName(..)")
    }
}

/// Whether `s` holds `&` followed by one of HTML's legacy entity names, which
/// browsers decode even without the `;` (WHATWG, named character references).
pub fn contains_legacy_entity(s: &str) -> bool {
    s.match_indices('&').any(|(i, _)| {
        let rest = s.get(i + 1..).unwrap_or_default();
        LEGACY_ENTITIES.iter().any(|name| rest.starts_with(name))
    })
}

/// HTML's named character references that browsers decode without a `;`
/// (the WHATWG list's legacy names). Case matters: `&Copy` is not one.
const LEGACY_ENTITIES: [&str; 106] = [
    "AElig", "AMP", "Aacute", "Acirc", "Agrave", "Aring", "Atilde", "Auml", "COPY", "Ccedil",
    "ETH", "Eacute", "Ecirc", "Egrave", "Euml", "GT", "Iacute", "Icirc", "Igrave", "Iuml", "LT",
    "Ntilde", "Oacute", "Ocirc", "Ograve", "Oslash", "Otilde", "Ouml", "QUOT", "REG", "THORN",
    "Uacute", "Ucirc", "Ugrave", "Uuml", "Yacute", "aacute", "acirc", "acute", "aelig", "agrave",
    "amp", "aring", "atilde", "auml", "brvbar", "ccedil", "cedil", "cent", "copy", "curren", "deg",
    "divide", "eacute", "ecirc", "egrave", "eth", "euml", "frac12", "frac14", "frac34", "gt",
    "iacute", "icirc", "iexcl", "igrave", "iquest", "iuml", "laquo", "lt", "macr", "micro",
    "middot", "nbsp", "not", "ntilde", "oacute", "ocirc", "ograve", "ordf", "ordm", "oslash",
    "otilde", "ouml", "para", "plusmn", "pound", "quot", "raquo", "reg", "sect", "shy", "sup1",
    "sup2", "sup3", "szlig", "thorn", "times", "uacute", "ucirc", "ugrave", "uml", "uuml",
    "yacute", "yen", "yuml",
];

/// Whether `s` holds a link or link-like token: one holding `://`, starting
/// `www.`, of the form `label.label` whose last label is two or more letters,
/// or a dotted all-digit address. `。`, `．` and `｡` count as dots.
pub fn contains_link_like(s: &str) -> bool {
    s.split_whitespace().any(is_link_like)
}

/// The dots IDNA maps to `.`, which browsers follow: ideographic full stop,
/// full-width full stop and half-width ideographic full stop.
fn is_dot(c: char) -> bool {
    matches!(c, '.' | '\u{3002}' | '\u{ff0e}' | '\u{ff61}')
}

/// Punctuation that may wrap a link in prose: stripped from a token's edges
/// before the token rule.
fn is_wrapper(c: char) -> bool {
    matches!(
        c,
        '(' | ')'
            | '['
            | ']'
            | '{'
            | '}'
            | '<'
            | '>'
            | '"'
            | '\''
            | ','
            | ';'
            | ':'
            | '!'
            | '?'
            | '\u{ab}'
            | '\u{bb}'
            | '\u{201c}'
            | '\u{201d}'
            | '\u{2018}'
            | '\u{2019}'
    ) || is_dot(c)
}

/// Whether one whitespace-free token is a link or looks like one.
pub(crate) fn is_link_like(token: &str) -> bool {
    let dotted: String = token
        .chars()
        .map(|c| if is_dot(c) { '.' } else { c })
        .collect();
    let lower = dotted.to_lowercase();
    if lower.contains("://") {
        return true;
    }
    let core = lower.trim_matches(is_wrapper);
    if core.starts_with("www.") {
        return true;
    }
    // The host part: up to the first `/`, `?`, `#` or `:`.
    let host = core.split(['/', '?', '#', ':']).next().unwrap_or_default();
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|l| l.is_empty()) {
        return false;
    }
    let last = labels.last().copied().unwrap_or_default();
    let letters = last.chars().count() >= 2 && last.chars().all(char::is_alphabetic);
    let address = labels.len() == 4 && labels.iter().all(|l| l.chars().all(|c| c.is_ascii_digit()));
    letters || address
}

/// `s` with every link-like token replaced by `marker`, keeping the
/// whitespace between tokens.
pub(crate) fn replace_links(s: &str, marker: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut token = String::new();
    let flush = |token: &mut String, out: &mut String| {
        if !token.is_empty() {
            if is_link_like(token) {
                out.push_str(marker);
            } else {
                out.push_str(token);
            }
            token.clear();
        }
    };
    for c in s.chars() {
        if c.is_whitespace() {
            flush(&mut token, &mut out);
            out.push(c);
        } else {
            token.push(c);
        }
    }
    flush(&mut token, &mut out);
    out
}

/// The comparison form of a display name for impersonation: [`fold`], then
/// `0`→`o` and `1`, `i`, `|`→`l`, then only letters and digits kept, then
/// `rn`→`m` and `vv`→`w`.
pub fn name_skeleton(s: &str) -> String {
    let mapped: String = fold(s)
        .chars()
        .map(|c| match c {
            '0' => 'o',
            '1' | 'i' | '|' => 'l',
            other => other,
        })
        .filter(|c| c.is_alphanumeric())
        .collect();
    mapped.replace("rn", "m").replace("vv", "w")
}
