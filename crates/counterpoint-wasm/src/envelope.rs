//! The one answer shape every entry point gives, and the shared input
//! conversions.

use counterpoint::{CounterpointError, UnixSeconds};
use serde::Serialize;
use serde::ser::{SerializeStruct, Serializer};

/// What a serializer failure answers. Only a broken `Serialize` impl could
/// cause one; the shell treats it as a failure outside Counterpoint's rules.
const INTERNAL: &str = r#"{"ok":false,"error":{"type":"Internal"}}"#;

/// `{"ok": true, "value": T}` or `{"ok": false, "error": CounterpointError}`.
struct Envelope<'a, T>(&'a Result<T, CounterpointError>);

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
pub(crate) fn answer<T: Serialize>(result: Result<T, CounterpointError>) -> String {
    serde_json::to_string(&Envelope(&result)).unwrap_or_else(|_| INTERNAL.to_owned())
}

/// A plain value as JSON text (not an envelope).
pub(crate) fn plain<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| INTERNAL.to_owned())
}

/// A JavaScript number as Unix seconds: a whole, finite number from 0 to
/// `UnixSeconds::MAX`, or `TimeOutOfRange`. Never rounded.
pub(crate) fn unix_seconds(n: f64) -> Result<UnixSeconds, CounterpointError> {
    // Exactly representable bound: 2^53 - 1.
    const MAX: f64 = 9_007_199_254_740_991.0;
    if (0.0..=MAX).contains(&n) && n.fract() == 0.0 {
        // In range and whole, so the cast is exact.
        UnixSeconds::try_from(n as u64)
    } else {
        Err(CounterpointError::TimeOutOfRange)
    }
}

/// Claims or signed claims longer than any that could be signed are refused
/// by length before any parsing, as `split` does.
pub(crate) fn claims_size(s: &str) -> Result<(), CounterpointError> {
    if s.len() > counterpoint::MAX_SIGNED_CLAIMS_BYTES {
        Err(CounterpointError::ClaimsTooLarge { len: s.len() })
    } else {
        Ok(())
    }
}
