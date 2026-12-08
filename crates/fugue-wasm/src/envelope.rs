//! The one answer shape every entry point gives, the binding's error, and
//! the shared input conversions.

use fugue_core::FugueError;
use schemars::JsonSchema;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde::ser::{SerializeStruct, Serializer};

/// What a serializer failure answers. Only a broken `Serialize` impl could
/// cause one; the shell treats it as a failure outside Fugue's rules.
const INTERNAL: &str = r#"{"ok":false,"error":{"type":"Internal"}}"#;

/// Why the binding refused a call. Adjacently tagged, like Counterpoint's
/// errors: `{"type": "Refused", "detail": {"problems": [...]}}`, or
/// `{"type": "QueryMismatch"}` for a variant that holds nothing.
///
/// A path here names the entry point's argument (`counts`, `logged[2]`) or
/// a field of it (`call.sender.subject`). It never holds any part of the input,
/// and nothing from serde's own message is kept, since serde messages echo
/// values (D-118).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "type", content = "detail")]
pub enum BindingError {
    /// fugue-core refused the input: its own problems, with their paths,
    /// rules and (for reader text) hints.
    Refused {
        /// The core's problems.
        problems: Vec<FugueError>,
    },
    /// A wire input the shell built has the wrong shape: not JSON, an
    /// unknown or missing field, a duplicate key, a float, a negative or
    /// out-of-range number, an id the core refuses, or a value that names
    /// something the other arguments don't hold.
    WireShape {
        /// Where.
        path: String,
    },
    /// A wire input or array over the cap `limits()` gives for it.
    TooLarge {
        /// Which argument.
        path: String,
    },
    /// `latest_page` recomputed a different query from the one phase one
    /// gave; no page and no cursor.
    QueryMismatch,
    /// `moderate` was given a Response's sender key other than the one its
    /// gate was made for; no Decision.
    GateMismatch,
    /// Two keys in one key set have the same bytes: the duplicate-key key
    /// and a Feed cursor key, or two Feed cursor keys.
    SameKeyBytes,
}

impl From<Vec<FugueError>> for BindingError {
    fn from(problems: Vec<FugueError>) -> Self {
        Self::Refused { problems }
    }
}

impl From<FugueError> for BindingError {
    fn from(problem: FugueError) -> Self {
        Self::Refused {
            problems: vec![problem],
        }
    }
}

/// A wire-shape refusal at `path`.
pub(crate) fn shape(path: impl Into<String>) -> BindingError {
    BindingError::WireShape { path: path.into() }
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

/// A wire input read strictly into its typed form (`deny_unknown_fields`,
/// whole numbers only, no duplicate field or key). Any problem is a
/// `WireShape` at `path`, never serde's message.
pub(crate) fn wire<T: DeserializeOwned>(text: &str, path: &str) -> Result<T, BindingError> {
    serde_json::from_str(text).map_err(|_| shape(path))
}

/// The largest whole number a JavaScript number holds exactly: 2^53 - 1.
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

/// A JavaScript number as a whole, non-negative count: finite, whole, from
/// 0 to 2^53 - 1, or `WireShape` at `path`. Never rounded.
pub(crate) fn whole(n: f64, path: &str) -> Result<u64, BindingError> {
    if (0.0..=MAX_SAFE).contains(&n) && n.fract() == 0.0 {
        // In range and whole, so the cast is exact.
        Ok(n as u64)
    } else {
        Err(shape(path))
    }
}

/// A JavaScript number as Unix seconds (range-checked by the core).
pub(crate) fn seconds(n: f64, path: &str) -> Result<fugue_core::UnixSeconds, BindingError> {
    fugue_core::UnixSeconds::new(whole(n, path)?).ok_or_else(|| shape(path))
}

/// A JavaScript number as a UTC day.
pub(crate) fn day(n: f64, path: &str) -> Result<fugue_core::Day, BindingError> {
    u32::try_from(whole(n, path)?)
        .map(fugue_core::Day)
        .map_err(|_| shape(path))
}
