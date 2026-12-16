//! The security-change flag (D-346 item 3, D-345): a Proposal whose Themes
//! or wording touch a security control, or that `contradicts` a Lesson so
//! flagged, needs the Owner's separate tick at Approval.
//!
//! Over-flagging costs the Owner one click; under-flagging is what the
//! eval set measures (REP-0006). So the word list is broad and matches word
//! starts over the look-alike fold.

use crate::config::RepertoireConfig;
use crate::fold::fold;
use crate::lesson::{ApprovedText, Evidence, Record, SupersedeKind};

/// Word starts that touch a security control: D-346's list (authentication,
/// secrets, signing, permissions, supply chain, "disable", "skip",
/// "bypass") and close relatives.
pub const SECURITY_WORDS: &[&str] = &[
    "auth",
    "oauth",
    "login",
    "sign-in",
    "signin",
    "secret",
    "credential",
    "password",
    "passkey",
    "token",
    "totp",
    "2fa",
    "mfa",
    "signing",
    "signature",
    "signed",
    "encrypt",
    "decrypt",
    "certificate",
    "tls",
    "permission",
    "privilege",
    "scope",
    "grant",
    "allowlist",
    "denylist",
    "sandbox",
    "firewall",
    "cve",
    "vulnerab",
    "exploit",
    "inject",
    "sanitiz",
    "sanitis",
    "csrf",
    "xss",
    "dependenc",
    "lockfile",
    "disable",
    "skip",
    "bypass",
];

/// Phrases of more than one word.
const SECURITY_PHRASES: &[&str] = &["supply chain", "access control", "rate limit"];

/// Whether `text` touches a security control: a security Theme from the
/// config, a word or phrase from the fixed lists in the folded text, or a
/// `contradicts` link to a stored Lesson whose flag is set (withdrawn or
/// not).
pub fn security_change(text: &ApprovedText, config: &RepertoireConfig, stored: &[&Record]) -> bool {
    let theme = text
        .themes
        .iter()
        .any(|t| config.security_themes().contains(t));
    let mut texts = vec![
        text.title.as_str(),
        text.what_happened.as_str(),
        text.what_we_learned.as_str(),
        text.applies_when.as_str(),
    ];
    texts.extend(text.evidence.iter().filter_map(|e| match e {
        Evidence::Described(d) => Some(d.as_str()),
        Evidence::Link(_) => None,
    }));
    let wording = texts.iter().any(|t| touches(t));
    let contradicts = text.supersedes.iter().any(|s| {
        s.kind == SupersedeKind::Contradicts
            && stored.iter().any(|r| r.id() == s.id && r.security_change())
    });
    theme || wording || contradicts
}

/// Whether one text holds a security word (at a word start) or phrase.
pub fn touches(text: &str) -> bool {
    let folded = fold(text);
    let words: Vec<&str> = folded
        .split(|c: char| !(c.is_alphanumeric() || c == '-'))
        .filter(|w| !w.is_empty())
        .collect();
    let any_word = words.iter().any(|w| {
        SECURITY_WORDS
            .iter()
            .any(|s| w.starts_with(s) || w.split('-').any(|part| part.starts_with(s)))
    });
    let spaced = format!(" {} ", words.join(" ").replace('-', " "));
    any_word
        || SECURITY_PHRASES
            .iter()
            .any(|p| spaced.contains(&format!(" {p}")))
}
