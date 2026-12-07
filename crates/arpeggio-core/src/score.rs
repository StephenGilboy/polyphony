//! Points, Totals and Tiers. Stub.

use schemars::JsonSchema;
use serde::Serialize;

/// A Criterion score in whole hundredths.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Points(u16);

impl Points {
    /// The Points as a number.
    pub fn value(self) -> u16 {
        self.0
    }
}

/// An exact rational between 0 and 100.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
pub struct Total {
    /// The numerator.
    numerator: u64,
    /// The denominator.
    denominator: u64,
}

impl Total {
    /// The numerator.
    pub fn numerator(&self) -> u64 {
        self.numerator
    }

    /// The denominator.
    pub fn denominator(&self) -> u64 {
        self.denominator
    }

    /// For display (stub).
    pub fn display(&self) -> String {
        String::new()
    }
}

/// Passing, Unknown or Failing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Tier {
    /// Every Must-have is met.
    Passing,
    /// None failed, some lack data.
    Unknown,
    /// At least one failed.
    Failing,
}
