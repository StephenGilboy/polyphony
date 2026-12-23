//! The credential net (FUG-0004): a third copy of Tonic's secret shapes
//! (`edge/packages/tonic/src/domain/secrets.ts`), as Repertoire ported them
//! to Rust (`crates/repertoire-core/src/credentials.rs`, D-347). Fugue can't
//! depend on another bounded context's crate, so its tests read Repertoire's
//! vector file (`crates/repertoire-core/tests/fixtures/credential_vectors.json`)
//! and the copies can't drift without a red test. FU-420 is where the copies
//! meet. Link URLs have a rule of Fugue's own ([`link_shape`], FU-790). A
//! net, like the email and phone net: it catches the common forms and errs
//! towards refusing.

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

/// A named credential shape in `s` (not the long-run rule).
fn named_shape(s: &str) -> Option<Rule> {
    (github_token(s) || private_key_block(s) || jwk_private_member(s) || aws_access_key(s))
        .then_some(Rule::CredentialShape)
}

/// How often a link is percent-decoded: enough that an encoded URL inside
/// an encoded URL can't hide a token.
const LINK_DECODES: usize = 4;
/// An unbroken word this long in a link is refused unless it is a public id.
const LINK_WORD: usize = 32;
/// A run needs this many letters and digits to be judged random. Below it
/// are ordinary ids (a video's 11, a base58 UUID's 22); a chat webhook's
/// secret has 24.
const LINK_RUN: usize = 24;
/// A credential-named parameter's value needs this many letters and digits.
const LINK_VALUE: usize = 16;

/// `%XX` decoded once; invalid UTF-8 becomes U+FFFD.
fn percent_decoded(s: &str) -> String {
    let b = s.as_bytes();
    let hex = |i: usize| {
        b.get(i)
            .and_then(|c| char::from(*c).to_digit(16))
            .and_then(|d| u8::try_from(d).ok())
    };
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while let Some(&c) = b.get(i) {
        if let (b'%', Some(hi), Some(lo)) = (c, hex(i + 1), hex(i + 2)) {
            out.push(hi * 16 + lo);
            i += 3;
        } else {
            out.push(c);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Lower-case or upper-case hex: a commit, a digest, a UUID's part.
fn is_hex(word: &str) -> bool {
    let of = |ok: fn(&u8) -> bool| word.bytes().all(|c| c.is_ascii_digit() || ok(&c));
    of(|c| (b'a'..=b'f').contains(c)) || of(|c| (b'A'..=b'F').contains(c))
}

/// Whether a word is a public id in a known form: hex, hex with a line
/// number (a line in a commit's diff, `…R24`), or a Chrome extension's id
/// (32 letters from `a` to `p`).
fn is_public_id(word: &str) -> bool {
    let digits = word.trim_end_matches(|c: char| c.is_ascii_digit());
    let before_line = digits.strip_suffix(['L', 'R']).unwrap_or(word);
    (word.len() >= 7 && is_hex(word))
        || (before_line.len() == 64 && is_hex(before_line))
        || (word.len() == 32 && word.bytes().all(|c| (b'a'..=b'p').contains(&c)))
}

/// Whether two neighbouring characters read as a break no word has: a
/// letter beside a digit, or a lower-case letter before an upper-case one.
fn is_break(pair: &[u8]) -> bool {
    match pair {
        [a, b] => {
            a.is_ascii_digit() != b.is_ascii_digit()
                || (a.is_ascii_lowercase() && b.is_ascii_uppercase())
        }
        _ => false,
    }
}

/// Whether a run of `A-Za-z0-9_-` looks random: it holds an unbroken word of
/// [`LINK_WORD`], or [`LINK_RUN`] letters and digits where at least one
/// neighbouring pair in four is a break. Random letters and digits break
/// about four pairs in ten; words, camel case and dated slugs about one in
/// ten. A public id's words don't count.
fn looks_random(run: &str) -> bool {
    let (mut chars, mut pairs, mut breaks) = (0, 0, 0);
    for word in run.split(['-', '_', '+', '/']) {
        if is_public_id(word) {
            continue;
        }
        if word.len() >= LINK_WORD {
            return true;
        }
        chars += word.len();
        pairs += word.len().saturating_sub(1);
        breaks += word.as_bytes().windows(2).filter(|p| is_break(p)).count();
    }
    chars >= LINK_RUN && breaks * 4 >= pairs
}

/// Whether a parameter's name says its value is a credential.
fn names_credential(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let name = name.trim_end_matches("[]");
    ["sig", "auth", "jwt", "sid", "code", "hmac", "pass"].contains(&name)
        || [
            "key",
            "token",
            "secret",
            "password",
            "passwd",
            "passphrase",
            "pwd",
            "signature",
            "credential",
            "session",
        ]
        .iter()
        .any(|end| name.ends_with(end))
}

/// Whether a value could be a credential: only the characters tokens use,
/// [`LINK_VALUE`] letters and digits or more, a digit among them.
fn could_be_credential(value: &str) -> bool {
    value
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || b"-_.~+/=".contains(&c))
        && value.bytes().any(|c| c.is_ascii_digit())
        && value.bytes().filter(u8::is_ascii_alphanumeric).count() >= LINK_VALUE
}

/// Whether a parameter's whole value is one random-looking run of standard
/// base64, whose `+` and `/` would cut it into short ones.
fn is_random_base64(value: &str) -> bool {
    let run = value.trim_end_matches('=');
    run.bytes()
        .all(|c| c.is_ascii_alphanumeric() || b"+/".contains(&c))
        && looks_random(run)
}

/// Whether the part of a link after its host holds what is probably a
/// credential of any provider (FU-790).
fn link_token(after_host: &str) -> bool {
    after_host
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
        .any(looks_random)
        || after_host.split(['?', '&', '#', ';']).any(|part| {
            part.split_once('=').is_some_and(|(name, value)| {
                is_random_base64(value) || (names_credential(name) && could_be_credential(value))
            })
        })
}

/// `after_host` as written without the one public id that looks like a
/// secret in a link to `host`, if it holds one: a Google file's
/// (the path segment after the first `d`, `d/e` or `folders`) or a YouTube
/// playlist's (the first `list` parameter). Nowhere else, on no other host,
/// and only when it starts as these ids do.
fn without_known_id(host: &str, after_host: &str) -> Option<String> {
    let before_fragment = after_host.split('#').next()?;
    let path = before_fragment.split('?').next()?;
    let (start, starts): (usize, &[&str]) = match host {
        "docs.google.com" | "drive.google.com" => {
            let after = |marker: &str| path.find(marker).map(|at| at + marker.len());
            let start = after("/d/").or_else(|| after("/folders/"))?;
            let published = path.get(start..)?.starts_with("e/");
            (
                if published { start + 2 } else { start },
                &["1", "0B", "2PACX-"],
            )
        }
        "youtube.com" | "www.youtube.com" | "m.youtube.com" | "youtu.be" => {
            let mut at = path.len() + 1;
            let query = before_fragment.get(at..)?;
            let list = query.split('&').find_map(|part| {
                let start = at;
                at += part.len() + 1;
                part.strip_prefix("list=").map(|_| start + "list=".len())
            })?;
            (list, &["PL", "UU", "OLAK5uy_"])
        }
        _ => return None,
    };
    let rest = before_fragment.get(start..)?;
    let len = rest.find(['/', '?', '&']).unwrap_or(rest.len());
    let id = rest.get(..len)?;
    let known =
        starts.iter().any(|s| id.starts_with(s)) && id.bytes().all(|c| word_char(c) || c == b'-');
    let (before, after) = (after_host.get(..start)?, after_host.get(start + len..)?);
    known.then(|| format!("{before}{after}"))
}

/// Any credential shape in a link URL: the named shapes, as written and
/// percent-decoded (decoding can join a character to a key's end), then,
/// decoded, random-looking tokens and credential-named parameters after the
/// host, [`without_known_id`]. Not [`long_opaque_run`]: a link's long
/// words and hashes are its own.
pub(crate) fn link_shape(url: &str) -> Option<Rule> {
    let decoded = |s: &str| (0..LINK_DECODES).fold(s.to_owned(), |s, _| percent_decoded(&s));
    if let Some(rule) = named_shape(url).or_else(|| named_shape(&decoded(url))) {
        return Some(rule);
    }
    let rest = url.strip_prefix("https://").unwrap_or(url);
    let (host, after_host) = rest.split_at(rest.find(['/', '?', '#']).unwrap_or(rest.len()));
    let read = without_known_id(host, after_host).unwrap_or_else(|| after_host.to_owned());
    link_token(&decoded(&read)).then_some(Rule::LongOpaqueRun)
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
