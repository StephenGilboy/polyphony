//! Random ids (D-352): a prefix and ten lowercase Crockford base32
//! characters, 50 bits. Ids reveal nothing about Lessons a caller can't see:
//! never sequential, never derived from content.
//!
//! The core has no randomness (D-30), so the Worker passes 8 random bytes
//! as a `u64` and [`LessonId::from_random`] keeps the low 50 bits. Parsing
//! accepts only the canonical form, so one id has one spelling.

use std::fmt;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Serialize;

use crate::error::Rule;

/// Crockford's base32 alphabet, lower case: no `i`, `l`, `o` or `u`.
const ALPHABET: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
/// Characters after the prefix.
const CHARS: usize = 10;
/// Bits an id holds: five per character.
pub const ID_BITS: u32 = 50;
const MASK: u64 = (1 << ID_BITS) - 1;

fn encode(n: u64) -> [u8; CHARS] {
    let mut out = [0u8; CHARS];
    for (i, slot) in out.iter_mut().enumerate() {
        let shift = 5 * (CHARS - 1 - i);
        // Five bits, so always an index into the 32-entry alphabet.
        *slot = ALPHABET[((n >> shift) & 31) as usize];
    }
    out
}

fn decode(s: &str) -> Option<u64> {
    if s.len() != CHARS {
        return None;
    }
    s.bytes().try_fold(0u64, |acc, b| {
        let v = ALPHABET.iter().position(|a| *a == b)?;
        Some((acc << 5) | v as u64)
    })
}

macro_rules! random_id {
    ($(#[$doc:meta])* $name:ident, $prefix:literal) => {
        $(#[$doc])*
        #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $name(u64);

        impl $name {
            /// The id's prefix.
            pub const PREFIX: &'static str = $prefix;

            /// The id made from random bits: the low 50 are kept.
            pub fn from_random(bits: u64) -> Self {
                Self(bits & MASK)
            }

            /// Reads the canonical spelling only.
            pub fn parse(s: &str) -> Result<Self, Rule> {
                s.strip_prefix(Self::PREFIX)
                    .and_then(decode)
                    .map(Self)
                    .ok_or(Rule::InvalidId)
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(Self::PREFIX)?;
                // The alphabet is ASCII.
                f.write_str(std::str::from_utf8(&encode(self.0)).unwrap_or_default())
            }
        }

        impl fmt::Debug for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                fmt::Display::fmt(self, f)
            }
        }

        impl Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.collect_str(self)
            }
        }

        impl JsonSchema for $name {
            fn schema_name() -> std::borrow::Cow<'static, str> {
                stringify!($name).into()
            }
            fn json_schema(_: &mut SchemaGenerator) -> Schema {
                json_schema!({
                    "type": "string",
                    "pattern": concat!("^", $prefix, "[0-9a-hjkmnp-tv-z]{10}$")
                })
            }
        }
    };
}

random_id!(
    /// A published Lesson's id: `L-` and ten base32 characters.
    LessonId,
    "L-"
);
random_id!(
    /// A Proposal's reference until it is published: `P-` and ten base32
    /// characters.
    ProposalRef,
    "P-"
);
random_id!(
    /// A Sketch's reference: `S-` and ten base32 characters.
    SketchRef,
    "S-"
);
random_id!(
    /// A Group's or person Audience's id (D-352): `G-` and ten base32
    /// characters.
    GroupId,
    "G-"
);
