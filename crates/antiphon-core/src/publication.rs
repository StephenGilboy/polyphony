//! What a new Vocabulary makes public (D-446). `intake` shows a Category's
//! labels, form and Closing line to anyone, so the Owner is told every one
//! of them that changed.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;

use crate::form::{Field, FieldKind, canonical};
use crate::ids::{CategoryId, FormRevision};
use crate::vocabulary::{Vocabulary, public_form};

/// One thing `intake` shows that differs between two Vocabularies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicChange {
    /// Where it is, by id: `$.categories.<category>.label` or `.closing`,
    /// `$.categories.<category>.form.<field>.label`, `.help`, `.answer` (the
    /// kind of answer and its limits) or `.options.<option>`. The ids in it
    /// are public too.
    pub path: String,
    /// What it said, or null when it is new.
    pub old: Option<String>,
    /// What it says now, or null when it is gone.
    pub new: Option<String>,
}

/// Everything `intake` shows that differs between `old` (none: nothing was
/// set) and `new`, by path. The order of Categories, Fields and options
/// isn't listed: moving one says nothing new.
pub fn public_changes(old: Option<&Vocabulary>, new: &Vocabulary) -> Vec<PublicChange> {
    let mut before = old.map(wording).unwrap_or_default();
    let mut changes: Vec<PublicChange> = wording(new)
        .into_iter()
        .filter_map(|(path, text)| {
            let old = before.remove(&path);
            (old.as_ref() != Some(&text)).then_some(PublicChange {
                path,
                old,
                new: Some(text),
            })
        })
        .collect();
    changes.extend(before.into_iter().map(|(path, text)| PublicChange {
        path,
        old: Some(text),
        new: None,
    }));
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    changes
}

/// A Category's form revision: which Vocabulary holds the labels of an
/// Answer given on it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct CategoryForm {
    /// The Category's id.
    pub category: CategoryId,
    /// Its form's revision.
    pub revision: FormRevision,
}

/// Every Category's form revision, in the Owner's order.
pub fn category_forms(vocabulary: &Vocabulary) -> Vec<CategoryForm> {
    vocabulary
        .categories()
        .iter()
        .map(|c| CategoryForm {
            category: c.id().clone(),
            revision: c.form().revision(),
        })
        .collect()
}

/// Every public text by its path, read from the same view `intake` answers.
fn wording(vocabulary: &Vocabulary) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for category in vocabulary.categories() {
        let form = public_form(category);
        let at = format!("$.categories.{}", form.category.as_str());
        out.insert(format!("{at}.label"), form.label.as_str().to_owned());
        out.insert(format!("{at}.closing"), form.closing.as_str().to_owned());
        for field in &form.fields {
            let at = format!("{at}.form.{}", field.id.as_str());
            out.insert(format!("{at}.label"), field.label.as_str().to_owned());
            if let Some(help) = &field.help {
                out.insert(format!("{at}.help"), help.as_str().to_owned());
            }
            out.insert(format!("{at}.answer"), answer(field));
            for option in field.kind.options() {
                out.insert(
                    format!("{at}.options.{}", option.id.as_str()),
                    option.label.as_str().to_owned(),
                );
            }
        }
    }
    out
}

/// What a Field accepts, without its options, as compact JSON.
#[derive(Serialize)]
struct Accepts {
    kind: &'static str,
    required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    min: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_picks: Option<u8>,
}

fn answer(field: &Field) -> String {
    let (min, max, max_picks) = match &field.kind {
        FieldKind::ShortText { max } | FieldKind::LongText { max } => {
            (None, Some(i64::from(*max)), None)
        }
        FieldKind::WholeNumber { min, max } | FieldKind::MoneyRange { min, max } => {
            (Some(*min), Some(*max), None)
        }
        FieldKind::Choices { max_picks, .. } => (None, None, Some(*max_picks)),
        FieldKind::Date | FieldKind::Choice { .. } | FieldKind::Link | FieldKind::YesNo => {
            (None, None, None)
        }
    };
    let accepts = Accepts {
        kind: field.kind.name(),
        required: field.required,
        min,
        max,
        max_picks,
    };
    // Plain words, flags and whole numbers: writing them can't fail.
    String::from_utf8(canonical(&accepts).unwrap_or_default()).unwrap_or_default()
}
