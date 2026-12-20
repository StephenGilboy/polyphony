//! The Panel policy (CTR-0009, D-384): how long a Panel's last good Copy is
//! fresh, and how long it may be shown at all. Both come from config, as the
//! Health policy's times do; no time is a constant in the crate.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::error::CounterpointError;

/// The Panel policy's values as they come from config, before they are
/// checked. Build a [`PanelPolicy`] from them with [`PanelPolicy::new`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(rename = "PanelPolicy")]
pub struct PanelPolicyFields {
    /// A Copy at most this old, in seconds, is shown as Fresh when the read
    /// gave no answer or was not made.
    pub copy_fresh_secs: u64,
    /// A Copy older than this, in seconds, is never shown. Above
    /// `copy_fresh_secs`.
    pub copy_stale_secs: u64,
}

/// The checked Panel policy: neither time is zero and the stale limit is
/// above the fresh time, so a typo can't make every Copy stale or serve one
/// forever. Deserialising runs the same checks.
///
/// ```
/// use counterpoint::{PanelPolicy, PanelPolicyFields};
///
/// assert!(PanelPolicy::new(PanelPolicyFields { copy_fresh_secs: 60, copy_stale_secs: 3_600 }).is_ok());
/// assert!(PanelPolicy::new(PanelPolicyFields { copy_fresh_secs: 60, copy_stale_secs: 60 }).is_err());
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "PanelPolicyFields", into = "PanelPolicyFields")]
pub struct PanelPolicy(PanelPolicyFields);

impl PanelPolicy {
    /// A Panel policy, refused (`InvalidPanelPolicy`) if either time is
    /// zero or `copy_stale_secs` is not above `copy_fresh_secs`.
    pub fn new(f: PanelPolicyFields) -> Result<Self, CounterpointError> {
        let refuse = |why| Err(CounterpointError::InvalidPanelPolicy(why));
        if f.copy_fresh_secs == 0 {
            return refuse("copy_fresh_secs is zero");
        }
        if f.copy_stale_secs == 0 {
            return refuse("copy_stale_secs is zero");
        }
        if f.copy_stale_secs <= f.copy_fresh_secs {
            return refuse("copy_stale_secs is not above copy_fresh_secs");
        }
        Ok(Self(f))
    }

    /// How old a Copy may be and still be Fresh, in seconds.
    pub fn copy_fresh_secs(&self) -> u64 {
        self.0.copy_fresh_secs
    }

    /// How old a Copy may be and still be shown, in seconds.
    pub fn copy_stale_secs(&self) -> u64 {
        self.0.copy_stale_secs
    }
}

impl TryFrom<PanelPolicyFields> for PanelPolicy {
    type Error = CounterpointError;
    fn try_from(f: PanelPolicyFields) -> Result<Self, Self::Error> {
        Self::new(f)
    }
}

impl From<PanelPolicy> for PanelPolicyFields {
    fn from(p: PanelPolicy) -> Self {
        p.0
    }
}
