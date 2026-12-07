//! The Owner's Vocabulary: Categories (each with a default suggestion, an
//! Intake form, a Closing line and Fit hints) and Tags (D-98, D-100).

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{ContactError, Problems, Rule, field, index};
use crate::form::{Field, IntakeForm, walk_form};
use crate::hints::{FitHint, walk_hint};
use crate::ids::{CategoryId, FormRevision, TagId};
use crate::json::{self, J};
use crate::limits::{MAX_CATEGORIES, MAX_HINTS, MAX_TAGS, MAX_VOCABULARY_BYTES};
use crate::text::{ClosingLine, Label};
use crate::triage::SuggestedPriority;

/// One Category.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Category {
    /// The Category's id.
    pub(crate) id: CategoryId,
    /// What the visitor sees, and what an Owner email's subject names.
    pub(crate) label: Label,
    /// The Priority the model is shown as this Category's default (D-98).
    /// Never part of the Priority in effect.
    pub(crate) default_suggestion: SuggestedPriority,
    /// The Owner's sentence returned with the Acknowledgement.
    pub(crate) closing: ClosingLine,
    /// The Intake form.
    pub(crate) form: IntakeForm,
    /// The Fit hints. Never shown to a visitor or a model.
    pub(crate) hints: Vec<FitHint>,
}

impl Category {
    /// The Category's id.
    pub fn id(&self) -> &CategoryId {
        &self.id
    }
    /// The label.
    pub fn label(&self) -> &Label {
        &self.label
    }
    /// The default suggestion the model is shown.
    pub fn default_suggestion(&self) -> SuggestedPriority {
        self.default_suggestion
    }
    /// The Closing line.
    pub fn closing(&self) -> &ClosingLine {
        &self.closing
    }
    /// The Intake form.
    pub fn form(&self) -> &IntakeForm {
        &self.form
    }
    /// The Fit hints.
    pub fn hints(&self) -> &[FitHint] {
        &self.hints
    }
}

/// One Tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Tag {
    /// The Tag's id.
    pub id: TagId,
    /// What the Owner sees.
    pub label: Label,
}

/// The Owner's Categories and Tags. Obtained only from
/// [`check_vocabulary`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Vocabulary {
    /// The Categories, in the Owner's order.
    pub(crate) categories: Vec<Category>,
    /// The Tags, in the Owner's order.
    pub(crate) tags: Vec<Tag>,
}

impl Vocabulary {
    /// The Categories, in order.
    pub fn categories(&self) -> &[Category] {
        &self.categories
    }
    /// The Tags, in order.
    pub fn tags(&self) -> &[Tag] {
        &self.tags
    }
    /// The Category with this id.
    pub fn category(&self, id: &str) -> Option<&Category> {
        self.categories.iter().find(|c| c.id.as_str() == id)
    }
    /// The Tag with this id.
    pub fn tag(&self, id: &str) -> Option<&Tag> {
        self.tags.iter().find(|t| t.id.as_str() == id)
    }
}

/// Checks a Vocabulary document. Every problem comes back with its path.
pub fn check_vocabulary(json: &str) -> Result<Vocabulary, Vec<ContactError>> {
    let root = json::read(json, MAX_VOCABULARY_BYTES)?;
    let mut p = Problems::new();
    match walk_vocabulary(&mut p, &root) {
        Some(v) if p.is_empty() => Ok(v),
        _ => Err(p.into_vec()),
    }
}

fn walk_vocabulary(p: &mut Problems, v: &J) -> Option<Vocabulary> {
    let before = p.seen();
    let obj = json::object(p, v, "$", &["categories", "tags"], &[])?;
    let mut tags = Vec::new();
    let mut tag_ids = BTreeSet::new();
    if let Some(items) = obj
        .get("tags")
        .and_then(|v| json::array(p, v, "$.tags", MAX_TAGS))
    {
        for (i, item) in items.iter().enumerate() {
            let path = index("$.tags", i);
            if let Some(tag) = walk_tag(p, item, &path) {
                if !tag_ids.insert(tag.id.clone()) {
                    p.push(ContactError::with_sample(
                        field(&path, "id"),
                        Rule::DuplicateId,
                        tag.id.as_str(),
                    ));
                }
                tags.push(tag);
            }
        }
    }
    let mut categories = Vec::new();
    if let Some(items) = obj
        .get("categories")
        .and_then(|v| json::array(p, v, "$.categories", MAX_CATEGORIES))
    {
        if items.is_empty() {
            p.push(ContactError::new("$.categories", Rule::Empty));
        }
        let mut ids = BTreeSet::new();
        for (i, item) in items.iter().enumerate() {
            let path = index("$.categories", i);
            if let Some(c) = walk_category(p, item, &path, &tag_ids) {
                if !ids.insert(c.id.clone()) {
                    p.push(ContactError::with_sample(
                        field(&path, "id"),
                        Rule::DuplicateId,
                        c.id.as_str(),
                    ));
                }
                categories.push(c);
            }
        }
    }
    (p.seen() == before).then_some(Vocabulary { categories, tags })
}

fn walk_tag(p: &mut Problems, v: &J, path: &str) -> Option<Tag> {
    let obj = json::object(p, v, path, &["id", "label"], &[])?;
    let id = obj.get("id").and_then(|v| {
        json::parsed(p, v, &field(path, "id"), |s| {
            TagId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let label = obj
        .get("label")
        .and_then(|v| json::parsed(p, v, &field(path, "label"), Label::check));
    Some(Tag {
        id: id?,
        label: label?,
    })
}

fn walk_category(p: &mut Problems, v: &J, path: &str, tags: &BTreeSet<TagId>) -> Option<Category> {
    let before = p.seen();
    let obj = json::object(
        p,
        v,
        path,
        &[
            "id",
            "label",
            "default_suggestion",
            "closing",
            "form",
            "hints",
        ],
        &[],
    )?;
    let id = obj.get("id").and_then(|v| {
        json::parsed(p, v, &field(path, "id"), |s| {
            CategoryId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let label = obj
        .get("label")
        .and_then(|v| json::parsed(p, v, &field(path, "label"), Label::check));
    let default_suggestion = obj.get("default_suggestion").and_then(|v| {
        json::parsed(p, v, &field(path, "default_suggestion"), |s| {
            SuggestedPriority::parse(s).ok_or(Rule::WrongType)
        })
    });
    let closing = obj
        .get("closing")
        .and_then(|v| json::parsed(p, v, &field(path, "closing"), ClosingLine::check));
    let form = obj
        .get("form")
        .and_then(|v| walk_form(p, v, &field(path, "form")));
    let mut hints = Vec::new();
    let hints_path = field(path, "hints");
    if let Some(items) = obj
        .get("hints")
        .and_then(|v| json::array(p, v, &hints_path, MAX_HINTS))
    {
        for (i, item) in items.iter().enumerate() {
            if let Some(h) = walk_hint(p, item, &index(&hints_path, i), form.as_ref(), tags) {
                hints.push(h);
            }
        }
    }
    if p.seen() != before {
        return None;
    }
    Some(Category {
        id: id?,
        label: label?,
        default_suggestion: default_suggestion?,
        closing: closing?,
        form: form?,
        hints,
    })
}

/// A Category as a visitor sees it before choosing: id and label only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicCategory {
    /// The Category's id.
    pub id: CategoryId,
    /// The label.
    pub label: Label,
}

/// The Categories a visitor may choose from.
pub fn public_categories(vocabulary: &Vocabulary) -> Vec<PublicCategory> {
    vocabulary
        .categories
        .iter()
        .map(|c| PublicCategory {
            id: c.id.clone(),
            label: c.label.clone(),
        })
        .collect()
}

/// A Category's Intake form as a visitor sees it: no Fit hints and no
/// default suggestion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicForm {
    /// The Category's id.
    pub category: CategoryId,
    /// The Category's label.
    pub label: Label,
    /// The form's revision.
    pub revision: FormRevision,
    /// The Fields, in order.
    pub fields: Vec<Field>,
    /// The Closing line.
    pub closing: ClosingLine,
}

/// The public view of a Category's form.
pub fn public_form(category: &Category) -> PublicForm {
    PublicForm {
        category: category.id.clone(),
        label: category.label.clone(),
        revision: category.form.revision(),
        fields: category.form.fields().to_vec(),
        closing: category.closing.clone(),
    }
}
