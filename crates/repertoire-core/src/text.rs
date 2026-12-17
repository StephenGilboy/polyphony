//! Checked text (D-344, D-346). Every Library text is plain text that
//! renderers escape; the only Markdown allowed is an inline code span, and
//! only in What we learned.
//!
//! | Kind | Line breaks | Inline code | Fields |
//! | --- | --- | --- | --- |
//! | [`Line`] | no | no | Title, Applies when, described Evidence, Source label, Sketch title, client name, private terms |
//! | [`Prose`] | yes | no | What happened, review note, Sketch text |
//! | [`CodeProse`] | yes | yes | What we learned |
//!
//! Refused everywhere: hidden and control characters (Counterpoint's table;
//! a tab is refused, and a line break outside prose), anything tag-shaped
//! (`raw_html`), fenced or indented code blocks and runs of backticks
//! (`code_block`), link or image syntax `[..](..)` and `![` (`markdown_link`),
//! and a heading, quote or table row at a line start (`markdown_block`),
//! which can mimic a role or system header. Every limit counts Unicode
//! scalar values.

use std::fmt;

use serde::Serialize;

use crate::error::Rule;
use crate::limits::{
    MAX_APPLIES_WHEN_CHARS, MAX_DESCRIBED_CHARS, MAX_REVIEW_NOTE_CHARS, MAX_SKETCH_TITLE_CHARS,
    MAX_TITLE_CHARS, MAX_WHAT_HAPPENED_CHARS, MAX_WHAT_WE_LEARNED_CHARS,
};

/// Which kind of text a rule set checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Kind {
    pub(crate) lines: bool,
    pub(crate) code: bool,
}

/// One line.
pub(crate) const LINE: Kind = Kind {
    lines: false,
    code: false,
};
/// Line breaks allowed.
pub(crate) const PROSE: Kind = Kind {
    lines: true,
    code: false,
};
/// Line breaks and inline code spans allowed.
pub(crate) const CODE_PROSE: Kind = Kind {
    lines: true,
    code: true,
};

/// Checks `s` as text of `kind` with at most `max` characters, naming the
/// first rule it breaks.
pub(crate) fn check(s: &str, max: usize, kind: Kind) -> Result<(), Rule> {
    if s.trim().is_empty() {
        return Err(Rule::Empty);
    }
    if s.chars().count() > max {
        return Err(Rule::TooLong);
    }
    if s.chars()
        .any(|c| !(kind.lines && c == '\n') && counterpoint::refused::is_refused(c))
    {
        return Err(Rule::RefusedCharacter);
    }
    if tag_shaped(s) {
        return Err(Rule::RawHtml);
    }
    if s.contains("``") || s.contains("~~~") || s.lines().any(indented) {
        return Err(Rule::CodeBlock);
    }
    if s.contains('`') {
        if !kind.code {
            return Err(Rule::InlineCode);
        }
        if s.lines().any(|l| l.matches('`').count() % 2 == 1) {
            return Err(Rule::UnclosedCode);
        }
    }
    if s.contains("](") || s.contains("![") {
        return Err(Rule::MarkdownLink);
    }
    if s.lines().any(block_marker) {
        return Err(Rule::MarkdownBlock);
    }
    Ok(())
}

/// `<` followed by a letter, `/`, `!` or `?`: the start of a tag, comment
/// or processing instruction. `a < b` and `<3` stay text.
fn tag_shaped(s: &str) -> bool {
    s.as_bytes()
        .windows(2)
        .any(|w| w[0] == b'<' && (w[1].is_ascii_alphabetic() || matches!(w[1], b'/' | b'!' | b'?')))
}

/// Four or more spaces at a line start: an indented code block.
fn indented(line: &str) -> bool {
    line.starts_with("    ")
}

/// A heading, quote or table row (`#`, `>` or `|` after any leading
/// whitespace, NBSP included), a setext heading underline (a line of only
/// `=` or `-`), or a reference link definition (`[x]:`).
fn block_marker(line: &str) -> bool {
    let t = line.trim_start();
    let u = t.trim_end();
    let setext = u.len() >= 2 && (u.bytes().all(|b| b == b'=') || u.bytes().all(|b| b == b'-'));
    matches!(t.chars().next(), Some('#' | '>' | '|')) || setext || reference_definition(t)
}

/// `[label]:` at a line start.
fn reference_definition(t: &str) -> bool {
    t.strip_prefix('[').and_then(|r| r.find("]:")).is_some()
}

macro_rules! text_type {
    ($(#[$doc:meta])* $name:ident, $kind:expr) => {
        $(#[$doc])*
        #[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
        #[serde(transparent)]
        pub struct $name<const MAX: usize>(String);

        impl<const MAX: usize> $name<MAX> {
            /// The text as written.
            pub fn as_str(&self) -> &str {
                &self.0
            }

            /// Checks `s`, naming the rule it breaks.
            pub fn check(s: &str) -> Result<Self, Rule> {
                check(s, MAX, $kind)?;
                Ok(Self(s.to_owned()))
            }
        }

        impl<const MAX: usize> schemars::JsonSchema for $name<MAX> {
            fn schema_name() -> std::borrow::Cow<'static, str> {
                format!("{}{}", stringify!($name), MAX).into()
            }
            fn json_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
                schemars::json_schema!({ "type": "string", "minLength": 1, "maxLength": MAX })
            }
        }

        impl<const MAX: usize> fmt::Debug for $name<MAX> {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{:?}", self.0)
            }
        }
    };
}

text_type!(
    /// One line of plain text, at most `MAX` characters.
    Line,
    LINE
);
text_type!(
    /// Plain text with line breaks, at most `MAX` characters.
    Prose,
    PROSE
);
text_type!(
    /// Plain text with line breaks and inline code spans, at most `MAX`
    /// characters.
    CodeProse,
    CODE_PROSE
);

/// A Lesson's Title.
pub type Title = Line<MAX_TITLE_CHARS>;
/// A Lesson's What happened.
pub type WhatHappened = Prose<MAX_WHAT_HAPPENED_CHARS>;
/// A Lesson's What we learned.
pub type WhatWeLearned = CodeProse<MAX_WHAT_WE_LEARNED_CHARS>;
/// A Lesson's Applies when.
pub type AppliesWhen = Line<MAX_APPLIES_WHEN_CHARS>;
/// One described Evidence item.
pub type Described = Line<MAX_DESCRIBED_CHARS>;
/// A Proposal's review note.
pub type ReviewNote = Prose<MAX_REVIEW_NOTE_CHARS>;
/// A Sketch's title.
pub type SketchTitle = Line<MAX_SKETCH_TITLE_CHARS>;
