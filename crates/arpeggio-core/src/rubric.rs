//! Rubrics: Criteria with weights, and Must-haves.

use std::borrow::Cow;
use std::collections::BTreeSet;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::error::{Problems, RankingError, Rule, field, index};
use crate::ids::{CriterionId, MustHaveId, NumberName};
use crate::json::{self, J};
use crate::limits::{
    MAX_CRITERIA, MAX_MUST_HAVES, MAX_NUMBER, MAX_RUBRIC_BYTES, MAX_SCORE, MAX_WEIGHT,
};
use crate::text::{FiveMeans, Label};

/// How much a Criterion counts: a whole number from 0 to 100.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Weight(u8);

impl Weight {
    /// The weight as a number.
    pub fn value(self) -> u8 {
        self.0
    }
}

impl JsonSchema for Weight {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Weight")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({ "type": "integer", "minimum": 0, "maximum": MAX_WEIGHT })
    }
}

/// A Judged Criterion score, or a Must-have's minimum: a whole number from 0
/// to 5.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Score(u8);

impl Score {
    /// The score as a number.
    pub fn value(self) -> u8 {
        self.0
    }

    pub(crate) fn from_int(i: i64) -> Option<Self> {
        u8::try_from(i).ok().filter(|s| *s <= MAX_SCORE).map(Self)
    }
}

impl JsonSchema for Score {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Score")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({ "type": "integer", "minimum": 0, "maximum": MAX_SCORE })
    }
}

/// One thing that matters, with a weight: Judged (scored 0 to 5 by the
/// caller's model or a person) or Numeric (computed from one of the Option's
/// numbers, linear between `zero_at` and `five_at`, clamped).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct Criterion(CriterionKind);

impl JsonSchema for Criterion {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Criterion")
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        CriterionKind::json_schema(generator)
    }
}

/// One thing that matters, with a weight: Judged or Numeric.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum CriterionKind {
    /// Scored 0 to 5 by the caller's model or a person.
    Judged {
        /// The Criterion's id.
        id: CriterionId,
        /// What the Criterion is called.
        label: Label,
        /// How much it counts, 0 to 100.
        weight: Weight,
        /// What a 5 means, in one line.
        five_means: FiveMeans,
    },
    /// Computed from one of the Option's numbers; never judged.
    Numeric {
        /// The Criterion's id.
        id: CriterionId,
        /// What the Criterion is called.
        label: Label,
        /// How much it counts, 0 to 100.
        weight: Weight,
        /// Which of the Option's numbers it reads.
        number: NumberName,
        /// The number that scores 0 Points.
        zero_at: i64,
        /// The number that scores 500 Points (a 5). Lower than `zero_at` when
        /// lower is better.
        five_at: i64,
    },
}

impl Criterion {
    /// The Criterion's id.
    pub fn id(&self) -> &CriterionId {
        match &self.0 {
            CriterionKind::Judged { id, .. } | CriterionKind::Numeric { id, .. } => id,
        }
    }

    /// How much it counts.
    pub fn weight(&self) -> Weight {
        match &self.0 {
            CriterionKind::Judged { weight, .. } | CriterionKind::Numeric { weight, .. } => *weight,
        }
    }

    /// Whether it is a Numeric criterion.
    pub fn is_numeric(&self) -> bool {
        matches!(self.0, CriterionKind::Numeric { .. })
    }

    pub(crate) fn kind(&self) -> &CriterionKind {
        &self.0
    }
}

/// A rule an Option must meet. It decides the Tier, never the Total.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MustHave {
    /// The Must-have's id.
    id: MustHaveId,
    /// What it asks for.
    #[serde(flatten)]
    rule: MustHaveRule,
}

/// What a Must-have asks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum MustHaveRule {
    /// The Criterion's Points are at least 100 × `min`.
    MinScore {
        /// The Criterion.
        criterion: CriterionId,
        /// The lowest score that meets it.
        min: Score,
    },
    /// The Option's number is at least `value`.
    AtLeast {
        /// The number.
        number: NumberName,
        /// The lowest value that meets it.
        value: i64,
    },
    /// The Option's number is at most `value`.
    AtMost {
        /// The number.
        number: NumberName,
        /// The highest value that meets it.
        value: i64,
    },
}

impl MustHave {
    /// The Must-have's id.
    pub fn id(&self) -> &MustHaveId {
        &self.id
    }

    pub(crate) fn rule(&self) -> &MustHaveRule {
        &self.rule
    }
}

/// What matters, written down: Criteria with weights, and Must-haves, each
/// sorted by id. At least one weight is above 0, and no Numeric criterion has
/// `zero_at` equal to `five_at`, so nothing divides by zero.
/// Obtained only from `check_rubric` or `check_board`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Rubric {
    /// The Criteria, sorted by id.
    criteria: Vec<Criterion>,
    /// The Must-haves, sorted by id.
    must_haves: Vec<MustHave>,
}

impl Rubric {
    /// The Criteria, sorted by id.
    pub fn criteria(&self) -> &[Criterion] {
        &self.criteria
    }

    /// The Must-haves, sorted by id.
    pub fn must_haves(&self) -> &[MustHave] {
        &self.must_haves
    }

    /// The Criterion with this id.
    pub fn criterion(&self, id: &CriterionId) -> Option<&Criterion> {
        self.criteria
            .binary_search_by(|c| c.id().cmp(id))
            .ok()
            .and_then(|i| self.criteria.get(i))
    }
}

/// A Rubric's canonical bytes: compact UTF-8 JSON, object keys in byte order,
/// Criteria and Must-haves in id order, integers in plain decimal, strings as
/// written, with serde_json's escaping. The shell hashes them into a Rubric
/// version.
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

/// Checks a Rubric's JSON and returns the Rubric with its canonical bytes, or
/// every problem with its path (at most `MAX_PROBLEMS`).
pub fn check_rubric(json: &str) -> Result<(Rubric, CanonicalBytes), Vec<RankingError>> {
    let root = json::read(json, MAX_RUBRIC_BYTES)?;
    let mut p = Problems::new();
    let rubric = walk_rubric(&mut p, &root, "$");
    match rubric {
        Some(rubric) if p.is_empty() => {
            let bytes = canonical(&rubric)?;
            Ok((rubric, bytes))
        }
        _ => Err(p.into_vec()),
    }
}

/// The canonical bytes, written from a `serde_json::Value`, whose objects
/// keep their keys in byte order (not from the derived `Serialize`, which
/// follows field declaration order).
fn canonical(rubric: &Rubric) -> Result<CanonicalBytes, Vec<RankingError>> {
    serde_json::to_value(rubric)
        .and_then(|v| serde_json::to_vec(&v))
        .map(CanonicalBytes)
        .map_err(|_| vec![RankingError::new("$", Rule::MalformedJson)])
}

/// Reads a Rubric at `path`, pushing every problem. `None` when there was
/// any.
pub(crate) fn walk_rubric(p: &mut Problems, v: &J, path: &str) -> Option<Rubric> {
    let before = p.seen();
    let obj = json::object(p, v, path, &["criteria", "must_haves"], &[])?;
    let mut criteria = Vec::new();
    let criteria_path = field(path, "criteria");
    if let Some(items) = obj
        .get("criteria")
        .and_then(|v| json::array(p, v, &criteria_path, MAX_CRITERIA))
    {
        let mut ids = BTreeSet::new();
        for (i, item) in items.iter().enumerate() {
            let item_path = index(&criteria_path, i);
            if let Some(c) = walk_criterion(p, item, &item_path) {
                if !ids.insert(c.id().clone()) {
                    p.push(RankingError::with_sample(
                        field(&item_path, "id"),
                        Rule::DuplicateId,
                        c.id().as_str(),
                    ));
                }
                criteria.push(c);
            }
        }
        if p.seen() == before && criteria.iter().all(|c| c.weight().value() == 0) {
            p.push(RankingError::new(criteria_path, Rule::AllWeightsZero));
        }
    }
    // Criterion ids as written, even on Criteria with other problems, so a
    // Must-have naming one isn't also reported as naming an unknown one.
    let written: BTreeSet<CriterionId> = match obj.get("criteria") {
        Some(J::Arr(items)) => items
            .iter()
            .filter_map(|item| match item {
                J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "id").map(|(_, v)| v),
                _ => None,
            })
            .filter_map(|v| match v {
                J::Str(s) => CriterionId::parse(s),
                _ => None,
            })
            .collect(),
        _ => BTreeSet::new(),
    };
    let mut must_haves = Vec::new();
    let must_path = field(path, "must_haves");
    if let Some(items) = obj
        .get("must_haves")
        .and_then(|v| json::array(p, v, &must_path, MAX_MUST_HAVES))
    {
        let mut ids = BTreeSet::new();
        for (i, item) in items.iter().enumerate() {
            let item_path = index(&must_path, i);
            if let Some(m) = walk_must_have(p, item, &item_path) {
                if !ids.insert(m.id.clone()) {
                    p.push(RankingError::with_sample(
                        field(&item_path, "id"),
                        Rule::DuplicateId,
                        m.id.as_str(),
                    ));
                }
                if let MustHaveRule::MinScore { criterion, .. } = &m.rule
                    && !written.contains(criterion)
                {
                    p.push(RankingError::with_sample(
                        field(&item_path, "criterion"),
                        Rule::UnknownCriterion,
                        criterion.as_str(),
                    ));
                }
                must_haves.push(m);
            }
        }
    }
    if p.seen() != before {
        return None;
    }
    criteria.sort_by(|a, b| a.id().cmp(b.id()));
    must_haves.sort_by(|a, b| a.id.cmp(&b.id));
    Some(Rubric {
        criteria,
        must_haves,
    })
}

fn id<T>(
    p: &mut Problems,
    obj: &json::Obj<'_>,
    path: &str,
    name: &str,
    parse: fn(&str) -> Option<T>,
) -> Option<T> {
    let v = obj.get(name)?;
    json::parsed(p, v, &field(path, name), |s| {
        parse(s).ok_or(Rule::InvalidId)
    })
}

fn number(p: &mut Problems, obj: &json::Obj<'_>, path: &str, name: &str) -> Option<i64> {
    let v = obj.get(name)?;
    json::int(p, v, &field(path, name), -MAX_NUMBER, MAX_NUMBER)
}

fn walk_criterion(p: &mut Problems, v: &J, path: &str) -> Option<Criterion> {
    let before = p.seen();
    let kind = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "kind").map(|(_, v)| v),
        _ => None,
    };
    let kind = match kind {
        Some(k) => json::word(p, k, &field(path, "kind"), &["judged", "numeric"])?,
        None => {
            json::object(p, v, path, &["kind"], &[])?;
            return None;
        }
    };
    let common = ["kind", "id", "label", "weight"];
    let obj = if kind == "judged" {
        json::object(p, v, path, &[&common[..], &["five_means"]].concat(), &[])?
    } else {
        json::object(
            p,
            v,
            path,
            &[&common[..], &["number", "zero_at", "five_at"]].concat(),
            &[],
        )?
    };
    let id = id(p, &obj, path, "id", CriterionId::parse);
    let label = obj
        .get("label")
        .and_then(|v| json::parsed(p, v, &field(path, "label"), Label::check));
    let weight = obj.get("weight").and_then(|v| {
        json::int(p, v, &field(path, "weight"), 0, i64::from(MAX_WEIGHT))
            .and_then(|w| u8::try_from(w).ok())
            .map(Weight)
    });
    let criterion = if kind == "judged" {
        let five_means = obj
            .get("five_means")
            .and_then(|v| json::parsed(p, v, &field(path, "five_means"), FiveMeans::check));
        CriterionKind::Judged {
            id: id?,
            label: label?,
            weight: weight?,
            five_means: five_means?,
        }
    } else {
        let number_name = id_number(p, &obj, path);
        let zero_at = number(p, &obj, path, "zero_at");
        let five_at = number(p, &obj, path, "five_at");
        if let (Some(z), Some(f)) = (zero_at, five_at)
            && z == f
        {
            p.push(RankingError::with_sample(
                field(path, "five_at"),
                Rule::ZeroAtEqualsFiveAt,
                &f.to_string(),
            ));
        }
        CriterionKind::Numeric {
            id: id?,
            label: label?,
            weight: weight?,
            number: number_name?,
            zero_at: zero_at?,
            five_at: five_at?,
        }
    };
    (p.seen() == before).then_some(Criterion(criterion))
}

fn id_number(p: &mut Problems, obj: &json::Obj<'_>, path: &str) -> Option<NumberName> {
    id(p, obj, path, "number", NumberName::parse)
}

fn walk_must_have(p: &mut Problems, v: &J, path: &str) -> Option<MustHave> {
    let before = p.seen();
    let kind = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "kind").map(|(_, v)| v),
        _ => None,
    };
    let kind = match kind {
        Some(k) => json::word(
            p,
            k,
            &field(path, "kind"),
            &["min_score", "at_least", "at_most"],
        )?,
        None => {
            json::object(p, v, path, &["kind"], &[])?;
            return None;
        }
    };
    let obj = if kind == "min_score" {
        json::object(p, v, path, &["id", "kind", "criterion", "min"], &[])?
    } else {
        json::object(p, v, path, &["id", "kind", "number", "value"], &[])?
    };
    let id = id(p, &obj, path, "id", MustHaveId::parse);
    let rule = if kind == "min_score" {
        let criterion = self::id(p, &obj, path, "criterion", CriterionId::parse);
        let min = obj.get("min").and_then(|v| {
            json::int(p, v, &field(path, "min"), 0, i64::from(MAX_SCORE)).and_then(Score::from_int)
        });
        MustHaveRule::MinScore {
            criterion: criterion?,
            min: min?,
        }
    } else {
        let number_name = id_number(p, &obj, path);
        let value = number(p, &obj, path, "value");
        if kind == "at_least" {
            MustHaveRule::AtLeast {
                number: number_name?,
                value: value?,
            }
        } else {
            MustHaveRule::AtMost {
                number: number_name?,
                value: value?,
            }
        }
    };
    (p.seen() == before).then_some(MustHave { id: id?, rule })
}
