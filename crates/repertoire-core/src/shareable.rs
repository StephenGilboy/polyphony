//! The shareable net (D-347): text that would identify a person, a
//! machine, a secret or something the Owner keeps private is refused,
//! naming the rule, never the value.
//!
//! On the raw text (the shapes are case-sensitive): Tonic's credential
//! shapes. On the raw text and over the look-alike fold (D-366): IPv4 and
//! IPv6 addresses (an IPv6 address must hold a digit, so `a::b` passes),
//! UUIDs, ids of 32 hex digits, email addresses and phone numbers. Over the
//! fold: the Owner's private terms as whole words, whatever separates the words
//! (space, `-`, `_`, `/`, `.`). An Evidence link, percent-decoded, runs
//! only the named credential shapes, email addresses and the private
//! terms: its hex and opaque runs are a link's own (a commit permalink
//! holds a 40-hex SHA).

use std::collections::BTreeSet;

use crate::credentials::{self, Shape};
use crate::error::Rule;
use crate::fold::{fold, narrowed, readings};
use crate::pii::{contains_email_address, contains_phone_number};
use crate::themes::runs;

/// The Owner's private terms, folded once for every text of a call.
pub(crate) struct Terms {
    /// Each as whole words, a space at both ends.
    spaced: Vec<String>,
    /// Each with the spaces and marks dropped.
    whole: BTreeSet<String>,
}

impl Terms {
    pub(crate) fn new(private_terms: &[&str]) -> Self {
        let folded: Vec<String> = private_terms.iter().map(|t| fold(t)).collect();
        let words: Vec<Vec<&str>> = folded
            .iter()
            .map(|t| words_of(t))
            .filter(|w| !w.is_empty())
            .collect();
        Self {
            spaced: words.iter().map(|w| format!(" {} ", w.join(" "))).collect(),
            whole: words.iter().map(|w| w.concat()).collect(),
        }
    }
}

/// Checks one text, naming the first rule it breaks.
pub fn shareable_net(text: &str, private_terms: &[&str]) -> Result<(), Rule> {
    shareable_text(text, &Terms::new(private_terms))
}

/// [`shareable_net`] with the terms already folded.
pub(crate) fn shareable_text(text: &str, terms: &Terms) -> Result<(), Rule> {
    let folded = readings(&[text]).concat();
    // The id and address checks ignore case, so they run over the fold
    // too: full-width digits and dots read as ASCII there. And over the text
    // with only those made plain, where a look-alike letter isn't part of one.
    let narrow = narrowed(text);
    let both = |check: fn(&str) -> bool| {
        check(text) || narrow.as_deref().is_some_and(check) || folded.iter().any(|f| check(f))
    };
    if both(contains_uuid) {
        return Err(Rule::Uuid);
    }
    if both(contains_hex_id) {
        return Err(Rule::HexId);
    }
    if let Some(shape) = credentials::shape(text) {
        return Err(credential_rule(shape));
    }
    if both(contains_ipv4) || both(contains_ipv6) {
        return Err(Rule::IpAddress);
    }
    if both(contains_email_address) {
        return Err(Rule::EmailAddress);
    }
    if both(contains_phone_number) {
        return Err(Rule::PhoneNumber);
    }
    private(&folded, terms)
}

/// Checks a Theme or a Source label, or several joined by spaces, or a site's
/// name (D-401, D-450, D-451): [`shareable_net`] as written and with the marks read as spaces, so
/// an honest long name is no opaque run; a name with a digit in it is one as
/// written too, so a secret cut up by hyphens is caught; and a private term
/// written as one word, whatever its capitals, since a Theme can't hold a
/// space.
pub(crate) fn shareable_name(text: &str, terms: &Terms) -> Result<(), Rule> {
    let spaced = marks_as_spaces(text);
    let digits = |t: &str| t.bytes().any(|b| b.is_ascii_digit());
    let cut_up = |t: &str| digits(t) && credentials::long_opaque_run(t);
    match shareable_text(text, terms) {
        Err(Rule::LongOpaqueRun) if spaced != text && !text.split(' ').any(cut_up) => {}
        other => other?,
    }
    if spaced != text {
        shareable_text(&spaced, terms)?;
    }
    // Letters shown as symbols are spaces here, so there is one reading.
    if runs(&words_of(&fold(&spaced))).any(|run| terms.whole.contains(&run.concat())) {
        Err(Rule::PrivateTerm)
    } else {
        Ok(())
    }
}

/// `text` with everything but letters and digits as a space.
pub(crate) fn marks_as_spaces(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect()
}

/// Checks an Evidence link, percent-decoded: the named credential shapes,
/// email addresses and the private terms only. A version pinned with `@`
/// in a path (`pkg@1.2.0`) reads as an email address: a known false
/// positive, whose sentence tells the Owner to describe such a link in words.
pub fn shareable_link(url: &str, private_terms: &[&str]) -> Result<(), Rule> {
    shareable_link_with(url, &Terms::new(private_terms))
}

/// [`shareable_link`] with the terms already folded.
pub(crate) fn shareable_link_with(url: &str, terms: &Terms) -> Result<(), Rule> {
    // Decoding is repeated (at most four times) so `%2520` can't hide a
    // space behind a second layer.
    let mut decoded = url.to_owned();
    for _ in 0..4 {
        let next = percent_decoded(&decoded);
        if next == decoded {
            break;
        }
        decoded = next;
    }
    for u in [url, decoded.as_str()] {
        if let Some(shape) = credentials::named_shape(u) {
            return Err(credential_rule(shape));
        }
    }
    let folded = readings(&[&decoded]).concat();
    if folded.iter().any(|f| contains_email_address(f)) || contains_email_address(&decoded) {
        return Err(Rule::EmailAddress);
    }
    private(&folded, terms)
}

/// `%XX` escapes decoded (invalid UTF-8 becomes U+FFFD), so
/// `Project%20Placeholder` reads as two words.
fn percent_decoded(url: &str) -> String {
    let b = url.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: Option<&u8>| c.and_then(|c| char::from(*c).to_digit(16));
        match (b[i], hex(b.get(i + 1)), hex(b.get(i + 2))) {
            (b'%', Some(hi), Some(lo)) => {
                // Two hex digits are at most 255, so this never falls back.
                out.push(u8::try_from(hi * 16 + lo).unwrap_or(b' '));
                i += 3;
            }
            (c, _, _) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn credential_rule(shape: Shape) -> Rule {
    match shape {
        Shape::LongOpaqueRun => Rule::LongOpaqueRun,
        _ => Rule::CredentialShape,
    }
}

/// Whether the text holds a private term as whole words: `Project-Placeholder`,
/// `project_placeholder` and `project  placeholder` read alike.
fn private(folded: &[String], terms: &Terms) -> Result<(), Rule> {
    let holds = |folded: &String| {
        let text = format!(" {} ", words_of(folded).join(" "));
        terms.spaced.iter().any(|t| text.contains(t.as_str()))
    };
    if folded.iter().any(holds) {
        Err(Rule::PrivateTerm)
    } else {
        Ok(())
    }
}

/// The words of a folded text.
fn words_of(folded: &str) -> Vec<&str> {
    folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect()
}

/// Tokens split on anything but letters, digits and the given extras.
fn tokens<'a>(s: &'a str, extra: &'a str) -> impl Iterator<Item = &'a str> {
    s.split(move |c: char| !(c.is_ascii_alphanumeric() || extra.contains(c)))
        .filter(|t| !t.is_empty())
}

fn is_hex(t: &str) -> bool {
    t.bytes().all(|b| b.is_ascii_hexdigit())
}

fn contains_uuid(s: &str) -> bool {
    tokens(s, "-").any(|t| {
        let parts: Vec<&str> = t.split('-').collect();
        parts.len() == 5
            && parts.iter().map(|p| p.len()).eq([8, 4, 4, 4, 12])
            && parts.iter().all(|p| is_hex(p))
    })
}

fn contains_hex_id(s: &str) -> bool {
    tokens(s, "").any(|t| t.len() >= 32 && is_hex(t))
}

fn contains_ipv4(s: &str) -> bool {
    tokens(s, ".").any(|t| {
        let t = t.trim_matches('.');
        let parts: Vec<&str> = t.split('.').collect();
        parts.len() == 4
            && parts.iter().all(|p| {
                (1..=3).contains(&p.len())
                    && p.bytes().all(|b| b.is_ascii_digit())
                    && p.parse::<u16>().is_ok_and(|n| n <= 255)
            })
    })
}

fn contains_ipv6(s: &str) -> bool {
    tokens(s, ":").any(|t| {
        let colons = t.matches(':').count();
        is_hex(&t.replace(':', ""))
            && t.bytes().any(|b| b.is_ascii_digit())
            && (t.contains("::") && colons >= 2 || colons >= 7)
    })
}
