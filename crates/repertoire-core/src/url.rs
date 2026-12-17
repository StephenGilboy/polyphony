//! `HttpsUrl`: the only kind of URL an Evidence link holds.
//!
//! A copy of `fugue-core`'s `url.rs` (FU-176 covers the copies). Changes:
//! no `TryFrom` with a sample (errors never echo), and the byte cap comes
//! from this crate's `limits`.

use std::borrow::Cow;
use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::error::Rule;
use crate::limits::MAX_URL_BYTES;

/// An `https` URL a renderer may put in an `href`:
///
/// - at most [`MAX_URL_BYTES`] bytes, ASCII only;
/// - only RFC 3986's unreserved and reserved characters, and `%` starting a
///   valid `%XX`; so no space, `"`, `<`, `>`, `\`, `` ` ``, `{`, `}`, `|` or
///   `^`;
/// - starting `https://`;
/// - a host of lower-case labels of `[a-z0-9-]` (none starting or ending
///   with `-`) with at least one dot, whose last label starts with a letter;
///   so no IP host, no userinfo (`@`) and no port (`:`).
///
/// A script scheme can't be its scheme. The Evidence link rule (PR 5) also
/// runs the credential shapes and private terms over it.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct HttpsUrl(String);

/// RFC 3986 unreserved and reserved characters, and `%`, except `'`,
/// which could close a single-quoted attribute (authors write `%27`).
fn is_url_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || b"-._~:/?#[]@!$&()*+,;=%".contains(&c)
}

fn percent_ok(b: &[u8]) -> bool {
    b.iter().enumerate().all(|(i, c)| {
        *c != b'%'
            || (b.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
                && b.get(i + 2).is_some_and(u8::is_ascii_hexdigit))
    })
}

fn is_label(l: &str) -> bool {
    (1..=63).contains(&l.len())
        && l.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !l.starts_with('-')
        && !l.ends_with('-')
}

fn is_host(h: &str) -> bool {
    let labels: Vec<&str> = h.split('.').collect();
    h.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|l| is_label(l))
        && labels
            .last()
            .and_then(|l| l.bytes().next())
            .is_some_and(|c| c.is_ascii_lowercase())
}

impl HttpsUrl {
    /// The host, lower case.
    pub fn host(&self) -> &str {
        let rest = self.0.strip_prefix("https://").unwrap_or_default();
        rest.split(['/', '?', '#']).next().unwrap_or_default()
    }

    /// The URL as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks `s`; a refusal is `invalid_link`.
    pub fn check(s: &str) -> Result<Self, Rule> {
        let b = s.as_bytes();
        let ok = b.len() <= MAX_URL_BYTES
            && b.iter().all(|c| is_url_byte(*c))
            && percent_ok(b)
            && s.strip_prefix("https://").is_some_and(|rest| {
                let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
                is_host(host)
            });
        if ok {
            Ok(Self(s.to_owned()))
        } else {
            Err(Rule::InvalidLink)
        }
    }
}

impl fmt::Debug for HttpsUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "HttpsUrl({:?})", self.0)
    }
}

impl fmt::Display for HttpsUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl JsonSchema for HttpsUrl {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("HttpsUrl")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^https://[a-z0-9.-]+([/?#][A-Za-z0-9._~:/?#@!$&()*+,;=%\\[\\]-]*)?$",
            "maxLength": MAX_URL_BYTES,
        })
    }
}
