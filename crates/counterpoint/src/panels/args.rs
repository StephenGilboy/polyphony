//! A Panel's arguments (CTR-0009 drift 3): exactly its read Tool's
//! arguments, a listed subset with bounds. Checked as written: nothing is
//! clamped, trimmed, case-folded or normalised, and a refusal is a fixed
//! code that never carries the value.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Why a Panel Block was refused. A reason, never a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
pub enum PanelBlockRefusal {
    /// No listed Panel kind has exactly this name.
    UnknownKind,
    /// A page source kind (D-393): a Page never holds another Page.
    SourceKind,
    /// The arguments are not a JSON object.
    ArgsNotObject,
    /// An argument the kind doesn't list (another Tool's, or an extra field).
    UnknownArg,
    /// A required argument is missing.
    MissingArg,
    /// An argument of the wrong JSON type (a float or a string for an
    /// integer, anything but a string for a string).
    WrongArgType,
    /// A string argument longer than its kind allows.
    ArgTooLong,
    /// A string argument with a character outside its charset.
    ArgOutsideCharset,
    /// An integer argument outside its bounds.
    ArgOutOfRange,
}

/// The characters a string argument may hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Charset {
    /// Fugue's slug: lower-case ASCII letters and digits in parts joined by
    /// single hyphens, never empty, no hyphen first or last.
    Slug,
}

impl Charset {
    fn allows(self, s: &str) -> bool {
        match self {
            Self::Slug => {
                !s.is_empty()
                    && s.split('-').all(|part| {
                        !part.is_empty()
                            && part
                                .bytes()
                                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
                    })
            }
        }
    }
}

/// One argument's bounds, as the vocabulary lists them.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum ArgSpec {
    /// A JSON string of at most `max_chars` characters in `charset`.
    String {
        /// The most characters.
        max_chars: u32,
        /// The characters allowed.
        charset: Charset,
        /// Whether the argument must be present.
        required: bool,
    },
    /// A JSON integer (never a float or a string) from `min` to `max`.
    Integer {
        /// The least value.
        min: i64,
        /// The greatest value.
        max: i64,
        /// Whether the argument must be present.
        required: bool,
    },
}

impl ArgSpec {
    pub(crate) fn required(&self) -> bool {
        match self {
            Self::String { required, .. } | Self::Integer { required, .. } => *required,
        }
    }

    /// The bounds' own fault, if they admit nothing.
    pub(crate) fn fault(&self) -> Option<&'static str> {
        match self {
            Self::String { max_chars: 0, .. } => Some("argument max_chars is zero"),
            Self::Integer { min, max, .. } if min > max => Some("argument min above max"),
            _ => None,
        }
    }

    fn check(&self, value: &Value) -> Result<ArgValue, PanelBlockRefusal> {
        match self {
            Self::String {
                max_chars, charset, ..
            } => {
                let Value::String(s) = value else {
                    return Err(PanelBlockRefusal::WrongArgType);
                };
                // Counted only up to one past the cap, so a long string costs
                // no more than a short one.
                let cap = usize::try_from(*max_chars).unwrap_or(usize::MAX);
                if s.chars().take(cap.saturating_add(1)).count() > cap {
                    return Err(PanelBlockRefusal::ArgTooLong);
                }
                if !charset.allows(s) {
                    return Err(PanelBlockRefusal::ArgOutsideCharset);
                }
                Ok(ArgValue::String(s.clone()))
            }
            Self::Integer { min, max, .. } => {
                let Value::Number(n) = value else {
                    return Err(PanelBlockRefusal::WrongArgType);
                };
                if n.is_f64() {
                    return Err(PanelBlockRefusal::WrongArgType);
                }
                // A whole number that isn't an i64 is above every bound.
                match n.as_i64() {
                    Some(i) if (*min..=*max).contains(&i) => Ok(ArgValue::Integer(i)),
                    _ => Err(PanelBlockRefusal::ArgOutOfRange),
                }
            }
        }
    }
}

/// A checked argument's value.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(untagged)]
pub enum ArgValue {
    /// A whole number.
    Integer(i64),
    /// A string, as written.
    String(String),
}

/// A Panel's checked arguments: every member listed for its kind, every
/// required one present, each within its bounds, kept exactly as written.
/// On the wire, its canonical JSON object.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Default, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct PanelArgs(BTreeMap<String, ArgValue>);

impl PanelArgs {
    /// The value of the argument `name`, if given.
    pub fn get(&self, name: &str) -> Option<&ArgValue> {
        self.0.get(name)
    }

    /// Whether no argument was given.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The arguments as canonical JSON: members sorted by name, no
    /// whitespace. What the read sends and what a Copy's key is made from.
    #[must_use]
    pub fn canonical_json(&self) -> String {
        // A map of strings to strings and integers always serialises; the
        // crate denies `expect`, and the tests pin the output.
        serde_json::to_string(&self.0).unwrap_or_default()
    }

    /// `args` checked against `specs`.
    pub(crate) fn check(
        specs: &BTreeMap<String, ArgSpec>,
        args: &Value,
    ) -> Result<Self, PanelBlockRefusal> {
        let Value::Object(given) = args else {
            return Err(PanelBlockRefusal::ArgsNotObject);
        };
        // Every member must be listed before any value is looked at, so a
        // Block naming another Tool's argument is refused as that.
        if given.keys().any(|name| !specs.contains_key(name)) {
            return Err(PanelBlockRefusal::UnknownArg);
        }
        let mut out = BTreeMap::new();
        for (name, spec) in specs {
            match given.get(name) {
                Some(value) => {
                    out.insert(name.clone(), spec.check(value)?);
                }
                None if spec.required() => return Err(PanelBlockRefusal::MissingArg),
                None => {}
            }
        }
        Ok(Self(out))
    }
}
