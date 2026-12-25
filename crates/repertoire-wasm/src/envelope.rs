//! The one answer shape every entry point gives, and the binding's error.
//!
//! The error's variants are the chain's shared shapes (REP-0002 plan); the
//! ones no entry point answers yet are used from PR 2b on.

use repertoire_core::{RepertoireError, Rule, SourceLabel};
use schemars::JsonSchema;
use serde::Serialize;
use serde::ser::{SerializeStruct, Serializer};

/// What a serializer failure answers. Only a broken `Serialize` impl could
/// cause one; the Worker treats it as a failure outside Repertoire's rules.
const INTERNAL: &str = r#"{"ok":false,"error":{"type":"Internal"}}"#;

/// Why the binding refused a call. Adjacently tagged, like the other
/// Motifs' bindings: `{"type": "Refused", "detail": {...}}`, or
/// `{"type": "InvalidEnvironment"}` for a variant that holds nothing.
/// Nothing refused is in any variant: `Refused` carries the core's paths
/// and rules, which never hold a sample, and `UseKnownLabel` only a label
/// that is known already.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", content = "detail")]
pub enum BindingError {
    /// repertoire-core refused one argument: its own problems, with paths
    /// from that argument's `$` and rules.
    Refused {
        /// Which argument, e.g. `config`.
        argument: String,
        /// The core's problems.
        problems: Vec<RepertoireError>,
    },
    /// A stored value (a Record, Stored Proposal or Sketch) failed the
    /// core's reader or is over its cap. No path and nothing from it is
    /// shown: stored bytes may hold private text.
    StoredInvalid {
        /// Which argument.
        argument: String,
        /// Which element of a stored list, counted from 0.
        #[serde(skip_serializing_if = "Option::is_none")]
        index: Option<usize>,
    },
    /// The viewer is not exactly one of the viewer forms.
    InvalidViewer,
    /// The Owner value the Worker passed (its `OWNER_SUBJECT_ID`) is not a
    /// SubjectId: unset, unfilled or malformed. The Worker answers
    /// `unavailable`.
    InvalidOwner,
    /// The caller's Subject is neither a SubjectId nor `chat`.
    InvalidSubject,
    /// A day that isn't `YYYY-MM-DD`.
    InvalidDate,
    /// Random bits that aren't 16 lower-case hex digits.
    InvalidRandom,
    /// The environment is not exactly `local`, `staging` or `production`.
    InvalidEnvironment,
    /// A wire input the Worker built has the wrong shape. Nothing from it
    /// is shown.
    InvalidWire {
        /// Which argument.
        argument: String,
    },
    /// `oversized` was asked about an entry point or argument the binding
    /// doesn't have.
    UnknownEntry,
    /// `withdraw` was given a Lesson that is already withdrawn; nothing
    /// changes.
    AlreadyWithdrawn,
    /// A list holds more items than one call takes.
    TooLarge {
        /// Which argument.
        argument: String,
    },
    /// `propose` was given a new Source label that is a known one spelled
    /// another way. The known spelling is the one thing an answer names,
    /// from the labels and the config the Worker passed: nothing of the
    /// Proposal.
    UseKnownLabel {
        /// The spelling to use.
        known: SourceLabel,
    },
    /// The core wrote bytes that aren't text, or nothing. Can't happen for
    /// a checked value; never an empty value in its place.
    Internal,
}

impl BindingError {
    pub(crate) fn refused(argument: &str, problems: Vec<RepertoireError>) -> Self {
        Self::Refused {
            argument: argument.to_owned(),
            problems,
        }
    }

    /// One problem at the argument's `$`.
    pub(crate) fn rule(argument: &str, rule: Rule) -> Self {
        Self::refused(
            argument,
            vec![RepertoireError {
                path: "$".to_owned(),
                rule,
            }],
        )
    }
}

/// `InvalidWire` for `argument`.
pub(crate) fn invalid_wire(argument: &str) -> BindingError {
    BindingError::InvalidWire {
        argument: argument.to_owned(),
    }
}

/// `TooLarge` for `argument`.
pub(crate) fn too_large(argument: &str) -> BindingError {
    BindingError::TooLarge {
        argument: argument.to_owned(),
    }
}

/// `StoredInvalid` for element `index` of `argument`.
pub(crate) fn stored_invalid(argument: &str, index: usize) -> BindingError {
    BindingError::StoredInvalid {
        argument: argument.to_owned(),
        index: Some(index),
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
