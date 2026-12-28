//! The Contract version: the Counterpoint semver a Tool manifest declares.

use std::borrow::Cow;
use std::fmt;
use std::str::FromStr;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::CounterpointError;

/// A Contract version, `MAJOR.MINOR.PATCH`: decimal numbers up to 65535, no
/// leading zeros, no pre-release or build part.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct ContractVersion {
    /// Major version.
    pub major: u16,
    /// Minor version.
    pub minor: u16,
    /// Patch version.
    pub patch: u16,
}

/// The Contract version this build of Counterpoint speaks: the crate's own
/// version, read at compile time.
///
/// While the Contract is `0.y`, each minor version is its own compatibility
/// class, so a minor bump makes every Worker refuse the others until all
/// are redeployed. A change takes a minor bump when it adds to what the
/// manifest says (an older Cadence refuses the new fields); a change that
/// adds nothing to the manifest and that an older peer already fails
/// closed on is a patch. 0.2.1 (CTR-0010) added the `input_required` Tool
/// result: an older Cadence answers it with the generic failure, and an
/// older Motif never sends it. 0.2.2 (CTR-0011) says a Motif reads claims
/// that name their call. No other claims are signed any more, and an older
/// Motif refuses that field, so [`NAMED_CALL_SINCE`] is a floor inside the
/// class. 0.2.3 (FUG-0018) lets a form have no fields, for a plain yes or
/// no: an older Cadence refuses such a form, so nobody is asked.
/// 0.2.4 (FUG-0019) adds the Reach `Page`: an older peer doesn't know such a
/// Scope, so it grants none and refuses claims that carry one. 0.2.5
/// (CAD-0014) adds the Scopes of the Owner's pages and their one shape of
/// claims, which an older peer refuses in the same way.
pub const CONTRACT_VERSION: ContractVersion = ContractVersion {
    major: or_zero(parse_u16(env!("CARGO_PKG_VERSION_MAJOR"))),
    minor: or_zero(parse_u16(env!("CARGO_PKG_VERSION_MINOR"))),
    patch: or_zero(parse_u16(env!("CARGO_PKG_VERSION_PATCH"))),
};

/// The first Contract version whose Motifs read claims that name their call
/// (CTR-0011, D-409), and so the oldest Cadence binds. Its own constant, not
/// [`CONTRACT_VERSION`], so a later patch doesn't move it.
pub const NAMED_CALL_SINCE: ContractVersion = ContractVersion {
    major: 0,
    minor: 2,
    patch: 2,
};

// A malformed or pre-release crate version is a compile error, so the
// fallback in `or_zero` is never used at run time.
const _: () = assert!(
    parse_u16(env!("CARGO_PKG_VERSION_MAJOR")).is_some()
        && parse_u16(env!("CARGO_PKG_VERSION_MINOR")).is_some()
        && parse_u16(env!("CARGO_PKG_VERSION_PATCH")).is_some()
        && env!("CARGO_PKG_VERSION_PRE").is_empty()
);

const fn or_zero(v: Option<u16>) -> u16 {
    match v {
        Some(v) => v,
        None => 0,
    }
}

/// A decimal `u16`: ASCII digits only, not empty, no leading zero unless the
/// value is `0`, no overflow.
const fn parse_u16(s: &str) -> Option<u16> {
    let b = s.as_bytes();
    if b.is_empty() || (b.len() > 1 && b[0] == b'0') {
        return None;
    }
    let mut value: u16 = 0;
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if !c.is_ascii_digit() {
            return None;
        }
        value = match value.checked_mul(10) {
            Some(v) => v,
            None => return None,
        };
        value = match value.checked_add((c - b'0') as u16) {
            Some(v) => v,
            None => return None,
        };
        i += 1;
    }
    Some(value)
}

impl ContractVersion {
    /// Whether two Contract versions are in the same compatibility class:
    /// equal major from 1.0, equal major and minor for 0.y (y >= 1),
    /// identical for 0.0.z.
    ///
    /// This is not Cargo's one-way caret rule: it is symmetric (and
    /// reflexive and transitive), so a newer Cadence and an older Motif in the
    /// same class accept each other. A manifest that uses a field from a newer
    /// minor version still fails to parse (unknown fields are refused) before
    /// its version is compared, which fails closed.
    ///
    /// The class alone doesn't decide whether Cadence binds a Motif: there is
    /// a floor inside it too ([`NAMED_CALL_SINCE`], D-409).
    ///
    /// ```
    /// use counterpoint::ContractVersion;
    ///
    /// let v = |s: &str| ContractVersion::try_from(s).unwrap();
    /// assert!(v("1.2.0").is_compatible_with(&v("1.9.3")));
    /// assert!(!v("1.2.0").is_compatible_with(&v("2.0.0")));
    /// assert!(v("0.3.1").is_compatible_with(&v("0.3.0")));
    /// assert!(!v("0.3.1").is_compatible_with(&v("0.4.0")));
    /// assert!(!v("0.0.1").is_compatible_with(&v("0.0.2")));
    /// ```
    pub fn is_compatible_with(&self, other: &ContractVersion) -> bool {
        if self.major != other.major {
            false
        } else if self.major > 0 {
            true
        } else if self.minor != other.minor {
            false
        } else if self.minor > 0 {
            true
        } else {
            self.patch == other.patch
        }
    }

    /// Whether Cadence binds a Motif that declares this version: compatible
    /// with [`CONTRACT_VERSION`], and not below [`NAMED_CALL_SINCE`]. The one
    /// rule for every manifest: `BoundMotifs::accept_manifest` and
    /// `judge_probe` share it, so a Motif never shows as Online whose Tools
    /// can't be called, and so do `OwnTools::from_json` and the Tool and view
    /// filters.
    pub(crate) fn is_bindable(&self) -> bool {
        self.is_compatible_with(&CONTRACT_VERSION) && *self >= NAMED_CALL_SINCE
    }

    fn parse(s: &str) -> Option<Self> {
        let mut parts = s.split('.');
        let major = parse_u16(parts.next()?)?;
        let minor = parse_u16(parts.next()?)?;
        let patch = parse_u16(parts.next()?)?;
        if parts.next().is_some() {
            return None;
        }
        Some(Self {
            major,
            minor,
            patch,
        })
    }
}

impl TryFrom<&str> for ContractVersion {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        Self::parse(s).ok_or_else(|| CounterpointError::invalid_name("ContractVersion", s))
    }
}

impl TryFrom<String> for ContractVersion {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        Self::try_from(s.as_str())
    }
}

impl FromStr for ContractVersion {
    type Err = CounterpointError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::try_from(s)
    }
}

impl From<ContractVersion> for String {
    fn from(v: ContractVersion) -> String {
        v.to_string()
    }
}

impl fmt::Display for ContractVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

/// One `u16` with no leading zero, as a regular expression.
macro_rules! u16_pattern {
    () => {
        "(0|[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])"
    };
}

impl JsonSchema for ContractVersion {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("ContractVersion")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "MAJOR.MINOR.PATCH, each 0..=65535 with no leading zeros.",
            "type": "string",
            "pattern": concat!("^", u16_pattern!(), "\\.", u16_pattern!(), "\\.", u16_pattern!(), "$"),
            "maxLength": 17,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::parse_u16;

    #[test]
    fn the_version_number_parser_accepts_zero_and_the_largest_u16() {
        assert_eq!(parse_u16("0"), Some(0));
        assert_eq!(parse_u16("65535"), Some(65535));
        assert_eq!(parse_u16("10"), Some(10));
    }

    #[test]
    fn the_version_number_parser_refuses_overflow_leading_zeros_and_non_digits() {
        for s in [
            "65536", "99999", "01", "00", "", "1a", "-1", "+1", " 1", "1 ",
        ] {
            assert_eq!(parse_u16(s), None, "{s:?}");
        }
    }
}
