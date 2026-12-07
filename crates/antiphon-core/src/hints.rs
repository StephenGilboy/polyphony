//! Fit hints: the Owner's rules on a Category's Field answers, which add a
//! Tag and may suggest a Priority, never above the cap (D-101).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::{Day, Days};
use crate::error::{ContactError, Problems, Rule, field, index};
use crate::form::{AnswerValue, Currency, IntakeForm};
use crate::ids::{FieldId, OptionId, TagId};
use crate::json::{self, J};
use crate::limits::{MAX_HINT_DAYS, MAX_NUMBER, MAX_OPTIONS};
use crate::message::Message;
use crate::triage::SuggestedPriority;
use crate::vocabulary::{Category, Vocabulary};

/// What a Fit hint asks of its Field's answer. Each condition fits one
/// Field kind.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "when", rename_all = "snake_case")]
pub enum Condition {
    /// A whole number at least `value`.
    NumberAtLeast {
        /// The threshold.
        value: i64,
    },
    /// A whole number at most `value`.
    NumberAtMost {
        /// The threshold.
        value: i64,
    },
    /// A money range whose `from` is at least `value`, in `currency` only.
    MoneyFromAtLeast {
        /// The threshold.
        value: i64,
        /// The currency it applies to.
        currency: Currency,
    },
    /// A money range whose `to` is at most `value`, in `currency` only.
    MoneyToAtMost {
        /// The threshold.
        value: i64,
        /// The currency it applies to.
        currency: Currency,
    },
    /// A choice that is one of `options`.
    ChoiceIn {
        /// The options that meet it.
        options: Vec<OptionId>,
    },
    /// Several choices that include `option`.
    ChoicesContains {
        /// The option that meets it.
        option: OptionId,
    },
    /// A yes or no that is `value`.
    YesIs {
        /// The answer that meets it.
        value: bool,
    },
    /// A date at least `days` days after today.
    DateAtLeastDaysAway {
        /// The days.
        days: Days,
    },
}

/// One Fit hint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FitHint {
    /// The Field it reads, on the same Category's form.
    pub field: FieldId,
    /// What it asks of the answer.
    #[serde(flatten)]
    pub condition: Condition,
    /// The Tag a met hint adds.
    pub tag: TagId,
    /// The Priority a met hint suggests, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggest: Option<SuggestedPriority>,
}

/// What a Message's met Fit hints add: their Tags, and the highest level
/// they suggest.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, JsonSchema)]
pub struct HintResult {
    /// The met hints' Tags, sorted, each once.
    pub tags: Vec<TagId>,
    /// The highest level a met hint suggests.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggest: Option<SuggestedPriority>,
}

/// Evaluates the Fit hints of the Category the visitor chose (the
/// Message's own Category, D-30) over the Message's checked Answers. The
/// Category is looked up in `vocabulary`, never passed separately, so another
/// Category's hints can't be applied. `today` is passed in (the core reads no
/// clock). An unanswered Field meets no hint; a Category the Vocabulary
/// doesn't hold has none.
pub fn evaluate_hints(vocabulary: &Vocabulary, message: &Message, today: Day) -> HintResult {
    let mut tags = BTreeSet::new();
    let mut suggest = None;
    let hints = vocabulary
        .category(message.category().as_str())
        .map_or(&[][..], Category::hints);
    let answers = message.answers();
    for hint in hints {
        let met = answers
            .get(&hint.field)
            .is_some_and(|answer| meets(&hint.condition, answer, today));
        if met {
            tags.insert(hint.tag.clone());
            if hint.suggest > suggest {
                suggest = hint.suggest;
            }
        }
    }
    HintResult {
        tags: tags.into_iter().collect(),
        suggest,
    }
}

fn meets(condition: &Condition, answer: &AnswerValue, today: Day) -> bool {
    match (condition, answer) {
        (Condition::NumberAtLeast { value }, AnswerValue::WholeNumber { value: v }) => v >= value,
        (Condition::NumberAtMost { value }, AnswerValue::WholeNumber { value: v }) => v <= value,
        (
            Condition::MoneyFromAtLeast { value, currency },
            AnswerValue::MoneyRange {
                from, currency: c, ..
            },
        ) => c == currency && from >= value,
        (
            Condition::MoneyToAtMost { value, currency },
            AnswerValue::MoneyRange {
                to, currency: c, ..
            },
        ) => c == currency && to <= value,
        (Condition::ChoiceIn { options }, AnswerValue::Choice { value }) => options.contains(value),
        (Condition::ChoicesContains { option }, AnswerValue::Choices { value }) => {
            value.contains(option)
        }
        (Condition::YesIs { value }, AnswerValue::YesNo { value: v }) => v == value,
        (Condition::DateAtLeastDaysAway { days }, AnswerValue::Date { day, .. }) => {
            day.since(today).is_some_and(|away| away >= *days)
        }
        _ => false,
    }
}

/// Each condition word, the Field kind it fits, and its own keys.
const CONDITIONS: [(&str, &str, &[&str]); 8] = [
    ("number_at_least", "whole_number", &["value"]),
    ("number_at_most", "whole_number", &["value"]),
    ("money_from_at_least", "money_range", &["value", "currency"]),
    ("money_to_at_most", "money_range", &["value", "currency"]),
    ("choice_in", "choice", &["options"]),
    ("choices_contains", "choices", &["option"]),
    ("yes_is", "yes_no", &["value"]),
    ("date_at_least_days_away", "date", &["days"]),
];

/// Reads a Fit hint at `path`, against its Category's form (when the form
/// itself was readable) and the Vocabulary's Tags.
pub(crate) fn walk_hint(
    p: &mut Problems,
    v: &J,
    path: &str,
    form: Option<&IntakeForm>,
    tags: &BTreeSet<TagId>,
) -> Option<FitHint> {
    let before = p.seen();
    let when = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "when").map(|(_, v)| v),
        _ => None,
    };
    let words: Vec<&str> = CONDITIONS.iter().map(|c| c.0).collect();
    let when = match when {
        Some(w) => json::word(p, w, &field(path, "when"), &words)?,
        None => {
            json::object(p, v, path, &["when"], &[])?;
            return None;
        }
    };
    let (_, kind, extra) = CONDITIONS.iter().find(|c| c.0 == when)?;
    let required = [&["field", "when", "tag"][..], extra].concat();
    let obj = json::object(p, v, path, &required, &["suggest"])?;
    let field_id = obj.get("field").and_then(|v| {
        json::parsed(p, v, &field(path, "field"), |s| {
            FieldId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let target = match (&field_id, form) {
        (Some(id), Some(form)) => {
            let f = form.field(id.as_str());
            if f.is_none() {
                p.push(ContactError::with_sample(
                    field(path, "field"),
                    Rule::UnknownField,
                    id.as_str(),
                ));
            }
            f
        }
        _ => None,
    };
    if let Some(f) = target
        && f.kind.name() != *kind
    {
        p.push(ContactError::with_sample(
            field(path, "when"),
            Rule::HintKindMismatch,
            when,
        ));
    }
    let options_of = target
        .filter(|f| f.kind.name() == *kind)
        .map(|f| f.kind.options());
    let tag = obj.get("tag").and_then(|v| {
        json::parsed(p, v, &field(path, "tag"), |s| {
            let id = TagId::parse(s).ok_or(Rule::InvalidId)?;
            if tags.contains(&id) {
                Ok(id)
            } else {
                Err(Rule::UnknownTag)
            }
        })
    });
    let suggest = match obj.get("suggest") {
        Some(v) => Some(json::parsed(p, v, &field(path, "suggest"), |s| {
            SuggestedPriority::parse(s).ok_or(Rule::WrongType)
        })?),
        None => None,
    };
    let int = |p: &mut Problems, name: &str, min: i64, max: i64| {
        obj.get(name)
            .and_then(|v| json::int(p, v, &field(path, name), min, max))
    };
    let currency = |p: &mut Problems| {
        obj.get("currency").and_then(|v| {
            json::parsed(p, v, &field(path, "currency"), |s| {
                Currency::parse(s).ok_or(Rule::WrongType)
            })
        })
    };
    let option = |p: &mut Problems, v: &J, at: &str| {
        json::parsed(p, v, at, |s| {
            let id = OptionId::parse(s).ok_or(Rule::InvalidId)?;
            match options_of {
                Some(options) if !options.iter().any(|o| o.id == id) => Err(Rule::UnknownOption),
                _ => Ok(id),
            }
        })
    };
    let condition = match when {
        "number_at_least" => {
            int(p, "value", -MAX_NUMBER, MAX_NUMBER).map(|value| Condition::NumberAtLeast { value })
        }
        "number_at_most" => {
            int(p, "value", -MAX_NUMBER, MAX_NUMBER).map(|value| Condition::NumberAtMost { value })
        }
        "money_from_at_least" | "money_to_at_most" => {
            let value = int(p, "value", 0, MAX_NUMBER);
            let currency = currency(p);
            match (value, currency) {
                (Some(value), Some(currency)) if when == "money_from_at_least" => {
                    Some(Condition::MoneyFromAtLeast { value, currency })
                }
                (Some(value), Some(currency)) => Some(Condition::MoneyToAtMost { value, currency }),
                _ => None,
            }
        }
        "choice_in" => {
            let at = field(path, "options");
            let items = obj
                .get("options")
                .and_then(|v| json::array(p, v, &at, MAX_OPTIONS));
            match items {
                Some([]) => {
                    p.push(ContactError::new(at, Rule::Empty));
                    None
                }
                Some(items) => {
                    let mut ids = Vec::new();
                    for (i, item) in items.iter().enumerate() {
                        if let Some(id) = option(p, item, &index(&at, i)) {
                            ids.push(id);
                        }
                    }
                    ids.sort();
                    ids.dedup();
                    Some(Condition::ChoiceIn { options: ids })
                }
                None => None,
            }
        }
        "choices_contains" => obj
            .get("option")
            .and_then(|v| option(p, v, &field(path, "option")))
            .map(|option| Condition::ChoicesContains { option }),
        "yes_is" => obj
            .get("value")
            .and_then(|v| json::boolean(p, v, &field(path, "value")))
            .map(|value| Condition::YesIs { value }),
        _ => int(p, "days", 0, i64::from(MAX_HINT_DAYS.0))
            .and_then(|d| u32::try_from(d).ok())
            .map(|d| Condition::DateAtLeastDaysAway { days: Days(d) }),
    };
    if p.seen() != before {
        return None;
    }
    Some(FitHint {
        field: field_id?,
        condition: condition?,
        tag: tag?,
        suggest,
    })
}
