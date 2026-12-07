//! Points, exact Totals and Tiers.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::num::NonZeroU64;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::ids::CriterionId;
use crate::limits::MAX_POINTS;
use crate::option::{CriterionScore, RankOption, SetBy};
use crate::rubric::Score;

/// A Criterion score in whole hundredths, 0 to 500.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Points(u16);

impl Points {
    /// No Points.
    pub(crate) const ZERO: Self = Self(0);

    /// The Points as a number.
    pub fn value(self) -> u16 {
        self.0
    }

    /// A Judged score s gives 100 × s.
    pub(crate) fn judged(score: Score) -> Self {
        Self(u16::from(score.value()) * 100)
    }

    /// A Numeric criterion gives floor(500 × (n − zero_at) / (five_at −
    /// zero_at)), clamped to 0 to 500, in either direction. Computed in
    /// `i128`; `zero_at == five_at` gives 0 (a checked Rubric never has it).
    pub(crate) fn numeric(n: i64, zero_at: i64, five_at: i64) -> Self {
        let mut num = i128::from(MAX_POINTS) * (i128::from(n) - i128::from(zero_at));
        let mut den = i128::from(five_at) - i128::from(zero_at);
        if den == 0 {
            return Self::ZERO;
        }
        if den < 0 {
            num = -num;
            den = -den;
        }
        let p = num.div_euclid(den).clamp(0, i128::from(MAX_POINTS));
        Self(u16::try_from(p).unwrap_or(0))
    }
}

impl JsonSchema for Points {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Points")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({ "type": "integer", "minimum": 0, "maximum": MAX_POINTS })
    }
}

/// An exact rational between 0 and 100, kept in lowest terms, so equal
/// Totals are equal values with identical JSON. Ordered exactly, by
/// cross-multiplication; `display` is for people only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Total {
    numerator: u64,
    denominator: u64,
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

impl Total {
    /// `numerator / denominator` in lowest terms. The denominator can't be 0.
    pub(crate) fn new(numerator: u64, denominator: NonZeroU64) -> Self {
        let d = denominator.get();
        let g = gcd(numerator, d).max(1);
        Self {
            numerator: numerator / g,
            denominator: d / g,
        }
    }

    /// Zero, as 0/1.
    pub(crate) const ZERO: Self = Self {
        numerator: 0,
        denominator: 1,
    };

    /// The numerator, in lowest terms.
    pub fn numerator(&self) -> u64 {
        self.numerator
    }

    /// The denominator, in lowest terms; never 0.
    pub fn denominator(&self) -> u64 {
        self.denominator
    }

    /// Rounded half up to one decimal, e.g. `"72.5"`, for display only.
    pub fn display(&self) -> String {
        let num = u128::from(self.numerator);
        let den = u128::from(self.denominator).max(1);
        let tenths = (20 * num + den) / (2 * den);
        format!("{}.{}", tenths / 10, tenths % 10)
    }
}

impl Ord for Total {
    fn cmp(&self, other: &Self) -> Ordering {
        let a = u128::from(self.numerator) * u128::from(other.denominator);
        let b = u128::from(other.numerator) * u128::from(self.denominator);
        a.cmp(&b)
    }
}

impl PartialOrd for Total {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Serialize, JsonSchema)]
#[schemars(rename = "Total")]
/// An exact rational between 0 and 100, in lowest terms, with its display
/// form rounded half up to one decimal.
struct TotalWire {
    /// The numerator, in lowest terms.
    numerator: u64,
    /// The denominator, in lowest terms; never 0.
    denominator: u64,
    /// Rounded half up to one decimal, for display only.
    display: String,
}

impl Serialize for Total {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        TotalWire {
            numerator: self.numerator,
            denominator: self.denominator,
            display: self.display(),
        }
        .serialize(serializer)
    }
}

impl JsonSchema for Total {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Total")
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        TotalWire::json_schema(generator)
    }
}

/// Passing (every Must-have met), Unknown (none failed, some lack data) or
/// Failing. A higher Tier always ranks above a lower one: Passing > Unknown
/// > Failing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Tier {
    /// Every Must-have is met.
    Passing,
    /// No Must-have failed, and some lack the data to decide.
    Unknown,
    /// At least one Must-have failed.
    Failing,
}

impl Tier {
    fn strength(self) -> u8 {
        match self {
            Self::Passing => 2,
            Self::Unknown => 1,
            Self::Failing => 0,
        }
    }
}

impl Ord for Tier {
    fn cmp(&self, other: &Self) -> Ordering {
        self.strength().cmp(&other.strength())
    }
}

impl PartialOrd for Tier {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// The score in effect for one Criterion: a person's over an agent's, and
/// whether it overrides an agent's proposal.
pub(crate) fn effective_score<'a>(
    option: &'a RankOption,
    criterion: &CriterionId,
) -> Option<(&'a CriterionScore, bool)> {
    let mut agent = None;
    let mut person = None;
    for s in option.scores() {
        if s.criterion() == criterion {
            match s.set_by() {
                SetBy::Agent => agent = agent.or(Some(s)),
                SetBy::Person => person = person.or(Some(s)),
            }
        }
    }
    match (person, agent) {
        (Some(p), a) => Some((p, a.is_some())),
        (None, Some(a)) => Some((a, false)),
        (None, None) => None,
    }
}
