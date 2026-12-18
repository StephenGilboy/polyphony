//! Synthetic fixtures stay out of deployed environments.
//!
//! A config or Proposal written for tests carries `"synthetic": true`. The
//! marker is part of the checked value, so re-serialising it keeps it, and
//! [`deployable`] refuses a synthetic value anywhere but `local` and
//! `staging` (REP-0001 plan).

use serde::Serialize;

use crate::error::Rule;

/// Where a value is about to be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Environment {
    /// A developer's machine and the tests.
    Local,
    /// Staging (D-46).
    Staging,
    /// Production.
    Production,
}

impl Environment {
    /// Reads an environment's name; anything else is refused.
    pub fn parse(s: &str) -> Result<Self, Rule> {
        match s {
            "local" => Ok(Self::Local),
            "staging" => Ok(Self::Staging),
            "production" => Ok(Self::Production),
            _ => Err(Rule::WrongType),
        }
    }
}

/// A checked value that may be a synthetic fixture.
pub trait Synthetic {
    /// Whether the value was marked synthetic.
    fn is_synthetic(&self) -> bool;
}

/// Refuses a synthetic value for production.
pub fn deployable(value: &impl Synthetic, env: Environment) -> Result<(), Rule> {
    if value.is_synthetic() && env == Environment::Production {
        Err(Rule::SyntheticInDeployed)
    } else {
        Ok(())
    }
}
