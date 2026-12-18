//! Wire inputs the Worker builds: strict forms read without serde's
//! messages, which echo values.

use antiphon_core::{ChatSession, Sender};
use counterpoint::SubjectId;
use schemars::JsonSchema;
use serde::Deserialize;

use crate::envelope::BindingError;

/// A sender as the Worker passes it: `{"verified": SubjectId}` (built only
/// from `Subject::verified()`, FU-320) or `{"chat": chat session}`. One key,
/// once; anything else is `InvalidSender`.
#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum SenderWire {
    /// A verified Subject's SubjectId.
    Verified(String),
    /// A public chat session's id.
    Chat(String),
}

/// The sender, or `InvalidSender` with nothing from the input.
pub(crate) fn sender(text: &str) -> Result<Sender, BindingError> {
    let wire: SenderWire = serde_json::from_str(text).map_err(|_| BindingError::InvalidSender)?;
    match wire {
        SenderWire::Verified(id) => SubjectId::try_from(id.as_str())
            .map(Sender::Verified)
            .map_err(|_| BindingError::InvalidSender),
        SenderWire::Chat(id) => ChatSession::try_from(id.as_str())
            .map(Sender::Chat)
            .map_err(|_| BindingError::InvalidSender),
    }
}
