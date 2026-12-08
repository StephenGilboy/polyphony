//! Wire inputs the shell builds from what it counted or stored: strict
//! typed forms (`deny_unknown_fields`, whole numbers only, no field or key
//! twice), each with its JSON Schema for the generated TypeScript types.
//! They become core values only through the core's public constructors.

use std::collections::BTreeMap;
use std::fmt;
use std::marker::PhantomData;

use schemars::JsonSchema;
use serde::de::{Deserialize, Deserializer, Error, MapAccess, Visitor};

/// A JSON object read into a map that refuses a key given twice (serde's
/// own maps keep the last one silently).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct StrictMap<V>(pub BTreeMap<String, V>);

impl<'de, V: Deserialize<'de>> Deserialize<'de> for StrictMap<V> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Strict<V>(PhantomData<V>);
        impl<'de, V: Deserialize<'de>> Visitor<'de> for Strict<V> {
            type Value = StrictMap<V>;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object with no key twice")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut out = BTreeMap::new();
                while let Some((k, v)) = map.next_entry::<String, V>()? {
                    if out.insert(k, v).is_some() {
                        return Err(A::Error::custom("duplicate key"));
                    }
                }
                Ok(StrictMap(out))
            }
        }
        d.deserialize_map(Strict(PhantomData))
    }
}

impl<V: JsonSchema> JsonSchema for StrictMap<V> {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        <BTreeMap<String, V>>::schema_name()
    }
    fn json_schema(g: &mut schemars::SchemaGenerator) -> schemars::Schema {
        <BTreeMap<String, V>>::json_schema(g)
    }
    fn inline_schema() -> bool {
        true
    }
}

/// Counts by the id of what was counted, for one side of a tally.
pub type CountMap = StrictMap<u64>;

/// The two sides of a tally the shell counted: verified and web, never mixed.
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TallyCountsWire {
    /// Verified senders' counts.
    pub verified: CountMap,
    /// Chat and web visitors' counts.
    pub web: CountMap,
}
