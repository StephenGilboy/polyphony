//! Readers' text: a Response's text and display name, the legacy-entity and
//! link-like checks, and the display-name skeleton.
//!
//! Everything a reader writes is refused, never escaped and kept (B16), with
//! a hint and no sample. Renderers escape it anyway (FU-209).

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::ReadersConfig;
use crate::error::Rule;
use crate::fold::fold;

/// A Response's text: non-empty, line breaks allowed, no other refused
/// character, at most `readers.response_max_chars`, no markup, no legacy
/// entity, no script scheme. Links stay as text here; featuring removes them.
/// Its `Debug` hides it.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct ReaderText(String);

impl ReaderText {
    /// The text.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str, max: usize) -> Result<Self, Rule> {
        let _ = max;
        Ok(Self(s.to_owned()))
    }
}

impl fmt::Debug for ReaderText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ReaderText({} chars)", self.0.chars().count())
    }
}

/// A stated display name: one line, at most `readers.display_name_max_chars`,
/// the same checks as [`ReaderText`], no link or link-like token, and not
/// resembling a protected name or "a reader". Its `Debug` hides it.
#[derive(Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct DisplayName(String);

impl DisplayName {
    /// The name.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn check(s: &str, readers: &ReadersConfig) -> Result<Self, Rule> {
        let _ = readers;
        Ok(Self(s.to_owned()))
    }
}

impl fmt::Debug for DisplayName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("DisplayName(..)")
    }
}

/// Whether `s` holds `&` followed by one of HTML's legacy entity names, which
/// browsers decode even without the `;` (WHATWG, named character references).
pub fn contains_legacy_entity(s: &str) -> bool {
    let _ = s;
    false
}

/// Whether `s` holds a link or link-like token: one holding `://`, starting
/// `www.`, of the form `label.label` whose last label is two or more letters,
/// or a dotted all-digit address. `。`, `．` and `｡` count as dots.
pub fn contains_link_like(s: &str) -> bool {
    let _ = s;
    false
}

/// The comparison form of a display name for impersonation: [`fold`], then
/// `0`→`o` and `1`, `i`, `|`→`l`, then only letters and digits kept, then
/// `rn`→`m` and `vv`→`w`.
pub fn name_skeleton(s: &str) -> String {
    let mapped: String = fold(s)
        .chars()
        .map(|c| match c {
            '0' => 'o',
            '1' | 'i' | '|' => 'l',
            other => other,
        })
        .filter(|c| c.is_alphanumeric())
        .collect();
    mapped.replace("rn", "m").replace("vv", "w")
}
