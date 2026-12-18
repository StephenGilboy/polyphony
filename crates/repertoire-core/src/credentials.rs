//! Tonic's credential shapes (`edge/packages/tonic/src/domain/secrets.ts`),
//! ported to Rust for the shareable net (D-347). They run on the raw text:
//! the shapes are case-sensitive. FU-420 is where the two copies meet; the
//! vector file `tests/fixtures/credential_vectors.json` is written so a
//! Tonic test can read it too.

/// Which credential shape matched.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Shape {
    /// `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` and 30+ letters or digits,
    /// or `github_pat_` and 22+ letters, digits or `_`.
    GithubToken,
    /// `-----BEGIN … PRIVATE KEY-----` or `… KEY BLOCK-----`.
    PrivateKeyBlock,
    /// A JWK private member: `"d"`, `"p"`, `"q"`, `"dp"`, `"dq"`, `"qi"` or
    /// `"k"`, then `:` and a string.
    JwkPrivateMember,
    /// An AWS access key id: `AKIA`, `ASIA`, `AGPA`, `AIDA` or `AROA` and 16
    /// of `A-Z2-7`, standing alone.
    AwsAccessKey,
    /// 32 or more of `A-Za-z0-9_-` in a row: most bearer secrets. Long
    /// kebab-case or snake_case names match too (a known false positive).
    LongOpaqueRun,
}

fn word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn run_len(b: &[u8], from: usize, ok: impl Fn(u8) -> bool) -> usize {
    b[from..].iter().take_while(|c| ok(**c)).count()
}

fn github_token(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|i| {
        let boundary = i == 0 || !word_char(b[i - 1]);
        boundary
            && ((b[i..].starts_with(b"gh")
                && b.get(i + 2).is_some_and(|c| b"pousr".contains(c))
                && b.get(i + 3) == Some(&b'_')
                && run_len(b, i + 4, |c| c.is_ascii_alphanumeric()) >= 30)
                || (b[i..].starts_with(b"github_pat_")
                    && run_len(b, i + 11, |c| c.is_ascii_alphanumeric() || c == b'_') >= 22))
    })
}

fn private_key_block(s: &str) -> bool {
    s.match_indices("-----BEGIN ").any(|(i, m)| {
        let rest = &s[i + m.len()..];
        let label = rest
            .find("-----")
            .map(|end| &rest[..end])
            .unwrap_or_default();
        label
            .bytes()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b' ')
            && (label.ends_with("PRIVATE KEY") || label.ends_with("KEY BLOCK"))
    })
}

fn jwk_private_member(s: &str) -> bool {
    [
        "\"d\"", "\"p\"", "\"q\"", "\"dp\"", "\"dq\"", "\"qi\"", "\"k\"",
    ]
    .iter()
    .any(|k| {
        s.match_indices(k).any(|(i, m)| {
            let rest = s[i + m.len()..].trim_start();
            rest.strip_prefix(':')
                .is_some_and(|r| r.trim_start().starts_with('"'))
        })
    })
}

fn aws_access_key(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|i| {
        let start = i == 0 || !word_char(b[i - 1]);
        start
            && ["AKIA", "ASIA", "AGPA", "AIDA", "AROA"]
                .iter()
                .any(|p| b[i..].starts_with(p.as_bytes()))
            && run_len(b, i + 4, |c| {
                c.is_ascii_uppercase() || (b'2'..=b'7').contains(&c)
            }) == 16
            && !b.get(i + 20).is_some_and(|c| word_char(*c))
    })
}

/// A run of 32 or more of `A-Za-z0-9_-`.
pub(crate) fn long_opaque_run(s: &str) -> bool {
    s.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
        .any(|run| run.len() >= 32)
}

/// The first named shape (not the long-run rule) that `s` holds.
pub(crate) fn named_shape(s: &str) -> Option<Shape> {
    if github_token(s) {
        Some(Shape::GithubToken)
    } else if private_key_block(s) {
        Some(Shape::PrivateKeyBlock)
    } else if jwk_private_member(s) {
        Some(Shape::JwkPrivateMember)
    } else if aws_access_key(s) {
        Some(Shape::AwsAccessKey)
    } else {
        None
    }
}

/// The first shape `s` holds, in Tonic's order.
pub(crate) fn shape(s: &str) -> Option<Shape> {
    named_shape(s).or_else(|| long_opaque_run(s).then_some(Shape::LongOpaqueRun))
}
