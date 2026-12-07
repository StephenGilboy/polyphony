//! Fit hints: the Owner's rules on a Category's Field answers, which add a
//! Tag and may suggest a Priority, never above the cap (D-101).

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::Day;
use crate::form::{Answers, Currency};
use crate::ids::{FieldId, OptionId, TagId};
use crate::triage::SuggestedPriority;
use crate::vocabulary::Category;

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
        days: u16,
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

/// Evaluates the chosen Category's Fit hints over checked Answers. `today`
/// is passed in (the core reads no clock). An unanswered Field meets no hint.
pub fn evaluate_hints(category: &Category, answers: &Answers, today: Day) -> HintResult {
    let _ = (category, answers, today);
    HintResult::default()
}
