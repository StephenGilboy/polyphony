//! Sketches on Shelves: the Reading room (D-348). A Sketch is never
//! published and no person reviews it, so both nets run on it (D-346,
//! D-347) and every answer carrying Sketches is framed as unreviewed notes
//! naming the client that wrote each one (`framing.rs`).

use schemars::JsonSchema;
use serde::Serialize;

use crate::client::ClientLabel;
use crate::config::{RepertoireConfig, ShelfName, Theme};
use crate::error::{Problems, RepertoireError, Rule};
use crate::ids::SketchRef;
use crate::injection::{injection_net, joined_injection_net};
use crate::json::{J, object, parsed, read};
use crate::lesson::{Date, NetInput, themes};
use crate::limits::{MAX_SKETCH_BYTES, MAX_SKETCH_INPUT_BYTES};
use crate::shareable::shareable_net;
use crate::synthetic::Synthetic;
use crate::text::{Prose, SketchTitle};
use crate::theme_nets::name_nets;

/// A Sketch's text: prose, at most [`MAX_SKETCH_BYTES`] bytes of UTF-8
/// (checked after the character cap, which is never the tighter one).
pub type SketchText = Prose<MAX_SKETCH_BYTES>;

const REQUIRED: &[&str] = &["shelf", "title", "text"];
const OPTIONAL: &[&str] = &["themes", "synthetic"];
const KNOWN: &[&str] = &["shelf", "title", "text", "themes", "synthetic"];

/// What an agent wrote, checked: the Worker adds the id, the date and the
/// client label with [`Sketch::new`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SketchDraft {
    shelf: ShelfName,
    title: SketchTitle,
    #[schemars(description = "At most 4,096 bytes of UTF-8 (the character cap is looser).")]
    text: SketchText,
    themes: Vec<Theme>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    synthetic: bool,
}

/// One note on a Shelf.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Sketch {
    pub(crate) id: SketchRef,
    pub(crate) shelf: ShelfName,
    pub(crate) title: SketchTitle,
    #[schemars(description = "At most 4,096 bytes of UTF-8 (the character cap is looser).")]
    pub(crate) text: SketchText,
    pub(crate) themes: Vec<Theme>,
    pub(crate) written: Date,
    pub(crate) client: ClientLabel,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) synthetic: bool,
}

impl Sketch {
    /// A stored Sketch from a checked draft.
    pub fn new(draft: SketchDraft, id: SketchRef, written: Date, client: ClientLabel) -> Self {
        let SketchDraft {
            shelf,
            title,
            text,
            themes,
            synthetic,
        } = draft;
        Self {
            id,
            shelf,
            title,
            text,
            themes,
            written,
            client,
            synthetic,
        }
    }
    /// The reference.
    pub fn id(&self) -> SketchRef {
        self.id
    }
    /// The Shelf it is on.
    pub fn shelf(&self) -> &ShelfName {
        &self.shelf
    }
    /// The title.
    pub fn title(&self) -> &SketchTitle {
        &self.title
    }
    /// The text.
    pub fn text(&self) -> &SketchText {
        &self.text
    }
    /// Zero to three Themes.
    pub fn themes(&self) -> &[Theme] {
        &self.themes
    }
    /// When it was written.
    pub fn written(&self) -> Date {
        self.written
    }
    /// The client that wrote it.
    pub fn client(&self) -> &ClientLabel {
        &self.client
    }
}

impl Synthetic for SketchDraft {
    fn is_synthetic(&self) -> bool {
        self.synthetic
    }
}

impl Synthetic for Sketch {
    fn is_synthetic(&self) -> bool {
        self.synthetic
    }
}

/// Reads a Sketch from bytes: a Shelf name, a title, the text (at most
/// [`MAX_SKETCH_BYTES`]) and up to three Themes; then
/// the injection net over the title and the text, each and joined, and the
/// shareable net over both with the Owner's private terms. A Theme the
/// config doesn't name is checked as a Proposal's is (D-401).
pub fn check_sketch(
    bytes: &[u8],
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
) -> Result<SketchDraft, Vec<RepertoireError>> {
    let v = read(bytes, MAX_SKETCH_INPUT_BYTES, KNOWN)?;
    let mut p = Problems::new();
    let draft = draft(&mut p, &v, config);
    if let Some(d) = &draft {
        let texts = [("$.title", d.title.as_str()), ("$.text", d.text.as_str())];
        let terms: Vec<&str> = config.private_terms().iter().map(|t| t.as_str()).collect();
        let mut each_ok = true;
        for (path, text) in texts {
            if let Err(rule) = injection_net(text, nets) {
                p.push(RepertoireError::new(path, rule));
                each_ok = false;
            }
            if let Err(rule) = shareable_net(text, &terms) {
                p.push(RepertoireError::new(path, rule));
            }
        }
        if each_ok && let Err(rule) = joined_injection_net(&texts.map(|(_, t)| t), nets) {
            p.push(RepertoireError::new("$", rule));
        }
        name_nets(&mut p, &d.themes, None, d.title.as_str(), config, nets);
    }
    match draft {
        Some(d) if p.is_empty() => Ok(d),
        _ => Err(p.into_vec()),
    }
}

fn draft(p: &mut Problems, v: &J, config: &RepertoireConfig) -> Option<SketchDraft> {
    let o = object(p, v, "$", REQUIRED, OPTIONAL)?;
    let shelf = o
        .get("shelf")
        .and_then(|v| parsed(p, v, "$.shelf", ShelfName::check));
    let title = o
        .get("title")
        .and_then(|v| parsed(p, v, "$.title", SketchTitle::check));
    let text = o.get("text").and_then(|v| {
        let t = parsed(p, v, "$.text", SketchText::check)?;
        if t.as_str().len() > MAX_SKETCH_BYTES {
            p.push(RepertoireError::new("$.text", Rule::TooLong));
            return None;
        }
        Some(t)
    });
    let themes = match o.get("themes") {
        None => Some(Vec::new()),
        Some(v) => themes(p, v, config, 0),
    };
    let synthetic = match o.get("synthetic") {
        None => false,
        Some(J::Bool(b)) => *b,
        Some(_) => {
            p.push(RepertoireError::new("$.synthetic", Rule::WrongType));
            false
        }
    };
    Some(SketchDraft {
        shelf: shelf?,
        title: title?,
        text: text?,
        themes: themes?,
        synthetic,
    })
}

/// Whether a Sketch last read on `last_read` has expired by `today`: more
/// than `expiry_days` days unread (D-348; the config's
/// `shelf_expiry_days`).
pub fn sketch_expired(last_read: Date, today: Date, expiry_days: i64) -> bool {
    today.day_number() - last_read.day_number() > expiry_days
}
