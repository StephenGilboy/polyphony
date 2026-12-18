//! Intake forms: Fields from a closed set of Field kinds, and the Answers a
//! visitor gives against one (D-100).

use std::collections::{BTreeMap, BTreeSet};

use schemars::JsonSchema;
use serde::Serialize;

use crate::calendar::{Day, parse_date};
use crate::error::{ContactError, Problems, Rule, field, index, key};
use crate::ids::{FieldId, FormRevision, OptionId};
use crate::json::{self, J};
use crate::limits::{MAX_FIELDS, MAX_LONG_CHARS, MAX_NUMBER, MAX_OPTIONS, MAX_SHORT_CHARS};
use crate::text::{Help, Label, Link, LongText, ShortText};

/// The currencies a money range may be given in: a fixed list in code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "UPPERCASE")]
pub enum Currency {
    /// Australian dollar.
    Aud,
    /// Canadian dollar.
    Cad,
    /// Swiss franc.
    Chf,
    /// Danish krone.
    Dkk,
    /// Euro.
    Eur,
    /// Pound sterling.
    Gbp,
    /// Japanese yen.
    Jpy,
    /// Norwegian krone.
    Nok,
    /// New Zealand dollar.
    Nzd,
    /// Swedish krona.
    Sek,
    /// US dollar.
    Usd,
}

impl Currency {
    /// Every currency, in code order.
    pub const ALL: [Currency; 11] = [
        Self::Aud,
        Self::Cad,
        Self::Chf,
        Self::Dkk,
        Self::Eur,
        Self::Gbp,
        Self::Jpy,
        Self::Nok,
        Self::Nzd,
        Self::Sek,
        Self::Usd,
    ];

    /// The ISO 4217 code.
    pub fn code(self) -> &'static str {
        match self {
            Self::Aud => "AUD",
            Self::Cad => "CAD",
            Self::Chf => "CHF",
            Self::Dkk => "DKK",
            Self::Eur => "EUR",
            Self::Gbp => "GBP",
            Self::Jpy => "JPY",
            Self::Nok => "NOK",
            Self::Nzd => "NZD",
            Self::Sek => "SEK",
            Self::Usd => "USD",
        }
    }

    pub(crate) fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.code() == s)
    }
}

/// One option of a choice or several-choices Field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ChoiceOption {
    /// The option's id: what an answer names.
    pub id: OptionId,
    /// What the visitor sees.
    pub label: Label,
}

/// The closed set of answer types a Field may take, each a flat primitive
/// MCP form elicitation can render.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FieldKind {
    /// One line of text, at most `max` characters.
    ShortText {
        /// The most characters.
        max: u16,
    },
    /// Text that may hold line breaks, at most `max` characters.
    LongText {
        /// The most characters.
        max: u16,
    },
    /// A whole number from `min` to `max`.
    WholeNumber {
        /// The lowest value.
        min: i64,
        /// The highest value.
        max: i64,
    },
    /// Two whole amounts, from and to, each from `min` to `max`, and a
    /// currency from the fixed list.
    MoneyRange {
        /// The lowest amount.
        min: i64,
        /// The highest amount.
        max: i64,
    },
    /// A day, `YYYY-MM-DD`.
    Date,
    /// One of the options.
    Choice {
        /// The options.
        options: Vec<ChoiceOption>,
    },
    /// Up to `max_picks` of the options, each at most once.
    Choices {
        /// The options.
        options: Vec<ChoiceOption>,
        /// The most options one answer may pick.
        max_picks: u8,
    },
    /// An `https` link, shown as plain text, never clickable.
    Link,
    /// Yes or no.
    YesNo,
}

impl FieldKind {
    /// The kind's name, as it is serialised.
    pub fn name(&self) -> &'static str {
        match self {
            Self::ShortText { .. } => "short_text",
            Self::LongText { .. } => "long_text",
            Self::WholeNumber { .. } => "whole_number",
            Self::MoneyRange { .. } => "money_range",
            Self::Date => "date",
            Self::Choice { .. } => "choice",
            Self::Choices { .. } => "choices",
            Self::Link => "link",
            Self::YesNo => "yes_no",
        }
    }

    pub(crate) fn options(&self) -> &[ChoiceOption] {
        match self {
            Self::Choice { options } | Self::Choices { options, .. } => options,
            _ => &[],
        }
    }
}

/// One question on an Intake form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Field {
    /// The Field's id: what an answer names.
    pub id: FieldId,
    /// What the visitor sees.
    pub label: Label,
    /// One line of help text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub help: Option<Help>,
    /// Whether a Message needs an answer.
    pub required: bool,
    /// The answer type and its limits.
    #[serde(flatten)]
    pub kind: FieldKind,
}

/// A Category's Fields, in the order they are asked, and the form's
/// revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct IntakeForm {
    fields: Vec<Field>,
    /// Computed once from `fields` when the form is checked.
    #[serde(skip)]
    revision: FormRevision,
}

impl IntakeForm {
    /// The Fields, in order.
    pub fn fields(&self) -> &[Field] {
        &self.fields
    }

    /// The Field with this id.
    pub fn field(&self, id: &str) -> Option<&Field> {
        self.fields.iter().find(|f| f.id.as_str() == id)
    }

    /// The form's revision: the first 16 hex characters of the SHA-256 of
    /// its canonical bytes (compact JSON of its Fields, keys in byte order).
    pub fn revision(&self) -> FormRevision {
        self.revision.clone()
    }

    /// The form with its revision, or `unwritable` at `path` if its Fields
    /// cannot be written as canonical JSON.
    fn new(p: &mut Problems, path: &str, fields: Vec<Field>) -> Option<Self> {
        let Ok(bytes) = canonical(&fields) else {
            p.push(ContactError::new(path, Rule::Unwritable));
            return None;
        };
        Some(Self {
            fields,
            revision: FormRevision::of(&bytes),
        })
    }
}

/// Compact JSON with keys in byte order, written through a
/// `serde_json::Value` (whose objects are BTreeMaps: the workspace does not
/// enable `preserve_order`). Fails only if `value` cannot be represented as
/// a `Value`; callers refuse with [`Rule::Unwritable`] rather than writing
/// empty bytes.
pub(crate) fn canonical<T: Serialize>(value: &T) -> Result<Vec<u8>, serde_json::Error> {
    serde_json::to_value(value).map(|v| v.to_string().into_bytes())
}

/// One checked answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AnswerValue {
    /// A short-text answer.
    ShortText {
        /// The text, as written.
        value: ShortText,
    },
    /// A long-text answer.
    LongText {
        /// The text, as written.
        value: LongText,
    },
    /// A whole number.
    WholeNumber {
        /// The number.
        value: i64,
    },
    /// A money range.
    MoneyRange {
        /// The lower amount.
        from: i64,
        /// The upper amount, at least `from`.
        to: i64,
        /// The currency.
        currency: Currency,
    },
    /// A date.
    Date {
        /// The date, `YYYY-MM-DD`.
        value: String,
        /// The same date as a day number.
        #[serde(skip)]
        day: Day,
    },
    /// One option.
    Choice {
        /// The option's id.
        value: OptionId,
    },
    /// Several options, sorted, each once.
    Choices {
        /// The options' ids.
        value: Vec<OptionId>,
    },
    /// An `https` link.
    Link {
        /// The link.
        value: Link,
    },
    /// Yes or no.
    YesNo {
        /// The answer.
        value: bool,
    },
}

/// A Message's checked values, Field id to value, with the revision of the
/// form they were checked against.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Answers {
    /// The revision of the form the values were checked against.
    form_revision: FormRevision,
    /// The values, by Field id.
    values: BTreeMap<FieldId, AnswerValue>,
}

impl Answers {
    /// The revision of the form the values were checked against.
    pub fn form_revision(&self) -> &FormRevision {
        &self.form_revision
    }

    /// The values, by Field id.
    pub fn values(&self) -> &BTreeMap<FieldId, AnswerValue> {
        &self.values
    }

    /// The value for this Field.
    pub fn get(&self, id: &FieldId) -> Option<&AnswerValue> {
        self.values.get(id)
    }

    /// Answers read back from a Stored Message, whose form may since have
    /// changed (ANT-0002).
    pub(crate) fn from_parts(
        form_revision: FormRevision,
        values: BTreeMap<FieldId, AnswerValue>,
    ) -> Self {
        Self {
            form_revision,
            values,
        }
    }

    pub(crate) fn new(form: &IntakeForm, values: BTreeMap<FieldId, AnswerValue>) -> Self {
        Self {
            form_revision: form.revision(),
            values,
        }
    }
}

// ------------------------------------------------------------ the form check

/// Reads an Intake form at `path`.
pub(crate) fn walk_form(p: &mut Problems, v: &J, path: &str) -> Option<IntakeForm> {
    let before = p.seen();
    let items = json::array(p, v, path, MAX_FIELDS)?;
    let mut fields = Vec::new();
    let mut ids = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let item_path = index(path, i);
        if let Some(f) = walk_field(p, item, &item_path) {
            if !ids.insert(f.id.clone()) {
                p.push(ContactError::with_sample(
                    field(&item_path, "id"),
                    Rule::DuplicateId,
                    f.id.as_str(),
                ));
            }
            fields.push(f);
        }
    }
    if p.seen() != before {
        return None;
    }
    IntakeForm::new(p, path, fields)
}

const KINDS: [&str; 9] = [
    "short_text",
    "long_text",
    "whole_number",
    "money_range",
    "date",
    "choice",
    "choices",
    "link",
    "yes_no",
];

fn walk_field(p: &mut Problems, v: &J, path: &str) -> Option<Field> {
    let before = p.seen();
    let kind = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "kind").map(|(_, v)| v),
        _ => None,
    };
    let kind = match kind {
        Some(k) => json::word(p, k, &field(path, "kind"), &KINDS)?,
        None => {
            json::object(p, v, path, &["kind"], &[])?;
            return None;
        }
    };
    let extra: &[&str] = match kind {
        "short_text" | "long_text" => &["max"],
        "whole_number" | "money_range" => &["min", "max"],
        "choice" => &["options"],
        "choices" => &["options", "max_picks"],
        _ => &[],
    };
    let required_keys = [&["id", "label", "required", "kind"][..], extra].concat();
    let obj = json::object(p, v, path, &required_keys, &["help"])?;
    let id = obj.get("id").and_then(|v| {
        json::parsed(p, v, &field(path, "id"), |s| {
            FieldId::parse(s).ok_or(if crate::ids::is_id(s) {
                Rule::ReservedId
            } else {
                Rule::InvalidId
            })
        })
    });
    let label = obj
        .get("label")
        .and_then(|v| json::parsed(p, v, &field(path, "label"), Label::check));
    let help = match obj.get("help") {
        Some(v) => Some(json::parsed(p, v, &field(path, "help"), Help::check)?),
        None => None,
    };
    let required = obj
        .get("required")
        .and_then(|v| json::boolean(p, v, &field(path, "required")));
    let int = |p: &mut Problems, name: &str, min: i64, max: i64| {
        obj.get(name)
            .and_then(|v| json::int(p, v, &field(path, name), min, max))
    };
    let kind = match kind {
        "short_text" | "long_text" => {
            let ceiling = if kind == "short_text" {
                MAX_SHORT_CHARS
            } else {
                MAX_LONG_CHARS
            };
            let max = int(p, "max", 1, i64::try_from(ceiling).unwrap_or(1))
                .and_then(|m| u16::try_from(m).ok());
            match (kind, max) {
                ("short_text", Some(max)) => Some(FieldKind::ShortText { max }),
                (_, Some(max)) => Some(FieldKind::LongText { max }),
                _ => None,
            }
        }
        "whole_number" | "money_range" => {
            let floor = if kind == "whole_number" {
                -MAX_NUMBER
            } else {
                0
            };
            let min = int(p, "min", floor, MAX_NUMBER);
            let max = int(p, "max", floor, MAX_NUMBER);
            match (min, max) {
                (Some(min), Some(max)) if min > max => {
                    p.push(ContactError::with_sample(
                        field(path, "min"),
                        Rule::MinAboveMax,
                        &min.to_string(),
                    ));
                    None
                }
                (Some(min), Some(max)) if kind == "whole_number" => {
                    Some(FieldKind::WholeNumber { min, max })
                }
                (Some(min), Some(max)) => Some(FieldKind::MoneyRange { min, max }),
                _ => None,
            }
        }
        "choice" | "choices" => {
            let options = obj
                .get("options")
                .and_then(|v| walk_options(p, v, &field(path, "options")));
            if kind == "choice" {
                options.map(|options| FieldKind::Choice { options })
            } else {
                let count = options.as_ref().map_or(MAX_OPTIONS, Vec::len);
                let picks = int(p, "max_picks", 1, i64::try_from(count).unwrap_or(1))
                    .and_then(|m| u8::try_from(m).ok());
                match (options, picks) {
                    (Some(options), Some(max_picks)) => {
                        Some(FieldKind::Choices { options, max_picks })
                    }
                    _ => None,
                }
            }
        }
        "date" => Some(FieldKind::Date),
        "link" => Some(FieldKind::Link),
        _ => Some(FieldKind::YesNo),
    };
    if p.seen() != before {
        return None;
    }
    Some(Field {
        id: id?,
        label: label?,
        help,
        required: required?,
        kind: kind?,
    })
}

fn walk_options(p: &mut Problems, v: &J, path: &str) -> Option<Vec<ChoiceOption>> {
    let before = p.seen();
    let items = json::array(p, v, path, MAX_OPTIONS)?;
    if items.is_empty() {
        p.push(ContactError::new(path, Rule::Empty));
        return None;
    }
    let mut options = Vec::new();
    let mut ids = BTreeSet::new();
    for (i, item) in items.iter().enumerate() {
        let item_path = index(path, i);
        let Some(obj) = json::object(p, item, &item_path, &["id", "label"], &[]) else {
            continue;
        };
        let id = obj.get("id").and_then(|v| {
            json::parsed(p, v, &field(&item_path, "id"), |s| {
                OptionId::parse(s).ok_or(Rule::InvalidId)
            })
        });
        let label = obj
            .get("label")
            .and_then(|v| json::parsed(p, v, &field(&item_path, "label"), Label::check));
        if let (Some(id), Some(label)) = (id, label) {
            if !ids.insert(id.clone()) {
                p.push(ContactError::with_sample(
                    field(&item_path, "id"),
                    Rule::DuplicateId,
                    id.as_str(),
                ));
            }
            options.push(ChoiceOption { id, label });
        }
    }
    (p.seen() == before).then_some(options)
}

// --------------------------------------------------------- the answers check

/// The three keys a money range is given under: `<id>.from`, `<id>.to` and
/// `<id>.currency`.
pub(crate) const MONEY_PARTS: [&str; 3] = ["from", "to", "currency"];

/// What checking a visitor's answers found.
pub(crate) struct Checked {
    pub(crate) values: BTreeMap<FieldId, AnswerValue>,
    /// Required Fields with no answer, in form order.
    pub(crate) missing: Vec<FieldId>,
}

/// Checks the answer keys of a Message (every key that is not one of the
/// Message's own fields) against `form`. A key the form doesn't define is
/// `unknown_field`, so a visitor can't add or reshape a Field.
pub(crate) fn walk_answers(
    p: &mut Problems,
    form: &IntakeForm,
    pairs: &[(&str, &J)],
    root: &str,
) -> Checked {
    let mut values = BTreeMap::new();
    let mut money: BTreeMap<&str, [Option<&J>; 3]> = BTreeMap::new();
    for (k, v) in pairs {
        let path = key(root, k);
        if let Some(f) = form.field(k)
            && !matches!(f.kind, FieldKind::MoneyRange { .. })
        {
            if let Some(value) = check_value(p, &f.kind, v, &path) {
                values.insert(f.id.clone(), value);
            }
            continue;
        }
        let part = k.rsplit_once('.').and_then(|(id, part)| {
            let slot = MONEY_PARTS.iter().position(|x| *x == part)?;
            let f = form.field(id)?;
            matches!(f.kind, FieldKind::MoneyRange { .. }).then_some((f.id.as_str(), slot))
        });
        match part {
            Some((id, slot)) => {
                let entry = money.entry(id).or_insert([None; 3]);
                if let Some(s) = entry.get_mut(slot) {
                    *s = Some(*v);
                }
            }
            None => p.push(ContactError::new(path, Rule::UnknownField)),
        }
    }
    for (id, parts) in &money {
        let Some(f) = form.field(id) else { continue };
        let FieldKind::MoneyRange { min, max } = f.kind else {
            continue;
        };
        let path_of = |part: &str| key(root, &format!("{id}.{part}"));
        let mut read = [None, None];
        for (slot, part) in MONEY_PARTS.iter().take(2).enumerate() {
            match parts.get(slot).copied().flatten() {
                Some(v) => {
                    if let Some(r) = read.get_mut(slot) {
                        *r = json::int(p, v, &path_of(part), min, max);
                    }
                }
                None => p.push(ContactError::new(path_of(part), Rule::MissingField)),
            }
        }
        let currency = match parts.get(2).copied().flatten() {
            Some(v) => json::parsed(p, v, &path_of("currency"), |s| {
                Currency::parse(s).ok_or(Rule::WrongType)
            }),
            None => {
                p.push(ContactError::new(path_of("currency"), Rule::MissingField));
                None
            }
        };
        if let ([Some(from), Some(to)], Some(currency)) = (read, currency) {
            if from > to {
                p.push(ContactError::with_sample(
                    path_of("from"),
                    Rule::MinAboveMax,
                    &from.to_string(),
                ));
            } else {
                values.insert(f.id.clone(), AnswerValue::MoneyRange { from, to, currency });
            }
        }
    }
    let missing = form
        .fields()
        .iter()
        .filter(|f| f.required && !pairs.iter().any(|(k, _)| answers_field(k, f)))
        .map(|f| f.id.clone())
        .collect();
    Checked { values, missing }
}

/// Whether the Message key `k` gives (part of) the answer to `f`.
fn answers_field(k: &str, f: &Field) -> bool {
    if matches!(f.kind, FieldKind::MoneyRange { .. }) {
        k.rsplit_once('.')
            .is_some_and(|(id, part)| id == f.id.as_str() && MONEY_PARTS.contains(&part))
    } else {
        k == f.id.as_str()
    }
}

fn check_value(p: &mut Problems, kind: &FieldKind, v: &J, path: &str) -> Option<AnswerValue> {
    match kind {
        FieldKind::ShortText { max } => {
            let t = json::parsed(p, v, path, |s| ShortText::check(s.trim()))?;
            within(p, t.chars(), usize::from(*max), path, t.as_str())?;
            Some(AnswerValue::ShortText { value: t })
        }
        FieldKind::LongText { max } => {
            let t = json::parsed(p, v, path, |s| LongText::check(s.trim()))?;
            within(p, t.chars(), usize::from(*max), path, t.as_str())?;
            Some(AnswerValue::LongText { value: t })
        }
        FieldKind::WholeNumber { min, max } => {
            json::int(p, v, path, *min, *max).map(|value| AnswerValue::WholeNumber { value })
        }
        FieldKind::MoneyRange { .. } => None,
        FieldKind::Date => json::parsed(p, v, path, |s| {
            parse_date(s)
                .map(|day| AnswerValue::Date {
                    value: s.to_owned(),
                    day,
                })
                .ok_or(Rule::InvalidDate)
        }),
        FieldKind::Choice { options } => json::parsed(p, v, path, |s| option(options, s))
            .map(|value| AnswerValue::Choice { value }),
        FieldKind::Choices { options, max_picks } => {
            let items = json::array(p, v, path, usize::from(*max_picks))?;
            let before = p.seen();
            let mut picked = BTreeSet::new();
            for (i, item) in items.iter().enumerate() {
                let item_path = index(path, i);
                if let Some(id) = json::parsed(p, item, &item_path, |s| option(options, s))
                    && !picked.insert(id.clone())
                {
                    p.push(ContactError::with_sample(
                        item_path,
                        Rule::DuplicateId,
                        id.as_str(),
                    ));
                }
            }
            (p.seen() == before).then(|| AnswerValue::Choices {
                value: picked.into_iter().collect(),
            })
        }
        FieldKind::Link => {
            json::parsed(p, v, path, Link::check).map(|value| AnswerValue::Link { value })
        }
        FieldKind::YesNo => json::boolean(p, v, path).map(|value| AnswerValue::YesNo { value }),
    }
}

fn option(options: &[ChoiceOption], s: &str) -> Result<OptionId, Rule> {
    options
        .iter()
        .find(|o| o.id.as_str() == s)
        .map(|o| o.id.clone())
        .ok_or(Rule::UnknownOption)
}

fn within(p: &mut Problems, chars: usize, max: usize, path: &str, s: &str) -> Option<()> {
    if chars > max {
        p.push(ContactError::with_sample(path, Rule::TooLong, s));
        None
    } else {
        Some(())
    }
}
