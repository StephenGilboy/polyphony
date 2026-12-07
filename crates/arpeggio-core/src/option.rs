//! Options: the things being ranked, with their numbers and Criterion scores.

use std::collections::{BTreeMap, BTreeSet};

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{Problems, RankingError, Rule, field, index, key};
use crate::ids::{CriterionId, NumberName, OptionId};
use crate::json::{self, J};
use crate::limits::{
    MAX_NUMBER, MAX_NUMBERS, MAX_OPTIONS, MAX_OPTIONS_BYTES, MAX_SCORE, MAX_SCORES,
};
use crate::rubric::{Rubric, Score};
use crate::text::{Evidence, Label, Link, Notes};

/// Who gave a Criterion score, as the caller declares it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SetBy {
    /// The caller's model proposed it.
    Agent,
    /// A person gave it. A person's score is the one in effect.
    Person,
}

/// A score from 0 to 5 for one Option and one Judged criterion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct CriterionScore {
    /// The Criterion.
    criterion: CriterionId,
    /// The score, 0 to 5.
    score: Score,
    /// A short quote from the Option's own text that backs the score.
    #[serde(skip_serializing_if = "Option::is_none")]
    evidence: Option<Evidence>,
    /// Whether the setter marks this score as a Guess: not backed by the
    /// Option's own text.
    guess: bool,
    /// Who gave it.
    set_by: SetBy,
}

impl CriterionScore {
    /// The Criterion.
    pub fn criterion(&self) -> &CriterionId {
        &self.criterion
    }

    /// The score.
    pub fn score(&self) -> Score {
        self.score
    }

    /// The Evidence, if any.
    pub fn evidence(&self) -> Option<&Evidence> {
        self.evidence.as_ref()
    }

    /// Whether it is a Guess.
    pub fn guess(&self) -> bool {
        self.guess
    }

    /// Who gave it.
    pub fn set_by(&self) -> SetBy {
        self.set_by
    }
}

/// One thing being ranked: a label, an optional link, whole numbers and
/// Criterion scores. (`RankOption` because `Option` is Rust's.)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct RankOption {
    /// The Option's id.
    id: OptionId,
    /// What the Option is called.
    label: Label,
    /// Where it can be seen.
    #[serde(skip_serializing_if = "Option::is_none")]
    link: Option<Link>,
    /// Its whole numbers, by name, in the unit the Rubric chooses.
    numbers: BTreeMap<NumberName, i64>,
    /// Its Criterion scores.
    scores: Vec<CriterionScore>,
}

impl RankOption {
    /// The Option's id.
    pub fn id(&self) -> &OptionId {
        &self.id
    }

    /// Its label.
    pub fn label(&self) -> &Label {
        &self.label
    }

    /// Its link, if any.
    pub fn link(&self) -> Option<&Link> {
        self.link.as_ref()
    }

    /// Its numbers.
    pub fn numbers(&self) -> &BTreeMap<NumberName, i64> {
        &self.numbers
    }

    /// Its Criterion scores.
    pub fn scores(&self) -> &[CriterionScore] {
        &self.scores
    }

    /// The same Option holding only the score in effect for each Criterion.
    pub(crate) fn effective_only(&self) -> Self {
        let scores = self
            .scores
            .iter()
            .filter(|s| {
                s.set_by == SetBy::Person
                    || !self
                        .scores
                        .iter()
                        .any(|o| o.criterion == s.criterion && o.set_by == SetBy::Person)
            })
            .cloned()
            .collect();
        Self {
            scores,
            ..self.clone()
        }
    }
}

/// The Options being ranked, in the order given, with unique ids.
/// Obtained only from `check_options` or a Board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct Options(Vec<RankOption>);

impl Options {
    /// The Options, in the order given.
    pub fn as_slice(&self) -> &[RankOption] {
        &self.0
    }

    pub(crate) fn from_checked(options: Vec<RankOption>) -> Self {
        Self(options)
    }
}

/// Checks Options' JSON against a Rubric and returns them, or every problem
/// with its path (at most `MAX_PROBLEMS`).
pub fn check_options(rubric: &Rubric, json: &str) -> Result<Options, Vec<RankingError>> {
    let root = json::read(json, MAX_OPTIONS_BYTES)?;
    let mut p = Problems::new();
    let options = walk_options(&mut p, &root, "$", Some(rubric), false);
    match options {
        Some(options) if p.is_empty() => Ok(Options(options.into_iter().map(|(o, _)| o).collect())),
        _ => Err(p.into_vec()),
    }
}

/// Reads a list of Options at `path`. With `notes`, each may also hold
/// `notes` (a Board). Without a Rubric, scores aren't checked against one.
pub(crate) fn walk_options(
    p: &mut Problems,
    v: &J,
    path: &str,
    rubric: Option<&Rubric>,
    notes: bool,
) -> Option<Vec<(RankOption, Option<Notes>)>> {
    let before = p.seen();
    let items = json::array(p, v, path, MAX_OPTIONS)?;
    let mut ids = BTreeSet::new();
    let mut out = Vec::new();
    for (i, item) in items.iter().enumerate() {
        let item_path = index(path, i);
        if let Some(o) = walk_option(p, item, &item_path, rubric, notes) {
            if !ids.insert(o.0.id.clone()) {
                p.push(RankingError::with_sample(
                    field(&item_path, "id"),
                    Rule::DuplicateId,
                    o.0.id.as_str(),
                ));
            }
            out.push(o);
        }
    }
    (p.seen() == before).then_some(out)
}

fn walk_option(
    p: &mut Problems,
    v: &J,
    path: &str,
    rubric: Option<&Rubric>,
    notes: bool,
) -> Option<(RankOption, Option<Notes>)> {
    let before = p.seen();
    let optional: &[&str] = if notes { &["link", "notes"] } else { &["link"] };
    let obj = json::object(p, v, path, &["id", "label", "numbers", "scores"], optional)?;
    let id = obj.get("id").and_then(|v| {
        json::parsed(p, v, &field(path, "id"), |s| {
            OptionId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let label = obj
        .get("label")
        .and_then(|v| json::parsed(p, v, &field(path, "label"), Label::check));
    let link = obj
        .get("link")
        .map(|v| json::parsed(p, v, &field(path, "link"), Link::check));
    let note = obj
        .get("notes")
        .map(|v| json::parsed(p, v, &field(path, "notes"), Notes::check));
    let numbers_path = field(path, "numbers");
    let mut numbers = BTreeMap::new();
    if let Some(pairs) = obj
        .get("numbers")
        .and_then(|v| json::map(p, v, &numbers_path, MAX_NUMBERS))
    {
        for (k, v) in pairs {
            let kp = key(&numbers_path, k, true);
            let name = NumberName::parse(k);
            if name.is_none() {
                p.push(RankingError::with_sample(kp.clone(), Rule::InvalidId, k));
            }
            let value = json::int(p, v, &kp, -MAX_NUMBER, MAX_NUMBER);
            if let (Some(name), Some(value)) = (name, value) {
                numbers.insert(name, value);
            }
        }
    }
    let scores_path = field(path, "scores");
    let mut scores = Vec::new();
    if let Some(items) = obj
        .get("scores")
        .and_then(|v| json::array(p, v, &scores_path, MAX_SCORES))
    {
        let mut seen = BTreeSet::new();
        for (j, item) in items.iter().enumerate() {
            let item_path = index(&scores_path, j);
            if let Some(s) = walk_score(p, item, &item_path, rubric) {
                if !seen.insert((s.criterion.clone(), s.set_by)) {
                    p.push(RankingError::with_sample(
                        item_path,
                        Rule::DuplicateScore,
                        s.criterion.as_str(),
                    ));
                }
                scores.push(s);
            }
        }
    }
    if p.seen() != before {
        return None;
    }
    let option = RankOption {
        id: id?,
        label: label?,
        link: link.flatten(),
        numbers,
        scores,
    };
    Some((option, note.flatten()))
}

fn walk_score(
    p: &mut Problems,
    v: &J,
    path: &str,
    rubric: Option<&Rubric>,
) -> Option<CriterionScore> {
    let before = p.seen();
    let obj = json::object(
        p,
        v,
        path,
        &["criterion", "score", "guess", "set_by"],
        &["evidence"],
    )?;
    let criterion_path = field(path, "criterion");
    let criterion = obj.get("criterion").and_then(|v| {
        json::parsed(p, v, &criterion_path, |s| {
            CriterionId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    if let (Some(c), Some(rubric)) = (&criterion, rubric) {
        match rubric.criterion(c) {
            None => p.push(RankingError::with_sample(
                criterion_path.clone(),
                Rule::UnknownCriterion,
                c.as_str(),
            )),
            Some(found) if found.is_numeric() => p.push(RankingError::with_sample(
                criterion_path.clone(),
                Rule::ScoreForNumericCriterion,
                c.as_str(),
            )),
            Some(_) => {}
        }
    }
    let score = obj.get("score").and_then(|v| {
        json::int(p, v, &field(path, "score"), 0, i64::from(MAX_SCORE)).and_then(Score::from_int)
    });
    let evidence = obj
        .get("evidence")
        .map(|v| json::parsed(p, v, &field(path, "evidence"), Evidence::check));
    let guess = obj
        .get("guess")
        .and_then(|v| json::boolean(p, v, &field(path, "guess")));
    let set_by = obj.get("set_by").and_then(|v| {
        json::word(p, v, &field(path, "set_by"), &["agent", "person"]).map(|w| {
            if w == "person" {
                SetBy::Person
            } else {
                SetBy::Agent
            }
        })
    });
    if p.seen() != before {
        return None;
    }
    Some(CriterionScore {
        criterion: criterion?,
        score: score?,
        evidence: evidence.flatten(),
        guess: guess?,
        set_by: set_by?,
    })
}
