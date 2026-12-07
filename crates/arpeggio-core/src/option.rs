//! Options. Stub: nothing is accepted yet.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::RankingError;
use crate::ids::{CriterionId, NumberName, OptionId};
use crate::rubric::{Rubric, Score};
use crate::text::{Evidence, Label, Link};

/// Who gave a Criterion score.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SetBy {
    /// The caller's model.
    Agent,
    /// A person.
    Person,
}

/// A score for one Option and one Judged criterion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct CriterionScore {
    /// The Criterion.
    criterion: CriterionId,
    /// The score.
    score: Score,
    /// Evidence.
    evidence: Option<Evidence>,
    /// Whether it is a Guess.
    guess: bool,
    /// Who gave it.
    set_by: SetBy,
}

impl CriterionScore {
    /// The Criterion.
    pub fn criterion(&self) -> &CriterionId {
        &self.criterion
    }
}

/// One thing being ranked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct RankOption {
    /// Its id.
    id: OptionId,
    /// Its label.
    label: Label,
    /// Its link.
    link: Option<Link>,
    /// Its numbers.
    numbers: BTreeMap<NumberName, i64>,
    /// Its scores.
    scores: Vec<CriterionScore>,
}

impl RankOption {
    /// Its scores.
    pub fn scores(&self) -> &[CriterionScore] {
        &self.scores
    }
}

/// The Options being ranked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Options(Vec<RankOption>);

impl Options {
    /// The Options.
    pub fn as_slice(&self) -> &[RankOption] {
        &self.0
    }

    pub(crate) fn from_checked(options: Vec<RankOption>) -> Self {
        Self(options)
    }
}

/// Checks Options' JSON (stub: refuses everything, naming nothing).
pub fn check_options(_rubric: &Rubric, _json: &str) -> Result<Options, Vec<RankingError>> {
    Err(Vec::new())
}
