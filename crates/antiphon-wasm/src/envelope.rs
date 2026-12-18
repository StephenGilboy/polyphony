//! The one answer shape every entry point gives, and the binding's error.

use antiphon_core::{ContactError, Rule};
use schemars::JsonSchema;
use serde::Serialize;
use serde::ser::{SerializeStruct, Serializer};

/// What a serializer failure answers. Only a broken `Serialize` impl could
/// cause one; the Worker treats it as a failure outside Antiphon's rules.
const INTERNAL: &str = r#"{"ok":false,"error":{"type":"Internal"}}"#;

/// Why the binding refused a call. Adjacently tagged, like Counterpoint's,
/// Fugue's and Arpeggio's errors: `{"type": "Refused", "detail": {...}}`,
/// or `{"type": "InvalidSender"}` for a variant that holds nothing. Only
/// `Refused` carries anything from the input: the core's own escaped,
/// capped samples (D-99).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", content = "detail")]
pub enum BindingError {
    /// antiphon-core refused one argument: its own problems, with paths from
    /// that argument's `$`, rules and samples.
    Refused {
        /// Which argument: `vocabulary`, `partial`, `message` or `category`.
        argument: String,
        /// The core's problems.
        problems: Vec<ContactError>,
    },
    /// The sender is neither `{"verified": SubjectId}` nor
    /// `{"chat": chat session}`, exactly. Nothing from it is shown.
    InvalidSender,
    /// The Message reference is not one the core makes. Nothing from it is
    /// shown.
    InvalidReference,
    /// `oversized` was asked about an entry point or argument the binding
    /// doesn't have.
    UnknownEntry,
}

impl BindingError {
    pub(crate) fn refused(argument: &str, problems: Vec<ContactError>) -> Self {
        Self::Refused {
            argument: argument.to_owned(),
            problems,
        }
    }

    /// One problem at the argument's `$`, with no sample.
    pub(crate) fn rule(argument: &str, rule: Rule) -> Self {
        Self::refused(
            argument,
            vec![ContactError {
                path: "$".to_owned(),
                rule,
                sample: None,
            }],
        )
    }
}

/// `{"ok": true, "value": T}` or `{"ok": false, "error": BindingError}`.
struct Envelope<'a, T>(&'a Result<T, BindingError>);

impl<T: Serialize> Serialize for Envelope<'_, T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut out = s.serialize_struct("Envelope", 2)?;
        match self.0 {
            Ok(value) => {
                out.serialize_field("ok", &true)?;
                out.serialize_field("value", value)?;
            }
            Err(error) => {
                out.serialize_field("ok", &false)?;
                out.serialize_field("error", error)?;
            }
        }
        out.end()
    }
}

/// The envelope for a result, as JSON text.
pub(crate) fn answer<T: Serialize>(result: Result<T, BindingError>) -> String {
    serde_json::to_string(&Envelope(&result)).unwrap_or_else(|_| INTERNAL.to_owned())
}

/// A plain value as JSON text (not an envelope).
pub(crate) fn plain<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| INTERNAL.to_owned())
}
