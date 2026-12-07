//! Blocks: the closed set a Post is made of (D-111).

use schemars::JsonSchema;
use serde::Serialize;

use crate::ids::{ChoiceId, CodeLanguage, PollId, PromptId};
use crate::markdown::TextBlock;
use crate::text::{Attribution, ChoiceLabel, CodeText, Question};

/// One part of a Post. A closed set: a new kind is a code change here, with
/// its own tests (D-111).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Block {
    /// Text in the Markdown subset, as its checked tree.
    Text {
        /// The tree.
        text: TextBlock,
    },
    /// Code. Renderers escape its text and put it only in a code element; it
    /// is never markup, and a bare URL in it is never made a link.
    Code {
        /// The language, for highlighting.
        #[serde(skip_serializing_if = "Option::is_none")]
        language: Option<CodeLanguage>,
        /// The code.
        text: CodeText,
    },
    /// A quotation, with an optional attribution.
    Quote {
        /// What is quoted, as a checked tree.
        text: TextBlock,
        /// Who said it.
        #[serde(skip_serializing_if = "Option::is_none")]
        attribution: Option<Attribution>,
    },
    /// A question the Owner asks readers; a Response may name it.
    Prompt {
        /// The author's id, stable across revisions.
        id: PromptId,
        /// The question.
        question: Question,
    },
    /// A question with two to six fixed choices.
    Poll {
        /// The author's id, stable across revisions.
        id: PollId,
        /// The question.
        question: Question,
        /// The choices, in order.
        choices: Vec<Choice>,
    },
}

/// One of a Poll's choices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Choice {
    /// Its id, unique within the Poll.
    pub id: ChoiceId,
    /// Its label, unique within the Poll after the fold.
    pub label: ChoiceLabel,
}
