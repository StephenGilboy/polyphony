//! The label that names the client which wrote a Sketch (D-346 item 4,
//! D-348): its client name when that is short plain text that passes the
//! injection net, else its client id.

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::{Problems, Rule, field};
use crate::injection::injection_net;
use crate::json::{J, object, parsed, word};
use crate::lesson::NetInput;
use crate::limits::MAX_CLIENT_NAME_CHARS;
use crate::text::Line;

/// The client name type: one line, capped.
pub type ClientName = Line<MAX_CLIENT_NAME_CHARS>;

/// Shown when even the client id is not a plain id.
const UNKNOWN: &str = "unknown client";

/// Who wrote a Sketch, as readers see it. Only [`ClientLabel::from_name`]
/// makes one; [`read_sketch`](crate::read_sketch) and
/// [`read_stored_proposal`](crate::read_stored_proposal) read one back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct ClientLabel(Label);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", content = "label", rename_all = "snake_case")]
enum Label {
    /// The client's own name, checked.
    Name(ClientName),
    /// The client id, because the name was missing or refused.
    Id(String),
}

impl ClientLabel {
    /// The name if it passes the cap, the one-line text rules and the
    /// injection net; else the client id (OAuth client ids are server-made,
    /// but one that isn't 1 to 128 of `A-Za-z0-9._:-` shows as
    /// "unknown client").
    pub fn from_name(name: Option<&str>, client_id: &str, nets: &NetInput<'_>) -> Self {
        if let Some(n) = name.and_then(|n| ClientName::check(n).ok())
            && injection_net(n.as_str(), nets).is_ok()
        {
            return Self(Label::Name(n));
        }
        Self(Label::Id(
            if plain_id(client_id) {
                client_id
            } else {
                UNKNOWN
            }
            .to_owned(),
        ))
    }

    /// The text shown.
    pub fn as_str(&self) -> &str {
        match &self.0 {
            Label::Name(n) => n.as_str(),
            Label::Id(id) => id,
        }
    }

    /// Reads a stored label back (REP-0002): a name must pass the name's
    /// own text rules, an id the plain-id alphabet or be the fixed unknown
    /// label. The injection net is not re-run (it ran when the label was
    /// made, and stored values are read config-free).
    pub(crate) fn read(p: &mut Problems, v: &J, path: &str) -> Option<Self> {
        let o = object(p, v, path, &["kind", "label"], &[])?;
        let kind = word(p, o.get("kind")?, &field(path, "kind"), &["name", "id"])?;
        let at = field(path, "label");
        if kind == "name" {
            parsed(p, o.get("label")?, &at, ClientName::check).map(|n| Self(Label::Name(n)))
        } else {
            parsed(p, o.get("label")?, &at, |s| {
                if s == UNKNOWN || plain_id(s) {
                    Ok(s.to_owned())
                } else {
                    Err(Rule::InvalidId)
                }
            })
            .map(|id| Self(Label::Id(id)))
        }
    }

    /// Whether the client's own name is shown (not its id).
    pub fn is_name(&self) -> bool {
        matches!(self.0, Label::Name(_))
    }
}

/// Whether `id` is 1 to 128 of `A-Za-z0-9._:-`.
fn plain_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
}
