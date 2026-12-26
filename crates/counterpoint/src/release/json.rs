//! JSON read into a tree that keeps what `serde_json::Value` drops: every
//! repeated key, and the file's own order. It knows nothing of the Release
//! file, so it could serve every strict reader here (FU-073).

use std::fmt;

use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Number, Value};

/// A JSON value. An object's members are in the text's order, repeats too.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Json {
    Null,
    Bool(bool),
    Number(Number),
    Text(String),
    List(Vec<Json>),
    Object(Vec<(String, Json)>),
}

impl Json {
    /// Whether an object anywhere in the value has the same key twice.
    pub(super) fn has_repeated_key(&self) -> bool {
        match self {
            Json::Object(members) => {
                let mut seen = std::collections::BTreeSet::new();
                members
                    .iter()
                    .any(|(key, value)| !seen.insert(key) || value.has_repeated_key())
            }
            Json::List(items) => items.iter().any(Json::has_repeated_key),
            Json::Null | Json::Bool(_) | Json::Number(_) | Json::Text(_) => false,
        }
    }

    /// The value as `serde_json`'s. Of a repeated key the last one stays, so
    /// ask [`Json::has_repeated_key`] first.
    pub(super) fn to_value(&self) -> Value {
        match self {
            Json::Null => Value::Null,
            Json::Bool(b) => Value::Bool(*b),
            Json::Number(n) => Value::Number(n.clone()),
            Json::Text(s) => Value::String(s.clone()),
            Json::List(items) => items.iter().map(Json::to_value).collect(),
            Json::Object(members) => Value::Object(
                members
                    .iter()
                    .map(|(key, value)| (key.clone(), value.to_value()))
                    .collect::<Map<_, _>>(),
            ),
        }
    }
}

impl<'de> Deserialize<'de> for Json {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        // deserialize_any keeps serde_json's own recursion limit in force.
        deserializer.deserialize_any(JsonVisitor)
    }
}

struct JsonVisitor;

impl<'de> Visitor<'de> for JsonVisitor {
    type Value = Json;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("any JSON value")
    }

    fn visit_unit<E: de::Error>(self) -> Result<Json, E> {
        Ok(Json::Null)
    }

    fn visit_bool<E: de::Error>(self, v: bool) -> Result<Json, E> {
        Ok(Json::Bool(v))
    }

    fn visit_i64<E: de::Error>(self, v: i64) -> Result<Json, E> {
        Ok(Json::Number(v.into()))
    }

    fn visit_u64<E: de::Error>(self, v: u64) -> Result<Json, E> {
        Ok(Json::Number(v.into()))
    }

    fn visit_f64<E: de::Error>(self, v: f64) -> Result<Json, E> {
        // serde_json's text parser refuses a number out of f64's range itself.
        Number::from_f64(v)
            .map(Json::Number)
            .ok_or_else(|| E::custom("non-finite number"))
    }

    fn visit_str<E: de::Error>(self, v: &str) -> Result<Json, E> {
        Ok(Json::Text(v.to_owned()))
    }

    fn visit_string<E: de::Error>(self, v: String) -> Result<Json, E> {
        Ok(Json::Text(v))
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Json, A::Error> {
        let mut items = Vec::new();
        while let Some(item) = seq.next_element()? {
            items.push(item);
        }
        Ok(Json::List(items))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Json, A::Error> {
        let mut members = Vec::new();
        while let Some(member) = map.next_entry()? {
            members.push(member);
        }
        Ok(Json::Object(members))
    }
}

/// The text of each value in `object`'s own members, in order, with no space
/// around it. `object` must be the text of one JSON object that has already
/// parsed: then a comma or colon outside a string and one bracket deep can
/// only be the object's own. Found by position, so a repeated key, or one
/// written with escapes, can't mislead it.
///
/// serde_json's `raw_value` does this too, but it is banned here
/// (RUSTSEC-2026-0649).
pub(super) fn member_texts(object: &str) -> Vec<&str> {
    let mut texts = Vec::new();
    let mut in_string = false;
    let mut escaped = false;
    let mut depth = 0_usize;
    let mut start = None;
    for (i, b) in object.bytes().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b':' if depth == 1 => start = Some(i + 1),
            b',' | b'}' if depth == 1 => {
                if let Some(value) = start.take().and_then(|start| object.get(start..i)) {
                    texts.push(value.trim_ascii());
                }
                if b == b'}' {
                    depth = 0;
                }
            }
            b'{' | b'[' => depth += 1,
            b'}' | b']' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    texts
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;
    use serde_json::Value;

    use super::{Json, member_texts};

    #[test]
    fn repeated_keys_and_the_order_of_members_are_kept() {
        let json: Json = serde_json::from_str(r#"{"b":1,"a":[null,true],"b":"x"}"#).unwrap();
        assert_eq!(
            json,
            Json::Object(vec![
                ("b".to_owned(), Json::Number(1.into())),
                (
                    "a".to_owned(),
                    Json::List(vec![Json::Null, Json::Bool(true)])
                ),
                ("b".to_owned(), Json::Text("x".to_owned())),
            ])
        );
        assert!(json.has_repeated_key());
    }

    #[test]
    fn the_same_key_in_two_objects_is_not_a_repeat() {
        let json: Json = serde_json::from_str(r#"{"a":{"a":1},"b":[{"a":1},{"a":1}]}"#).unwrap();
        assert!(!json.has_repeated_key());
    }

    #[test]
    fn a_members_text_is_its_exact_bytes_with_no_space_around_it() {
        assert_eq!(
            member_texts(" { \"a\" : 1.50 ,\n\"\\\"b:,}\" :\t[ {\"c\": 2} , 3 ] , \"é\":\"}\" } "),
            ["1.50", "[ {\"c\": 2} , 3 ]", "\"}\""]
        );
        assert!(member_texts(" { } ").is_empty());
    }

    fn json_text() -> impl Strategy<Value = String> {
        let leaf = prop_oneof![
            Just("null".to_owned()),
            any::<i64>().prop_map(|n| n.to_string()),
            any::<f64>().prop_map(|n| Value::from(n).to_string()),
            any::<String>().prop_map(|s| Value::from(s).to_string()),
            "[\"\\\\{}:,\\[\\]]{0,6}".prop_map(|s| Value::from(s).to_string()),
        ];
        leaf.prop_recursive(4, 32, 4, |inner| {
            prop_oneof![
                prop::collection::vec(inner.clone(), 0..4)
                    .prop_map(|items| format!("[{}]", items.join(" , "))),
                object(inner),
            ]
        })
    }

    fn object(value: impl Strategy<Value = String>) -> impl Strategy<Value = String> {
        // Few keys, so that some repeat.
        prop::collection::vec(("[ab\"\\\\:,}]{1,2}", value), 0..5).prop_map(|members| {
            let members: Vec<_> = members
                .iter()
                .map(|(key, value)| format!("{} :\n{value}", Value::from(key.as_str())))
                .collect();
            format!("{{ {} }}", members.join(","))
        })
    }

    proptest! {
        #[test]
        fn the_member_scan_agrees_with_the_parser(text in object(json_text())) {
            let Json::Object(members) = serde_json::from_str(&text).unwrap() else {
                panic!("not an object: {text}");
            };
            let read: Vec<Json> = member_texts(&text)
                .iter()
                .map(|value| serde_json::from_str(value).unwrap())
                .collect();
            let values: Vec<Json> = members.into_iter().map(|(_, value)| value).collect();
            prop_assert_eq!(read, values);
        }

        #[test]
        fn the_member_scan_never_panics(text in any::<String>()) {
            let _ = member_texts(&text);
        }
    }
}
