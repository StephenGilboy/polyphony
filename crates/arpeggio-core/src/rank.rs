//! Rankings and Explanations. Stub: nothing is ranked yet.

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{RankingError, Rule};
use crate::ids::{CriterionId, MustHaveId, OptionId};
use crate::option::{Options, SetBy};
use crate::rubric::{Rubric, Score, Weight};
use crate::score::{Points, Tier, Total};
use crate::text::{Evidence, Label};

/// The Options in order: by Tier, then Total (highest first), then fewer
/// Guesses, then Option id, so every Ranking is fully determined by its input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Ranking {
    /// One entry per Option, in order.
    pub entries: Vec<RankingEntry>,
}

/// One Option's place in a Ranking.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct RankingEntry {
    /// 1 for the first.
    pub place: u32,
    /// The Option.
    pub option: OptionId,
    /// Its label.
    pub label: Label,
    /// Its Tier.
    pub tier: Tier,
    /// Its exact Total.
    pub total: Total,
    /// Must-haves it fails, by id.
    pub failed: Vec<MustHaveId>,
    /// Must-haves it lacks the data for, by id.
    pub unknown: Vec<MustHaveId>,
    /// Criteria with no score or number, counted as 0 Points, by id.
    pub missing: Vec<CriterionId>,
    /// Scores in effect marked as Guesses, on Criteria with weight above 0.
    pub guesses: u32,
}

/// Which kind of Criterion a line explains.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CriterionKindName {
    /// Scored 0 to 5.
    Judged,
    /// Computed from a number.
    Numeric,
}

/// One Criterion's part in an Option's Total.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct CriterionLine {
    /// The Criterion.
    pub criterion: CriterionId,
    /// Judged or Numeric.
    pub kind: CriterionKindName,
    /// Its weight.
    pub weight: Weight,
    /// Its Points, 0 when missing.
    pub points: Points,
    /// The Judged score in effect.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<Score>,
    /// The number a Numeric criterion read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number: Option<i64>,
    /// weight × Points ÷ (5 × Σweight): its share of the Total.
    pub contribution: Total,
    /// The Evidence of the score in effect.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Evidence>,
    /// Whether the score in effect is a Guess.
    pub guess: bool,
    /// Who set the score in effect.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set_by: Option<SetBy>,
    /// Whether a person's score is in effect over an agent's proposal. An
    /// Explanation built from a Public view always says `false`: the Public
    /// view holds only the score in effect.
    pub overrides_agent: bool,
    /// Whether there was no score or number.
    pub missing: bool,
}

/// Whether an Option meets a Must-have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MustHaveResult {
    /// It is met.
    Met,
    /// It is not met.
    Failed,
    /// The score or number it needs is missing.
    Unknown,
}

/// One Must-have's result for an Option.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MustHaveLine {
    /// The Must-have.
    pub must_have: MustHaveId,
    /// Met, failed or unknown.
    pub result: MustHaveResult,
}

/// One Option's place, explained Criterion by Criterion and Must-have by
/// Must-have.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Explanation {
    /// The Option.
    pub option: OptionId,
    /// Its label.
    pub label: Label,
    /// Its place in the Ranking.
    pub place: u32,
    /// Its Tier.
    pub tier: Tier,
    /// Its exact Total.
    pub total: Total,
    /// Its Guess count.
    pub guesses: u32,
    /// Each Criterion, by id.
    pub criteria: Vec<CriterionLine>,
    /// Each Must-have, by id.
    pub must_haves: Vec<MustHaveLine>,
}

/// Ranks Options against a Rubric (stub: an empty Ranking).
pub fn rank(_rubric: &Rubric, _options: &Options) -> Ranking {
    Ranking {
        entries: Vec::new(),
    }
}

/// Explains one Option's place (stub: never finds it).
pub fn explain(
    _rubric: &Rubric,
    _options: &Options,
    _option: &OptionId,
) -> Result<Explanation, RankingError> {
    Err(RankingError::new("$", Rule::UnknownOption))
}
