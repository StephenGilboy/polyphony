//! The credential net (FUG-0004): a third copy of Tonic's secret shapes
//! (`edge/packages/tonic/src/domain/secrets.ts`), as Repertoire ported them
//! to Rust (`crates/repertoire-core/src/credentials.rs`, D-347). Fugue can't
//! depend on another bounded context's crate, so its tests read Repertoire's
//! vector file (`crates/repertoire-core/tests/fixtures/credential_vectors.json`)
//! and the copies can't drift without a red test. FU-420 is where the copies
//! meet. A net, like the email and phone net: it catches the common forms
//! and errs towards refusing.

use crate::error::Rule;

fn word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn run_len(b: &[u8], from: usize, ok: impl Fn(u8) -> bool) -> usize {
    b.get(from..)
        .unwrap_or_default()
        .iter()
        .take_while(|c| ok(**c))
        .count()
}

fn starts(b: &[u8], i: usize, prefix: &[u8]) -> bool {
    b.get(i..).is_some_and(|rest| rest.starts_with(prefix))
}

fn boundary(b: &[u8], i: usize) -> bool {
    i == 0 || b.get(i - 1).is_some_and(|c| !word_char(*c))
}

/// `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` and 30+ letters or digits, or
/// `github_pat_` and 22+ letters, digits or `_`, after a word boundary.
fn github_token(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|i| {
        boundary(b, i)
            && ((starts(b, i, b"gh")
                && b.get(i + 2).is_some_and(|c| b"pousr".contains(c))
                && b.get(i + 3) == Some(&b'_')
                && run_len(b, i + 4, |c| c.is_ascii_alphanumeric()) >= 30)
                || (starts(b, i, b"github_pat_")
                    && run_len(b, i + 11, |c| c.is_ascii_alphanumeric() || c == b'_') >= 22))
    })
}

/// `-----BEGIN … PRIVATE KEY-----` or `-----BEGIN … KEY BLOCK-----`.
fn private_key_block(s: &str) -> bool {
    s.match_indices("-----BEGIN ").any(|(i, m)| {
        let rest = s.get(i + m.len()..).unwrap_or_default();
        let label = rest
            .find("-----")
            .and_then(|end| rest.get(..end))
            .unwrap_or_default();
        label
            .bytes()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b' ')
            && (label.ends_with("PRIVATE KEY") || label.ends_with("KEY BLOCK"))
    })
}

/// A JWK private member: `"d"`, `"p"`, `"q"`, `"dp"`, `"dq"`, `"qi"` or
/// `"k"`, then `:` and a string.
fn jwk_private_member(s: &str) -> bool {
    [
        "\"d\"", "\"p\"", "\"q\"", "\"dp\"", "\"dq\"", "\"qi\"", "\"k\"",
    ]
    .iter()
    .any(|k| {
        s.match_indices(k).any(|(i, m)| {
            let rest = s.get(i + m.len()..).unwrap_or_default().trim_start();
            rest.strip_prefix(':')
                .is_some_and(|r| r.trim_start().starts_with('"'))
        })
    })
}

/// An AWS access key id: `AKIA`, `ASIA`, `AGPA`, `AIDA` or `AROA` and 16 of
/// `A-Z2-7`, standing alone.
fn aws_access_key(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|i| {
        boundary(b, i)
            && ["AKIA", "ASIA", "AGPA", "AIDA", "AROA"]
                .iter()
                .any(|p| starts(b, i, p.as_bytes()))
            && run_len(b, i + 4, |c| {
                c.is_ascii_uppercase() || (b'2'..=b'7').contains(&c)
            }) == 16
            && !b.get(i + 20).is_some_and(|c| word_char(*c))
    })
}

/// 32 or more of `A-Za-z0-9_-` in a row: most bearer secrets. A SHA-256 in
/// hex and a long snake_case name match too (the default refuses them; see
/// the plan's Risks).
fn long_opaque_run(s: &str) -> bool {
    s.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
        .any(|run| run.len() >= 32)
}

/// A named credential shape in `s` (not the long-run rule): for link URLs,
/// whose long paths are not secrets.
pub(crate) fn named_shape(s: &str) -> Option<Rule> {
    (github_token(s) || private_key_block(s) || jwk_private_member(s) || aws_access_key(s))
        .then_some(Rule::CredentialShape)
}

/// Any credential shape in `s`, named shapes first.
pub(crate) fn shape(s: &str) -> Option<Rule> {
    named_shape(s).or_else(|| long_opaque_run(s).then_some(Rule::LongOpaqueRun))
}

/// Whether `s` holds one of the run's own credentials. Only credentials of
/// 16 characters or more count, as in Tonic, so a short or empty one can't
/// refuse everything.
pub(crate) fn holds_own(s: &str, own: &[&str]) -> bool {
    own.iter().any(|c| c.len() >= 16 && s.contains(c))
}
