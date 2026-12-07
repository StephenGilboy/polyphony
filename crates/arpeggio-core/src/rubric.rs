//! Rubrics. Stub: nothing is accepted yet.

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::RankingError;
use crate::ids::{CriterionId, MustHaveId};

/// A weight, 0 to 100.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Weight(u8);

impl Weight {
    /// The weight as a number.
    pub fn value(self) -> u8 {
        self.0
    }
}

/// A Judged score, 0 to 5.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Score(u8);

impl Score {
    /// The score as a number.
    pub fn value(self) -> u8 {
        self.0
    }
}

/// One thing that matters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Criterion {
    /// Its id.
    id: CriterionId,
}

/// A rule an Option must meet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MustHave {
    /// Its id.
    id: MustHaveId,
}

/// What matters, written down.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Rubric {
    /// The Criteria.
    criteria: Vec<Criterion>,
    /// The Must-haves.
    must_haves: Vec<MustHave>,
}

/// A Rubric's canonical bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CanonicalBytes(Vec<u8>);

impl CanonicalBytes {
    /// The bytes.
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    /// The bytes, owned.
    pub fn into_vec(self) -> Vec<u8> {
        self.0
    }
}

/// Checks a Rubric's JSON (stub: refuses everything, naming nothing).
pub fn check_rubric(_json: &str) -> Result<(Rubric, CanonicalBytes), Vec<RankingError>> {
    Err(Vec::new())
}
