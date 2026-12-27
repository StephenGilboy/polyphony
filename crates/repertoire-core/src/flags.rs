//! The security-change flag (D-346 item 3, D-345): a Proposal whose Themes
//! or wording touch a security control, or that `contradicts` a Lesson so
//! flagged, needs the Owner's separate tick at Approval.
//!
//! Over-flagging costs the Owner one click; under-flagging is what the
//! eval set measures (REP-0006). So the word list is broad and matches word
//! starts over the look-alike fold.

use crate::config::RepertoireConfig;
use crate::fold::readings;
use crate::lesson::{ApprovedText, Evidence, Record, SupersedeKind};
use crate::themes::holds_theme;

/// Word starts that touch a security control: D-346's list (authentication,
/// secrets, signing, permissions, supply chain, "disable", "skip",
/// "bypass") and close relatives.
pub const SECURITY_WORDS: &[&str] = &[
    "auth",
    "oauth",
    "secur",
    // `cert` and `cred` also start "certain" and "credit": over-flagging
    // costs a click, so they stay.
    "cert",
    "cred",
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
const SECURITY_PHRASES: &[&str] = &[
    "supply chain",
    "access control",
    "rate limit",
    "sign in",
    "log in",
    "lock file",
    "allow list",
    "deny list",
    "turn off",
    "no verify",
];

/// Whether `text` touches a security control: a security Theme from the
/// config, a Theme the config doesn't name that holds one or names a
/// security control itself (D-401), a word or phrase from the fixed lists in the folded text, or a
/// `contradicts` link to a stored Lesson whose flag is set (withdrawn or
/// not). A `contradicts` link to a Lesson not in `stored` is flagged too:
/// a caller that passes too few Lessons gets the tick, not silence.
pub fn security_change(text: &ApprovedText, config: &RepertoireConfig, stored: &[&Record]) -> bool {
    let security = config.security_themes();
    let theme = text.themes.iter().any(|t| {
        security.contains(t)
            || !config.names(t)
                && (touches(t.as_str()) || security.iter().any(|s| holds_theme(t, s)))
    });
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
            && stored
                .iter()
                .find(|r| r.id() == s.id)
                .is_none_or(|r| r.security_change())
    });
    theme || wording || contradicts
}

/// Whether one text holds a security word (at a word start) or phrase.
pub fn touches(text: &str) -> bool {
    let folded = readings(&[&camel_split(text)]).concat();
    folded.iter().any(|f| touches_folded(f))
}

fn touches_folded(folded: &str) -> bool {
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
        || put_off(&spaced)
}

/// "turn the hook off": the verb, then `off` at most six words later.
fn put_off(spaced: &str) -> bool {
    let w: Vec<&str> = spaced.split_whitespace().collect();
    w.iter().enumerate().any(|(i, x)| {
        ["turn", "switch"].iter().any(|v| x.starts_with(v))
            && w.iter().skip(i + 1).take(6).any(|x| *x == "off")
    })
}

/// `noAuth` reads as `no Auth` and `useSSLCert` as `use SSL Cert`: a space
/// before an upper-case letter that follows a lower-case letter or a
/// digit, or that starts a capitalised word after a run of capitals, so a
/// security word inside a camelCase name still starts a word.
fn camel_split(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() + 8);
    let mut prev: Option<char> = None;
    for (i, &c) in chars.iter().enumerate() {
        if c.is_uppercase()
            && let Some(p) = prev
        {
            let after_lower = p.is_alphanumeric() && !p.is_uppercase();
            let next_lower = chars.get(i + 1).is_some_and(|n| n.is_lowercase());
            if after_lower || (p.is_uppercase() && next_lower) {
                out.push(' ');
            }
        }
        // A combining mark doesn't change what the previous letter was.
        if !is_combining(c) {
            prev = Some(c);
        }
        out.push(c);
    }
    out
}

/// The combining diacritical marks blocks (enough for the split above).
fn is_combining(c: char) -> bool {
    matches!(c, '\u{300}'..='\u{36f}' | '\u{1ab0}'..='\u{1aff}' | '\u{1dc0}'..='\u{1dff}' | '\u{20d0}'..='\u{20ff}' | '\u{fe20}'..='\u{fe2f}')
}
