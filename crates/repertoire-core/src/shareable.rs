//! The shareable net (D-347): text that would identify a person, a
//! machine, a secret or something the Owner keeps private is refused,
//! naming the rule, never the value.
//!
//! On the raw text (the shapes are case-sensitive): Tonic's credential
//! shapes, IPv4 and IPv6 addresses, UUIDs and ids of 32 hex digits. Over
//! the look-alike fold (D-366): email addresses and phone numbers, and the
//! Owner's private terms as whole words, whatever separates the words
//! (space, `-`, `_`, `/`, `.`). An Evidence link runs only the
//! named credential shapes and the private terms: its hex and opaque runs
//! are a link's own (a commit permalink holds a 40-hex SHA).

use crate::credentials::{self, Shape};
use crate::error::Rule;
use crate::fold::fold;
use crate::pii::{contains_email_address, contains_phone_number};

/// Checks one text, naming the first rule it breaks.
pub fn shareable_net(text: &str, private_terms: &[&str]) -> Result<(), Rule> {
    if contains_uuid(text) {
        return Err(Rule::Uuid);
    }
    if contains_hex_id(text) {
        return Err(Rule::HexId);
    }
    if let Some(shape) = credentials::shape(text) {
        return Err(credential_rule(shape));
    }
    if contains_ipv4(text) || contains_ipv6(text) {
        return Err(Rule::IpAddress);
    }
    let folded = fold(text);
    if contains_email_address(&folded) || contains_email_address(text) {
        return Err(Rule::EmailAddress);
    }
    if contains_phone_number(&folded) || contains_phone_number(text) {
        return Err(Rule::PhoneNumber);
    }
    private(&folded, private_terms)
}

/// Checks an Evidence link: the named credential shapes and the private
/// terms only.
pub fn shareable_link(url: &str, private_terms: &[&str]) -> Result<(), Rule> {
    if let Some(shape) = credentials::named_shape(url) {
        return Err(credential_rule(shape));
    }
    private(&fold(url), private_terms)
}

fn credential_rule(shape: Shape) -> Rule {
    match shape {
        Shape::LongOpaqueRun => Rule::LongOpaqueRun,
        _ => Rule::CredentialShape,
    }
}

fn private(folded: &str, terms: &[&str]) -> Result<(), Rule> {
    let text = format!(" {} ", words(folded));
    let hit = terms.iter().any(|t| {
        let t = words(&fold(t));
        !t.is_empty() && text.contains(&format!(" {t} "))
    });
    if hit { Err(Rule::PrivateTerm) } else { Ok(()) }
}

/// The words of a folded text, one space between each: `Project-Placeholder`,
/// `project_placeholder` and `project  placeholder` read alike.
fn words(folded: &str) -> String {
    folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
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
            && t.bytes().any(|b| b.is_ascii_hexdigit())
            && (t.contains("::") && colons >= 2 || colons >= 7)
    })
}
