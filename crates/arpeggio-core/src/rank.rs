//! Rankings and Explanations.

use std::num::NonZeroU64;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{RankingError, Rule};
use crate::ids::{CriterionId, MustHaveId, OptionId};
use crate::option::{Options, RankOption, SetBy};
use crate::rubric::{CriterionKind, MustHaveRule, Rubric, Score, Weight};
use crate::score::{Points, Tier, Total, effective_score};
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

/// Everything about one Option against one Rubric.
struct Assessment<'a> {
    option: &'a RankOption,
    tier: Tier,
    total: Total,
    failed: Vec<MustHaveId>,
    unknown: Vec<MustHaveId>,
    missing: Vec<CriterionId>,
    guesses: u32,
    lines: Vec<CriterionLine>,
    must_haves: Vec<MustHaveLine>,
}

fn assess<'a>(rubric: &Rubric, option: &'a RankOption) -> Assessment<'a> {
    let weight_sum: u64 = rubric
        .criteria()
        .iter()
        .map(|c| u64::from(c.weight().value()))
        .sum();
    let denominator = NonZeroU64::new(5 * weight_sum);
    let share = |n: u64| denominator.map_or(Total::ZERO, |d| Total::new(n, d));
    let mut numerator: u64 = 0;
    let mut missing = Vec::new();
    let mut guesses: u32 = 0;
    let mut lines = Vec::new();
    for c in rubric.criteria() {
        let weight = c.weight();
        let w = u64::from(weight.value());
        let mut line = CriterionLine {
            criterion: c.id().clone(),
            kind: CriterionKindName::Judged,
            weight,
            points: Points::ZERO,
            score: None,
            number: None,
            contribution: Total::ZERO,
            evidence: None,
            guess: false,
            set_by: None,
            overrides_agent: false,
            missing: false,
        };
        match c.kind() {
            CriterionKind::Judged { id, .. } => match effective_score(option, id) {
                Some((s, overrides)) => {
                    line.points = Points::judged(s.score());
                    line.score = Some(s.score());
                    line.evidence = s.evidence().cloned();
                    line.guess = s.guess();
                    line.set_by = Some(s.set_by());
                    line.overrides_agent = overrides;
                    if s.guess() && w > 0 {
                        guesses += 1;
                    }
                }
                None => line.missing = true,
            },
            CriterionKind::Numeric {
                number,
                zero_at,
                five_at,
                ..
            } => {
                line.kind = CriterionKindName::Numeric;
                match option.numbers().get(number) {
                    Some(n) => {
                        line.points = Points::numeric(*n, *zero_at, *five_at);
                        line.number = Some(*n);
                    }
                    None => line.missing = true,
                }
            }
        }
        if line.missing {
            missing.push(c.id().clone());
        }
        let part = w * u64::from(line.points.value());
        numerator += part;
        line.contribution = share(part);
        lines.push(line);
    }
    let mut failed = Vec::new();
    let mut unknown = Vec::new();
    let mut must_haves = Vec::new();
    for m in rubric.must_haves() {
        let result = match m.rule() {
            MustHaveRule::MinScore { criterion, min } => {
                match lines.iter().find(|l| &l.criterion == criterion) {
                    Some(l) if !l.missing => {
                        if l.points.value() >= 100 * u16::from(min.value()) {
                            MustHaveResult::Met
                        } else {
                            MustHaveResult::Failed
                        }
                    }
                    _ => MustHaveResult::Unknown,
                }
            }
            MustHaveRule::AtLeast { number, value } => match option.numbers().get(number) {
                Some(n) if n >= value => MustHaveResult::Met,
                Some(_) => MustHaveResult::Failed,
                None => MustHaveResult::Unknown,
            },
            MustHaveRule::AtMost { number, value } => match option.numbers().get(number) {
                Some(n) if n <= value => MustHaveResult::Met,
                Some(_) => MustHaveResult::Failed,
                None => MustHaveResult::Unknown,
            },
        };
        match result {
            MustHaveResult::Failed => failed.push(m.id().clone()),
            MustHaveResult::Unknown => unknown.push(m.id().clone()),
            MustHaveResult::Met => {}
        }
        must_haves.push(MustHaveLine {
            must_have: m.id().clone(),
            result,
        });
    }
    let tier = if !failed.is_empty() {
        Tier::Failing
    } else if !unknown.is_empty() {
        Tier::Unknown
    } else {
        Tier::Passing
    };
    // The Rubric's lists are sorted by id, so these are too; sorting again
    // keeps the promise even for a Rubric built another way.
    failed.sort();
    unknown.sort();
    missing.sort();
    Assessment {
        option,
        tier,
        total: share(numerator),
        failed,
        unknown,
        missing,
        guesses,
        lines,
        must_haves,
    }
}

fn ordered<'a>(rubric: &Rubric, options: &'a Options) -> Vec<Assessment<'a>> {
    let mut all: Vec<Assessment<'a>> = options
        .as_slice()
        .iter()
        .map(|o| assess(rubric, o))
        .collect();
    all.sort_by(|a, b| {
        b.tier
            .cmp(&a.tier)
            .then(b.total.cmp(&a.total))
            .then(a.guesses.cmp(&b.guesses))
            .then(a.option.id().cmp(b.option.id()))
    });
    all
}

fn place(i: usize) -> u32 {
    u32::try_from(i + 1).unwrap_or(u32::MAX)
}

/// Ranks Options against a Rubric. Total over any checked Rubric and Options:
/// it never divides by zero and never overflows.
pub fn rank(rubric: &Rubric, options: &Options) -> Ranking {
    let entries = ordered(rubric, options)
        .into_iter()
        .enumerate()
        .map(|(i, a)| RankingEntry {
            place: place(i),
            option: a.option.id().clone(),
            label: a.option.label().clone(),
            tier: a.tier,
            total: a.total,
            failed: a.failed,
            unknown: a.unknown,
            missing: a.missing,
            guesses: a.guesses,
        })
        .collect();
    Ranking { entries }
}

/// Explains one Option's place. `unknown_option` at `$.option` if it isn't
/// among the Options.
pub fn explain(
    rubric: &Rubric,
    options: &Options,
    option: &OptionId,
) -> Result<Explanation, RankingError> {
    ordered(rubric, options)
        .into_iter()
        .enumerate()
        .find(|(_, a)| a.option.id() == option)
        .map(|(i, a)| Explanation {
            option: a.option.id().clone(),
            label: a.option.label().clone(),
            place: place(i),
            tier: a.tier,
            total: a.total,
            guesses: a.guesses,
            criteria: a.lines,
            must_haves: a.must_haves,
        })
        .ok_or_else(|| RankingError::with_sample("$.option", Rule::UnknownOption, option.as_str()))
}
