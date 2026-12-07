//! Notes: the Owner's short writing, one Text Block under the configured
//! length.

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::FugueConfig;
use crate::content::{TITLE_LEVEL, heading_outline, link_texts};
use crate::error::{FugueError, Problems, Rule, field, index};
use crate::ids::Timestamp;
use crate::json::{self, J};
use crate::limits::MAX_NOTE_BYTES;
use crate::markdown::TextBlock;
use crate::post::{text_block, timestamp};

/// A checked Note: a published time and one Text Block. Only
/// [`check_note`] makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Note {
    /// When it was first published.
    published: Timestamp,
    /// Its one Text Block.
    text: TextBlock,
}

impl Note {
    /// When it was published.
    pub fn published(&self) -> &Timestamp {
        &self.published
    }
    /// Its one Text Block.
    pub fn text(&self) -> &TextBlock {
        &self.text
    }
}

/// Checks a Note's JSON bytes, `{"published": …, "blocks": [{"kind":
/// "text", "text": …}]}`: the same reader as a Post, then exactly one Text
/// Block (anything else is `note_one_text_block`) of at most the configured
/// number of characters.
pub fn check_note(bytes: &[u8], config: &FugueConfig) -> Result<Note, Vec<FugueError>> {
    let root = json::read(bytes, MAX_NOTE_BYTES)?;
    let mut p = Problems::new();
    let note = note_fields(&mut p, &root, config);
    match note {
        Some(note) if p.is_empty() => Ok(note),
        _ => Err(p.into_vec()),
    }
}

fn note_fields(p: &mut Problems, root: &J, config: &FugueConfig) -> Option<Note> {
    let o = json::object(p, root, "$", &["published", "blocks"], &[])?;
    let published = o
        .get("published")
        .and_then(|v| timestamp(p, v, "$.published"));
    let text = o.get("blocks").and_then(|v| one_text_block(p, v, config));
    Some(Note {
        published: published?,
        text: text?,
    })
}

fn one_text_block(p: &mut Problems, v: &J, config: &FugueConfig) -> Option<TextBlock> {
    let one = match v {
        J::Arr(items) if items.len() == 1 => items.first(),
        J::Arr(_) => None,
        _ => {
            p.push(json::wrong_type(v, "$.blocks"));
            return None;
        }
    };
    let at = index("$.blocks", 0);
    let is_text = |b: &J| match b {
        J::Obj(pairs) => pairs
            .iter()
            .any(|(k, v)| k == "kind" && matches!(v, J::Str(s) if s == "text")),
        _ => false,
    };
    let Some(block) = one.filter(|b| is_text(b)) else {
        p.push(FugueError::new("$.blocks", Rule::NoteOneTextBlock));
        return None;
    };
    let o = json::object(p, block, &at, &["kind", "text"], &[])?;
    let path = field(&at, "text");
    let raw = o.get("text")?;
    if let J::Str(s) = raw
        && s.chars().count() > config.notes().note_max_chars()
    {
        p.push(FugueError::with_sample(path, Rule::TooLong, s));
        return None;
    }
    let text = text_block(p, raw, &path)?;
    let mut level = TITLE_LEVEL;
    if let Err((rule, sample)) = heading_outline(&text, &mut level).and_then(|()| link_texts(&text))
    {
        p.push(FugueError::with_sample(path, rule, &sample));
        return None;
    }
    Some(text)
}
