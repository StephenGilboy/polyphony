//! Email normalisation (D-11, D-197): ASCII only, validated after
//! normalising, and the normalised form is the address.

use std::fmt;

use serde::{Serialize, Serializer};

use crate::error::CounterpointError;

/// The most bytes of an address as typed, checked before anything else. Above
/// the 254-byte limit of a normalised address so spaces around one still fit.
pub const MAX_EMAIL_BYTES: usize = 320;

/// The most bytes in a normalised address (RFC 5321's 256-byte path less its
/// angle brackets).
const MAX_ADDRESS_BYTES: usize = 254;
/// The most bytes in the local part (RFC 5321 §4.5.3.1.1).
const MAX_LOCAL_BYTES: usize = 64;
/// The most bytes in one domain label (RFC 1035).
const MAX_LABEL_BYTES: usize = 63;

/// An email address in its one normalised form: trimmed, ASCII lower-case,
/// and valid by D-197's grammar. Fermata sends Sign-in links to, stores and
/// derives the Subject from this form only (FU-323).
///
/// It is personal data: `Debug` never shows it, and no error holds it.
/// [`NormalisedEmail::as_str`] is the only way out, for the HMAC.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct NormalisedEmail(String);

impl NormalisedEmail {
    /// The normalised address.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for NormalisedEmail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("NormalisedEmail(<redacted>)")
    }
}

impl Serialize for NormalisedEmail {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}

/// RFC 5322 `atext`: what a dot-atom's atoms are made of.
fn is_atext(c: u8) -> bool {
    c.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~".contains(&c)
}

/// A dot-atom: atoms of `atext` joined by single dots.
fn is_dot_atom(s: &str) -> bool {
    s.split('.')
        .all(|atom| !atom.is_empty() && atom.bytes().all(is_atext))
}

/// A domain of at least two labels of letters, digits and inner hyphens,
/// the last holding a letter (no all-numeric top-level label).
fn is_domain(s: &str) -> bool {
    let tld_has_letter = s
        .rsplit('.')
        .next()
        .is_some_and(|tld| tld.bytes().any(|c| c.is_ascii_alphabetic()));
    if !tld_has_letter {
        return false;
    }
    let mut labels = 0;
    for label in s.split('.') {
        let b = label.as_bytes();
        let ok = (1..=MAX_LABEL_BYTES).contains(&b.len())
            && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-')
            && b.first() != Some(&b'-')
            && b.last() != Some(&b'-');
        if !ok {
            return false;
        }
        labels += 1;
    }
    labels >= 2
}

/// Normalises an email address (D-197), in this order:
/// 1. longer than [`MAX_EMAIL_BYTES`] as typed is `EmailTooLong`, before any
///    parsing;
/// 2. ASCII whitespace is trimmed from both ends;
/// 3. any non-ASCII character is refused: no Unicode case folding or
///    normalisation form, so a look-alike, an invisible character, the Kelvin
///    sign or a dotless i never turns into someone else's ASCII address;
/// 4. ASCII letters are lower-cased;
/// 5. then the result is validated: at most 254 bytes; exactly one `@`; a
///    local part of at most 64 bytes in dot-atom form; a domain of at least
///    two labels of letters, digits and inner hyphens, each at most 63
///    bytes, the last holding a letter. Plus tags and dots are kept (D-11).
///
/// Refusals are `InvalidEmail` with a reason code, never the input.
///
/// ```
/// use counterpoint::normalise_email;
///
/// let e = normalise_email("  Visitor+Tag@Example.TEST ").unwrap();
/// assert_eq!(e.as_str(), "visitor+tag@example.test");
/// assert!(normalise_email("\u{212a}elvin@example.test").is_err());
/// assert!(normalise_email("a@b@example.test").is_err());
/// ```
pub fn normalise_email(raw: &str) -> Result<NormalisedEmail, CounterpointError> {
    if raw.len() > MAX_EMAIL_BYTES {
        return Err(CounterpointError::EmailTooLong { len: raw.len() });
    }
    let trimmed = raw.trim_matches(|c: char| c.is_ascii_whitespace());
    if !trimmed.is_ascii() {
        return Err(CounterpointError::InvalidEmail("non-ASCII character"));
    }
    let address = trimmed.to_ascii_lowercase();
    if address.len() > MAX_ADDRESS_BYTES {
        return Err(CounterpointError::InvalidEmail("address too long"));
    }
    let mut parts = address.split('@');
    let (Some(local), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else {
        return Err(CounterpointError::InvalidEmail("not exactly one @"));
    };
    if local.len() > MAX_LOCAL_BYTES {
        return Err(CounterpointError::InvalidEmail("local part too long"));
    }
    if !is_dot_atom(local) {
        return Err(CounterpointError::InvalidEmail(
            "local part is not a dot-atom",
        ));
    }
    if !is_domain(domain) {
        return Err(CounterpointError::InvalidEmail("domain is not valid"));
    }
    Ok(NormalisedEmail(address))
}
