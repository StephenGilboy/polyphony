//! The Owner's Library config (D-349, D-104): the starting Themes, if any, and
//! which Themes touch security, the starting Source labels and Evidence sites,
//! the private terms the shareable net refuses and the content licence. Only
//! the three starting lists, `themes`, `source_labels` and `evidence_hosts`,
//! may be left out, and nothing has a default that names anyone; the repository holds only
//! synthetic samples. Its numbers are constants (D-451): a config from before
//! may still hold them, and nothing reads them (`UNREAD`).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{Problems, RepertoireError, Rule, field, index};
use crate::handed_in::AgentCaps;
use crate::json::{J, array, object, read, string};
use crate::limits::{
    MAX_AGENT_OPEN_PROPOSALS, MAX_CONFIG_BYTES, MAX_EVIDENCE_HOSTS, MAX_HOST_BYTES,
    MAX_LICENCE_CHARS, MAX_PRIVATE_TERM_CHARS, MAX_PRIVATE_TERMS, MAX_SHELF_NAME_CHARS,
    MAX_SOURCE_LABEL_CHARS, MAX_SOURCE_LABELS, MAX_THEME_CHARS, MAX_VOCABULARY,
};
use crate::synthetic::Synthetic;
use crate::text::Line;

/// A Theme: lowercase letters, digits and `-`, at most
/// [`MAX_THEME_CHARS`].
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Theme(String);

impl Theme {
    /// The Theme's name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks a Theme's spelling (not whether the config names it).
    pub fn check(s: &str) -> Result<Self, Rule> {
        slug(s, MAX_THEME_CHARS).map(|()| Self(s.to_owned()))
    }
}

/// A Shelf's name: lowercase letters, digits and `-`, at most
/// [`MAX_SHELF_NAME_CHARS`].
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct ShelfName(String);

impl ShelfName {
    /// The Shelf's name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks a Shelf name.
    pub fn check(s: &str) -> Result<Self, Rule> {
        slug(s, MAX_SHELF_NAME_CHARS).map(|()| Self(s.to_owned()))
    }
}

/// `[a-z0-9-]{1,max}`, not starting or ending with `-`.
fn slug(s: &str, max: usize) -> Result<(), Rule> {
    if s.is_empty() {
        return Err(Rule::Empty);
    }
    if s.len() > max {
        return Err(Rule::TooLong);
    }
    let ok = s
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if ok && !s.starts_with('-') && !s.ends_with('-') {
        Ok(())
    } else {
        Err(Rule::NotASlug)
    }
}

/// The host of a starting Evidence site: a lowercase DNS name with at least
/// one dot, labels of letters, digits and `-`.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Host(String);

impl Host {
    /// The host name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Checks a host name.
    pub fn check(s: &str) -> Result<Self, Rule> {
        let labels_ok = s.split('.').all(|l| {
            (1..=63).contains(&l.len())
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        });
        // A last label of digits only is an IP address, not a host name.
        let named = s
            .rsplit('.')
            .next()
            .is_some_and(|l| !l.bytes().all(|b| b.is_ascii_digit()));
        if s.len() <= MAX_HOST_BYTES && s.contains('.') && labels_ok && named {
            Ok(Self(s.to_owned()))
        } else {
            Err(Rule::NotAHost)
        }
    }
}

/// A project label the Owner chooses for a Lesson's source (D-344).
pub type SourceLabel = Line<MAX_SOURCE_LABEL_CHARS>;
/// A word or name the shareable net refuses (D-347).
pub type PrivateTerm = Line<MAX_PRIVATE_TERM_CHARS>;
/// The content licence's name (D-104).
pub type Licence = Line<MAX_LICENCE_CHARS>;

/// The Library config. Only [`check_config`] makes one. Its `Debug` leaves
/// out the private terms, so a log line never holds them.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct RepertoireConfig {
    themes: Vec<Theme>,
    security_themes: Vec<Theme>,
    source_labels: Vec<SourceLabel>,
    evidence_hosts: Vec<Host>,
    private_terms: Vec<PrivateTerm>,
    content_licence: Licence,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    agent_caps: Option<AgentCaps>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    synthetic: bool,
}

impl RepertoireConfig {
    /// The starting Themes (D-401): listed before any Lesson uses them. May
    /// be empty.
    pub fn themes(&self) -> &[Theme] {
        &self.themes
    }
    /// The Themes that touch a security control (D-346 item 3), whether or
    /// not they are starting Themes too.
    pub fn security_themes(&self) -> &[Theme] {
        &self.security_themes
    }
    /// Whether the Owner's config names `theme`. Any other is an agent's
    /// words, and gets the checks in `theme_nets.rs`.
    pub(crate) fn names(&self, theme: &Theme) -> bool {
        self.themes.contains(theme) || self.security_themes.contains(theme)
    }
    /// The starting Source labels (D-450): known before any Lesson uses them.
    /// May be empty.
    pub fn source_labels(&self) -> &[SourceLabel] {
        &self.source_labels
    }
    /// The hosts of the starting Evidence sites (D-451): known before any
    /// Lesson links to them. May be empty.
    pub fn evidence_hosts(&self) -> &[Host] {
        &self.evidence_hosts
    }
    /// The private terms.
    pub fn private_terms(&self) -> &[PrivateTerm] {
        &self.private_terms
    }
    /// The content licence.
    pub fn content_licence(&self) -> &Licence {
        &self.content_licence
    }
    /// The caps on what agents hand in. With none, `repertoire.propose` is
    /// closed.
    pub fn agent_caps(&self) -> Option<&AgentCaps> {
        self.agent_caps.as_ref()
    }
    /// The same config with no private terms, for a check that runs without
    /// them first (D-465).
    pub(crate) fn without_private_terms(&self) -> Self {
        Self {
            private_terms: Vec::new(),
            ..self.clone()
        }
    }
}

impl std::fmt::Debug for RepertoireConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RepertoireConfig")
            .field("themes", &self.themes)
            .field("security_themes", &self.security_themes)
            .field("source_labels", &self.source_labels)
            .field("evidence_hosts", &self.evidence_hosts)
            .field(
                "private_terms",
                &format_args!("[{} hidden]", self.private_terms.len()),
            )
            .field("content_licence", &self.content_licence)
            .field(
                "agent_caps",
                &self.agent_caps.map(|_| format_args!("[hidden]")),
            )
            .field("synthetic", &self.synthetic)
            .finish()
    }
}

impl Synthetic for RepertoireConfig {
    fn is_synthetic(&self) -> bool {
        self.synthetic
    }
}

const REQUIRED: &[&str] = &["security_themes", "private_terms", "content_licence"];
/// The numbers a config held before they were constants (D-451). Taken, so
/// that a stored config still works and older code can be rolled back to, and
/// never read, whatever they hold. FU-1006 refuses them again.
const UNREAD: [&str; 4] = [
    "shelf_expiry_days",
    "max_open_proposals",
    "max_import_batch",
    "approval_expiry_minutes",
];
/// The members of `agent_caps`, every one required.
const AGENT_CAPS: [&str; 4] = [
    "proposals_per_day",
    "open_proposals",
    "tries_per_day",
    "private_refusals_per_day",
];
const OPTIONAL: &[&str] = &[
    "themes",
    "source_labels",
    "evidence_hosts",
    "agent_caps",
    "synthetic",
    UNREAD[0],
    UNREAD[1],
    UNREAD[2],
    UNREAD[3],
];
const KNOWN: &[&str] = &[
    "themes",
    "security_themes",
    "source_labels",
    "evidence_hosts",
    "private_terms",
    "content_licence",
    "agent_caps",
    AGENT_CAPS[0],
    AGENT_CAPS[1],
    AGENT_CAPS[2],
    AGENT_CAPS[3],
    "synthetic",
    UNREAD[0],
    UNREAD[1],
    UNREAD[2],
    UNREAD[3],
];

/// Reads the config from bytes: the strict reader, then every field. Every
/// problem comes back with its path and rule, never the value.
pub fn check_config(bytes: &[u8]) -> Result<RepertoireConfig, Vec<RepertoireError>> {
    let v = read(bytes, MAX_CONFIG_BYTES, KNOWN)?;
    let mut p = Problems::new();
    let config = config(&mut p, &v);
    match config {
        Some(c) if p.is_empty() => Ok(c),
        _ => Err(p.into_vec()),
    }
}

fn config(p: &mut Problems, v: &J) -> Option<RepertoireConfig> {
    let obj = object(p, v, "$", REQUIRED, OPTIONAL)?;
    // A missing field is already reported by `object`.
    let themes = match obj.get("themes") {
        None => Some(Vec::new()),
        Some(v) => list(p, v, "$.themes", MAX_VOCABULARY, 0, Theme::check),
    };
    let security_themes = obj
        .get("security_themes")
        .and_then(|v| list(p, v, "$.security_themes", MAX_VOCABULARY, 0, Theme::check));
    let source_labels = match obj.get("source_labels") {
        None => Some(Vec::new()),
        Some(v) => list(
            p,
            v,
            "$.source_labels",
            MAX_SOURCE_LABELS,
            0,
            SourceLabel::check,
        ),
    };
    let evidence_hosts = match obj.get("evidence_hosts") {
        None => Some(Vec::new()),
        Some(v) => list(p, v, "$.evidence_hosts", MAX_EVIDENCE_HOSTS, 0, Host::check),
    };
    let private_terms = obj.get("private_terms").and_then(|v| {
        list(
            p,
            v,
            "$.private_terms",
            MAX_PRIVATE_TERMS,
            0,
            PrivateTerm::check,
        )
    });
    let content_licence = obj
        .get("content_licence")
        .and_then(|v| one(p, v, "$.content_licence", Licence::check));
    let agent_caps = match obj.get("agent_caps") {
        None => Some(None),
        Some(v) => agent_caps(p, v).map(Some),
    };
    let synthetic = match obj.get("synthetic") {
        None => false,
        Some(J::Bool(b)) => *b,
        Some(_) => {
            p.push(RepertoireError::new(
                field("$", "synthetic"),
                Rule::WrongType,
            ));
            false
        }
    };
    Some(RepertoireConfig {
        themes: themes?,
        security_themes: security_themes?,
        source_labels: source_labels?,
        evidence_hosts: evidence_hosts?,
        private_terms: private_terms?,
        content_licence: content_licence?,
        agent_caps: agent_caps?,
        synthetic,
    })
}

/// The caps on what agents hand in: four whole numbers from 1 up. Agents'
/// open Proposals leave an import its room ([`MAX_AGENT_OPEN_PROPOSALS`]), and
/// a day has at least as many tries as Proposals and as refusals for a private
/// term. A number is never in an answer, only its place.
fn agent_caps(p: &mut Problems, v: &J) -> Option<AgentCaps> {
    const AT: &str = "$.agent_caps";
    let obj = object(p, v, AT, &AGENT_CAPS, &[])?;
    let [proposals, open, tries, refusals] = AGENT_CAPS.map(|name| {
        let n = match obj.get(name)? {
            J::Number(n) => n.and_then(|n| u32::try_from(n).ok()).filter(|n| *n > 0),
            _ => {
                p.push(RepertoireError::new(field(AT, name), Rule::WrongType));
                return None;
            }
        };
        if n.is_none() {
            p.push(RepertoireError::new(field(AT, name), Rule::OutOfRange));
        }
        n
    });
    let caps = AgentCaps {
        proposals_per_day: proposals?,
        open_proposals: open?,
        tries_per_day: tries?,
        private_refusals_per_day: refusals?,
    };
    for (name, fits) in [
        (
            AGENT_CAPS[1],
            caps.open_proposals <= MAX_AGENT_OPEN_PROPOSALS,
        ),
        (AGENT_CAPS[2], caps.tries_per_day >= caps.proposals_per_day),
        (
            AGENT_CAPS[3],
            caps.private_refusals_per_day <= caps.tries_per_day,
        ),
    ] {
        if !fits {
            p.push(RepertoireError::new(field(AT, name), Rule::OutOfRange));
        }
    }
    Some(caps)
}

/// A list of `min..=max` checked, distinct items.
fn list<T: Ord + Clone>(
    p: &mut Problems,
    v: &J,
    path: &str,
    max: usize,
    min: usize,
    check: impl Fn(&str) -> Result<T, Rule>,
) -> Option<Vec<T>> {
    let items = array(p, v, path, max)?;
    if items.len() < min {
        p.push(RepertoireError::new(path, Rule::TooFew));
        return None;
    }
    let mut out = Vec::with_capacity(items.len());
    let mut seen = BTreeSet::new();
    let mut ok = true;
    for (i, item) in items.iter().enumerate() {
        let at = index(path, i);
        match one(p, item, &at, &check) {
            Some(t) if seen.insert(t.clone()) => out.push(t),
            Some(_) => {
                p.push(RepertoireError::new(at, Rule::DuplicateEntry));
                ok = false;
            }
            None => ok = false,
        }
    }
    ok.then_some(out)
}

/// One checked string.
fn one<T>(
    p: &mut Problems,
    v: &J,
    path: &str,
    check: impl Fn(&str) -> Result<T, Rule>,
) -> Option<T> {
    let s = string(p, v, path)?;
    match check(s) {
        Ok(t) => Some(t),
        Err(rule) => {
            p.push(RepertoireError::new(path, rule));
            None
        }
    }
}
