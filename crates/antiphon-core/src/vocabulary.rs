//! The Owner's Vocabulary: Categories (each with a default suggestion, an
//! Intake form, a Closing line and Fit hints) and Tags (D-98, D-100).

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::ContactError;
use crate::form::{Field, IntakeForm};
use crate::hints::FitHint;
use crate::ids::{CategoryId, FormRevision, TagId};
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
    let _ = json;
    Err(Vec::new())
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
    let _ = vocabulary;
    Vec::new()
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
        fields: Vec::new(),
        closing: category.closing.clone(),
    }
}
