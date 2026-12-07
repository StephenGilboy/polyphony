//! Fugue's config for the Owner's words: the Note length and the public
//! frame. Required, with no defaults: nothing falls back to another Owner's
//! values (D-104).

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{FugueError, Problems};
use crate::json::{self, J};
use crate::limits::{MAX_CONFIG_BYTES, MAX_NOTE_CHARS};
use crate::post::plain;
use crate::text::{FrameText, LicenceName, net, no_markup};
use crate::url::HttpsUrl;

/// Checked config. Only [`check_config`] makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct FugueConfig {
    /// How Notes are checked.
    notes: NotesConfig,
    /// The public frame.
    frame: PublicFrame,
}

impl FugueConfig {
    /// The Notes section.
    pub fn notes(&self) -> &NotesConfig {
        &self.notes
    }
    /// The public frame every public answer carries.
    pub fn frame(&self) -> &PublicFrame {
        &self.frame
    }
}

/// How Notes are checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct NotesConfig {
    /// The most characters a Note's text may have.
    #[schemars(range(min = 1, max = MAX_NOTE_CHARS))]
    note_max_chars: usize,
}

impl NotesConfig {
    /// The most characters a Note's text may have, at or under
    /// [`MAX_NOTE_CHARS`].
    pub fn note_max_chars(&self) -> usize {
        self.note_max_chars
    }
}

/// What every public answer carries (D-103, D-104, D-119): the content
/// licence, `about` and `source`. Only [`check_config`] makes one, so its
/// texts are plain text (no markup, no email address or phone number) and
/// its URLs are `https`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublicFrame {
    /// The content licence.
    licence: Licence,
    /// The `about` sentence.
    about: FrameText,
    /// Where the code that serves this is.
    source: HttpsUrl,
}

impl PublicFrame {
    /// The content licence.
    pub fn licence(&self) -> &Licence {
        &self.licence
    }
    /// The `about` sentence.
    pub fn about(&self) -> &FrameText {
        &self.about
    }
    /// Where the code that serves this answer is.
    pub fn source(&self) -> &HttpsUrl {
        &self.source
    }
}

/// The content licence, as the Owner's config names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Licence {
    /// The licence's name.
    pub(crate) name: LicenceName,
    /// Where its text is.
    pub(crate) url: HttpsUrl,
    /// The notice a reader sees, for example what needs permission.
    pub(crate) notice: FrameText,
    /// The licence-request pointer: how to ask for other terms, through
    /// Antiphon; never an email address (D-103).
    pub(crate) requests: FrameText,
}

impl Licence {
    /// The licence's name.
    pub fn name(&self) -> &LicenceName {
        &self.name
    }
    /// Where its text is.
    pub fn url(&self) -> &HttpsUrl {
        &self.url
    }
    /// The notice.
    pub fn notice(&self) -> &FrameText {
        &self.notice
    }
    /// The licence-request pointer.
    pub fn requests(&self) -> &FrameText {
        &self.requests
    }
}

/// An `https` URL that also passes the markup, script-scheme and email and
/// phone checks.
fn url(p: &mut Problems, v: &J, path: &str) -> Option<HttpsUrl> {
    json::parsed(p, v, path, |s| {
        let url = HttpsUrl::check(s)?;
        no_markup(s)?;
        net(s)?;
        Ok(url)
    })
}

/// Checks Fugue's config bytes: `{"notes": {"note_max_chars": …}, "frame":
/// {"licence": {"name", "url", "notice", "requests"}, "about", "source"}}`,
/// every field required.
pub fn check_config(bytes: &[u8]) -> Result<FugueConfig, Vec<FugueError>> {
    let root = json::read(bytes, MAX_CONFIG_BYTES)?;
    let mut p = Problems::new();
    let config = config_fields(&mut p, &root);
    match config {
        Some(config) if p.is_empty() => Ok(config),
        _ => Err(p.into_vec()),
    }
}

fn config_fields(p: &mut Problems, root: &J) -> Option<FugueConfig> {
    let o = json::object(p, root, "$", &["notes", "frame"], &[])?;
    let notes = o.get("notes").and_then(|v| {
        let n = json::object(p, v, "$.notes", &["note_max_chars"], &[])?;
        let max = i64::try_from(MAX_NOTE_CHARS).unwrap_or(i64::MAX);
        let chars = json::int(
            p,
            n.get("note_max_chars")?,
            "$.notes.note_max_chars",
            1,
            max,
        )?;
        Some(NotesConfig {
            note_max_chars: usize::try_from(chars).ok()?,
        })
    });
    let frame = o.get("frame").and_then(|v| frame(p, v));
    Some(FugueConfig {
        notes: notes?,
        frame: frame?,
    })
}

fn frame(p: &mut Problems, v: &J) -> Option<PublicFrame> {
    let o = json::object(p, v, "$.frame", &["licence", "about", "source"], &[])?;
    let licence = o.get("licence").and_then(|v| {
        let at = "$.frame.licence";
        let l = json::object(p, v, at, &["name", "url", "notice", "requests"], &[])?;
        let name = l
            .get("name")
            .and_then(|v| plain(p, v, "$.frame.licence.name"));
        let url = l.get("url").and_then(|v| url(p, v, "$.frame.licence.url"));
        let notice = l
            .get("notice")
            .and_then(|v| plain(p, v, "$.frame.licence.notice"));
        let requests = l
            .get("requests")
            .and_then(|v| plain(p, v, "$.frame.licence.requests"));
        Some(Licence {
            name: name?,
            url: url?,
            notice: notice?,
            requests: requests?,
        })
    });
    let about = o.get("about").and_then(|v| plain(p, v, "$.frame.about"));
    let source = o.get("source").and_then(|v| url(p, v, "$.frame.source"));
    Some(PublicFrame {
        licence: licence?,
        about: about?,
        source: source?,
    })
}
