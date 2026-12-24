//! Readers' text: a Response's text and display name, the legacy-entity and
//! link-like checks, and the display-name skeleton.
//!
//! Everything a reader writes is refused, never escaped and kept (B16), with
//! a hint and no sample. Renderers escape it anyway (FU-209).
//!
//! A link-like token (see [`contains_link_like`] for the whole rule) is judged by
//! the leading letters of its last domain label, so punctuation or letters
//! run on after a domain (`evil.example's`, `evil.example…`) don't hide it; a
//! punycode `xn--` label counts as letters, and a scheme followed by one
//! slash or a backslash (`http:/x`, `https:\\x`) is a link. Abbreviations,
//! version numbers, measures, ellipses and times stay prose. A display name
//! holding one is refused (`link_in_name`); featuring replaces each one.

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::ReadersConfig;
use crate::error::Rule;
use crate::fold::fold;
use crate::name_letters::plain_letter;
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
        let forms = NameForms::of(s);
        if readers.protected.iter().any(|p| forms.hold(p)) {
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

/// Whether `s` holds a link or link-like token, judged on each
/// whitespace-separated token. After `。`, `．` and `｡` become `.` and the
/// token is lower-cased, it is one when:
///
/// 1. it holds `://`;
/// 2. it starts with a scheme-like prefix (a letter, then letters, digits,
///    `+`, `-` or `.`, then `:`) followed by `/` or `\`, as in
///    `http:/evil.example` or `https:\\evil.example`, which browsers mend;
/// 3. after the wrapping punctuation is trimmed from its edges, it starts
///    `www.`;
/// 4. its host part (up to the first `/`, `\`, `?`, `#` or `:`; after a
///    scheme-like prefix, the part after it is judged too, so both
///    `see:evil.example` and `evil.example:8080` count) has two or more
///    non-empty dot-separated labels and the last label **starts** with two
///    or more letters, or is an `xn--` (punycode) label. Judging only the leading
///    letters means nothing attached after a domain hides it:
///    `evil.example's`, `evil.example…`, `evil.example—really` and
///    `evil.example2` are all link-like;
/// 5. or its host is four dot-separated labels whose first three are digits
///    and whose last starts with a digit (`192.0.2.1`, `192.0.2.1's`); a
///    four-part version number such as `1.2.3.4` is one too.
///
/// Ordinary prose is left alone because the rule needs two letters to start
/// the last label and no empty label: abbreviations (`e.g.`, `i.e.`, `U.S.`,
/// `a.m.`) end with one-letter labels once the trailing dot is trimmed;
/// version numbers and measures (`1.2`, `1.2.3`, `3.5mm`, `No.1`, `fig.2a`)
/// have a last label starting with a digit; ellipses (`wait...`,
/// `wait...what`) are trimmed or leave empty labels; and times and ratios
/// (`10:30`, `3:2`) have no scheme-like prefix. Words run together after a
/// full stop with no space (`end.Then`) are link-like, as a linkifier would
/// treat them; featuring removes them, which errs on the safe side.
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

/// Whether one whitespace-free token is a link or looks like one, by the
/// rule on [`contains_link_like`].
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
    // A scheme-like prefix, from the token's start after leading wrappers:
    // with a slash after it, a link; otherwise what follows it is judged as a
    // host too.
    let lead = lower.trim_start_matches(is_wrapper);
    if let Some((scheme, rest)) = lead.split_once(':')
        && is_scheme(scheme)
    {
        if rest.starts_with(['/', '\\']) {
            return true;
        }
        if is_host_like(rest.trim_end_matches(is_wrapper)) {
            return true;
        }
    }
    is_host_like(core)
}

/// Rules 4 and 5 of [`contains_link_like`] on `s`'s host part.
fn is_host_like(s: &str) -> bool {
    let host = s
        .split(['/', '\\', '?', '#', ':'])
        .next()
        .unwrap_or_default();
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|l| l.is_empty()) {
        return false;
    }
    let last = labels.last().copied().unwrap_or_default();
    let letters =
        last.starts_with("xn--") || last.chars().take_while(|c| c.is_alphabetic()).count() >= 2;
    let address = labels.len() == 4
        && labels
            .iter()
            .take(3)
            .all(|l| l.chars().all(|c| c.is_ascii_digit()))
        && last.starts_with(|c: char| c.is_ascii_digit());
    letters || address
}

/// Whether `s` has a URL scheme's shape: an ASCII letter, then ASCII letters,
/// digits, `+`, `-` or `.`.
fn is_scheme(s: &str) -> bool {
    let mut chars = s.chars();
    chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && chars
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '+' | '-' | '.'))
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

/// The short form of a display name: [`fold`], then `0`→`o` and `1`, `i`,
/// `|`→`l`, then only letters and digits kept, then `rn`→`m` and `vv`→`w`.
/// It measures a protected name; a display name is compared in other forms.
pub fn name_skeleton(s: &str) -> String {
    name_letters(s).replace("rn", "m").replace("vv", "w")
}

/// The two forms in which a display name and a protected name are compared.
/// Both write `m` as `rn` and `w` as `vv`, so a letter after a name can't
/// join the name's last one and hide it. The second also reads the letters
/// the fold leaves alone (`name_letters`). Each is compared with its own
/// kind, so whatever the first finds stays found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NameForms {
    folded: String,
    plain: String,
}

impl NameForms {
    pub(crate) fn of(s: &str) -> Self {
        let form = |s: &str| name_letters(s).replace('m', "rn").replace('w', "vv");
        let plain: String = s.chars().map(plain_letter).collect();
        Self {
            folded: form(s),
            plain: form(&plain),
        }
    }

    /// Whether the name holds the `protected` one.
    pub(crate) fn hold(&self, protected: &Self) -> bool {
        self.folded.contains(&protected.folded) || self.plain.contains(&protected.plain)
    }
}

/// `s` folded, with digits and marks that look like letters as those letters,
/// and nothing but letters and digits.
fn name_letters(s: &str) -> String {
    fold(s)
        .chars()
        .map(|c| match c {
            '0' => 'o',
            '1' | 'i' | '|' => 'l',
            other => other,
        })
        .filter(|c| c.is_alphanumeric())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{NameForms, name_skeleton};
    use proptest::prelude::*;

    #[test]
    fn a_name_is_found_in_either_form_and_however_its_pairs_are_written() {
        for (name, protected) in [
            ("Marvvin", "Marwin"),
            ("Marwin", "Marvvin"),
            ("Exarnple", "Example"),
            ("Example", "Exarnple"),
            ("Orn", "Or"),
            ("Or\u{3b7}", "Or"),
            // The two cases of eta look like different letters.
            ("\u{389}ra", "\u{3ae}ra"),
            ("\u{442}om", "Tom"),
        ] {
            let found = NameForms::of(name).hold(&NameForms::of(protected));
            assert!(found, "{protected} in {name}");
        }
        assert!(!NameForms::of("Mark").hold(&NameForms::of("Marwin")));
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(4_000))]

        /// Whatever the short forms alone would find is found, whichever
        /// look-alikes and letter pairs are in either name.
        #[test]
        fn a_name_whose_short_form_holds_a_protected_ones_holds_it(
            name in "[rnmvw \u{397}\u{3b7}\u{389}\u{3ae}\u{39d}\u{3bd}\u{41c}\u{43c}\u{442}]{1,8}",
            protected in "[rnmvw\u{397}\u{3b7}\u{389}\u{3ae}\u{39d}\u{3bd}\u{41c}\u{43c}\u{442}]{1,3}",
        ) {
            if name_skeleton(&name).contains(&name_skeleton(&protected)) {
                prop_assert!(NameForms::of(&name).hold(&NameForms::of(&protected)));
            }
        }
    }
}
