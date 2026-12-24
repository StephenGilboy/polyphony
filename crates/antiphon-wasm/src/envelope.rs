//! The one answer shape every entry point gives, and the binding's error.

use antiphon_core::{ClaimRefusal, ContactError, Rule};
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
        /// Which argument: `vocabulary`, `partial`, `message`, `reply`,
        /// `category` or `change`.
        argument: String,
        /// The core's problems.
        problems: Vec<ContactError>,
    },
    /// A stored value (a Stored Message, Stored triage record, Stored
    /// correction or the Vocabulary before) failed its reader or is over its cap. Nothing from it is
    /// shown: stored bytes are the sender's words.
    StoredInvalid {
        /// Which argument: `stored`, `triage`, `previous` or `correction`.
        argument: String,
    },
    /// The caller is not the Stored Message's sender.
    NotYours,
    /// The Message came through the chat, whose visitors share one Subject:
    /// there is no sender to mark.
    ChatSender,
    /// A confirmation claim the core refused, and why.
    ClaimRefused {
        /// The core's reason.
        why: ClaimRefusal,
    },
    /// A day, minute or lifetime that isn't a whole number from 0 to
    /// 2^53 - 1 in its range.
    InvalidNumber {
        /// Which argument.
        argument: String,
    },
    /// A wire input the Worker built (the model's answer, the facts, a
    /// notification or flood state) has the wrong shape: not JSON, an
    /// unknown, missing or repeated field, a word outside its set, a number
    /// that isn't whole or in range. Nothing from it is shown.
    InvalidWire {
        /// Which argument.
        argument: String,
    },
    /// The facts don't fit the Stored Message's sender: a standing for a
    /// chat sender, or none for a verified one.
    InvalidStanding,
    /// A nonce that isn't 32 lower-case hex characters.
    InvalidNonce,
    /// The sender is neither `{"verified": SubjectId}` nor
    /// `{"chat": chat session}`, exactly. Nothing from it is shown.
    InvalidSender,
    /// The Message reference is not one the core makes. Nothing from it is
    /// shown.
    InvalidReference,
    /// The core wrote bytes that aren't text, or nothing. Can't happen for
    /// a checked value; never an empty value in its place.
    Internal,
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

/// `StoredInvalid` for `argument`.
pub(crate) fn stored_invalid(argument: &str) -> BindingError {
    BindingError::StoredInvalid {
        argument: argument.to_owned(),
    }
}

/// Bytes the core wrote, as text: `Internal` for bytes that aren't UTF-8
/// or for none, never an empty string in their place.
pub(crate) fn written(bytes: Vec<u8>) -> Result<String, BindingError> {
    match String::from_utf8(bytes) {
        Ok(text) if !text.is_empty() => Ok(text),
        _ => Err(BindingError::Internal),
    }
}

/// `InvalidWire` for `argument`.
pub(crate) fn invalid_wire(argument: &str) -> BindingError {
    BindingError::InvalidWire {
        argument: argument.to_owned(),
    }
}

/// The largest whole number a JavaScript number holds exactly: 2^53 - 1.
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

/// A JavaScript number as a whole number from 0 to `max`, or
/// `InvalidNumber` naming `argument`. Never rounded.
pub(crate) fn whole(n: f64, max: u64, argument: &str) -> Result<u64, BindingError> {
    if (0.0..=MAX_SAFE).contains(&n) && n.fract() == 0.0 {
        // In range and whole, so the cast is exact.
        let n = n as u64;
        if n <= max {
            return Ok(n);
        }
    }
    Err(BindingError::InvalidNumber {
        argument: argument.to_owned(),
    })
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
