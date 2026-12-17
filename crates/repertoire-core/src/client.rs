//! The label that names the client which wrote a Sketch (D-346 item 4,
//! D-348): its client name when that is short plain text that passes the
//! injection net, else its client id.

use schemars::JsonSchema;
use serde::Serialize;

use crate::injection::injection_net;
use crate::lesson::NetInput;
use crate::limits::MAX_CLIENT_NAME_CHARS;
use crate::text::Line;

/// The client name type: one line, capped.
pub type ClientName = Line<MAX_CLIENT_NAME_CHARS>;

/// Shown when even the client id is not a plain id.
const UNKNOWN: &str = "unknown client";

/// Who wrote a Sketch, as readers see it. Only [`ClientLabel::from_name`]
/// makes one.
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
        let plain = (1..=128).contains(&client_id.len())
            && client_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b));
        Self(Label::Id(
            if plain { client_id } else { UNKNOWN }.to_owned(),
        ))
    }

    /// The text shown.
    pub fn as_str(&self) -> &str {
        match &self.0 {
            Label::Name(n) => n.as_str(),
            Label::Id(id) => id,
        }
    }

    /// Whether the client's own name is shown (not its id).
    pub fn is_name(&self) -> bool {
        matches!(self.0, Label::Name(_))
    }
}
