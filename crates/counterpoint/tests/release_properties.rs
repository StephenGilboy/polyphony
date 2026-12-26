//! Properties of the Release file's judge (KIT-0001): what holds for any
//! place in a file and for any bytes.

#[cfg(test)]
mod common;

#[cfg(test)]
mod properties {
    use counterpoint::{
        CounterpointError, Release, ReleaseFieldProblem, ReleaseRefusal, ToolManifest,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    use super::common::{adding, at, garden, refused, with, without};

    /// Every object of the good file that the format closes: its pointer and
    /// its place in an answer.
    const CLOSED: [(&str, &str); 9] = [
        ("", "$"),
        ("/manifest", "$.manifest"),
        ("/manifest/tools/0", "$.manifest.tools[0]"),
        ("/manifest/tools/1", "$.manifest.tools[1]"),
        (
            "/manifest/tools/0/annotations",
            "$.manifest.tools[0].annotations",
        ),
        (
            "/manifest/tools/1/annotations",
            "$.manifest.tools[1].annotations",
        ),
        ("/scopes/0", "$.scopes[0]"),
        ("/scopes/1", "$.scopes[1]"),
        ("/timers/0", "$.timers[0]"),
    ];

    /// The members of the object at `pointer`.
    fn members(pointer: &str) -> Vec<String> {
        let file = garden();
        let object = file.pointer(pointer).unwrap().as_object().unwrap();
        object.keys().cloned().collect()
    }

    #[test]
    fn removing_any_member_but_the_optional_hints_is_refused_at_its_place() {
        for (pointer, place) in CLOSED {
            for key in members(pointer) {
                let text = without(pointer, &key);
                if key == "idempotentHint" {
                    Release::read(text.as_bytes()).unwrap();
                    continue;
                }
                let mark = ".annotations.readOnlyHint";
                let expected = match key.as_str() {
                    "annotations" => at(&format!("{place}{mark}"), ReleaseRefusal::NoReadOnlyMark),
                    "readOnlyHint" => at(&format!("{place}.{key}"), ReleaseRefusal::NoReadOnlyMark),
                    _ => at(&format!("{place}.{key}"), ReleaseRefusal::Missing),
                };
                assert_eq!(refused(&text), expected);
            }
        }
    }

    #[test]
    fn repeating_any_member_is_refused_by_name_at_its_place() {
        // The object is written by hand, its first member twice over.
        for (pointer, place) in CLOSED {
            for key in members(pointer) {
                let object = garden().pointer(pointer).unwrap().clone();
                let member = format!("{}:{}", json!(key), object[&key]);
                let twice = object.to_string().replacen('{', &format!("{{{member},"), 1);
                let text = if pointer.is_empty() {
                    twice
                } else {
                    with(pointer, json!("HERE")).replace("\"HERE\"", &twice)
                };
                assert_eq!(
                    refused(&text),
                    CounterpointError::ReleaseField {
                        at: place.to_owned(),
                        field: key,
                        why: ReleaseFieldProblem::Repeated
                    }
                );
            }
        }
    }

    /// Any JSON value a schema may hold, a few levels deep.
    fn value() -> impl Strategy<Value = Value> {
        let leaf = prop_oneof![
            Just(Value::Null),
            any::<bool>().prop_map(Value::from),
            any::<i64>().prop_map(Value::from),
            any::<f64>().prop_map(Value::from),
            "[ -~]{0,12}".prop_map(Value::from),
        ];
        leaf.prop_recursive(4, 24, 5, |inner| {
            prop_oneof![
                prop::collection::vec(inner.clone(), 0..5).prop_map(Value::from),
                prop::collection::btree_map("[a-z\"\\\\{},:\\[\\]]{1,8}", inner, 0..5)
                    .prop_map(|m| Value::from(serde_json::Map::from_iter(m))),
            ]
        })
    }

    proptest! {
        #[test]
        fn adding_any_field_to_a_closed_object_is_refused_by_name(
            place in prop::sample::select(CLOSED.to_vec()),
            key in "[A-Za-z_]{1,20}",
            v in value(),
        ) {
            let known = members(place.0).contains(&key)
                || ["annotations", "ui", "views"].contains(&key.as_str())
                || key.ends_with("Hint");
            prop_assume!(!known);
            prop_assert_eq!(
                refused(&adding(place.0, &key, v)),
                CounterpointError::ReleaseField {
                    at: place.1.to_owned(),
                    field: key,
                    why: ReleaseFieldProblem::Unknown
                }
            );
        }

        #[test]
        fn any_schema_value_reaches_the_manifest_as_its_own_judge_reads_it(v in value()) {
            let text = adding("/manifest/tools/0/input_schema", "default", v);
            let manifest = {
                let start = text.find("\"manifest\":").unwrap() + "\"manifest\":".len();
                let end = text.rfind(",\"name\":\"Garden log\"").unwrap();
                &text[start..end]
            };
            let release = Release::read(text.as_bytes()).unwrap();
            prop_assert_eq!(release.manifest(), &ToolManifest::from_json(manifest).unwrap());
        }

        #[test]
        fn changing_any_byte_changes_the_fingerprint_or_is_refused(
            place in any::<prop::sample::Index>(),
            byte in any::<u8>(),
        ) {
            let good = garden().to_string().into_bytes();
            let mut changed = good.clone();
            let place = place.index(good.len());
            prop_assume!(changed[place] != byte);
            changed[place] = byte;
            if let Ok(release) = Release::read(&changed) {
                let before = Release::read(&good).unwrap();
                prop_assert_ne!(release.fingerprint(), before.fingerprint());
            }
        }

        #[test]
        fn no_bytes_make_the_judge_panic(bytes in prop::collection::vec(any::<u8>(), 0..300)) {
            let _ = Release::read(&bytes);
        }

        #[test]
        fn no_json_makes_the_judge_panic(
            place in prop::sample::select(vec![
                "/format", "/kit", "/name", "/manifest", "/manifest/tools", "/manifest/tools/0",
                "/manifest/tools/0/input_schema", "/manifest/tools/0/annotations", "/scopes",
                "/scopes/0", "/scopes/0/scope", "/storage", "/timers", "/timers/0/every_hours",
                "/addresses", "/addresses/0", "/links/0", "/files",
            ]),
            v in value(),
        ) {
            let _ = Release::read(with(place, v).as_bytes());
        }
    }
}
