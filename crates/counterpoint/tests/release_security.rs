//! Attacker scenarios at the Release file's judge (KIT-0001, D-406, B27):
//! a file written by a repository Polyphony doesn't control.

#[cfg(test)]
mod common;

#[cfg(test)]
mod security {
    use counterpoint::{
        CounterpointError, MAX_RELEASE_BYTES, MAX_RELEASE_NAME_CHARS, MAX_RELEASE_SCOPES,
        MAX_SCOPE_SAYS_CHARS, MAX_SCOPE_TITLE_CHARS, Release, ReleaseFieldProblem, ReleaseRefusal,
        SCOPE_POLICY,
    };
    use serde_json::{Value, json};

    use super::common::{adding, at, garden, refused, with, without};

    fn manifest(place: &str, reason: &str) -> CounterpointError {
        CounterpointError::ReleaseManifest {
            at: place.to_owned(),
            reason: reason.to_owned(),
        }
    }

    fn field(place: &str, field: &str, why: ReleaseFieldProblem) -> CounterpointError {
        CounterpointError::ReleaseField {
            at: place.to_owned(),
            field: field.to_owned(),
            why,
        }
    }

    /// The good file, wholly under another Motif id.
    fn named(motif: &str) -> String {
        let text = garden().to_string();
        text.replace("\"garden", &format!("\"{motif}"))
    }

    // ------------------------------------------ identity confusion

    #[test]
    fn given_a_built_in_or_reserved_motif_id_when_checked_then_it_is_refused() {
        let built_in = SCOPE_POLICY
            .iter()
            .filter_map(|(scope, _, _)| scope.split(':').next());
        for motif in built_in.chain(["site", "cadence"]) {
            assert_eq!(
                refused(&named(motif)),
                at("$.manifest.motif", ReleaseRefusal::TakenMotif),
                "{motif}"
            );
        }
        Release::read(named("orchard").as_bytes()).unwrap();
    }

    #[test]
    fn given_the_name_of_one_of_polyphonys_own_parts_when_checked_then_it_is_refused() {
        for motif in [
            "polyphony",
            "cadence",
            "counterpoint",
            "fermata",
            "overture",
            "segue",
        ] {
            assert_eq!(
                refused(&named(motif)),
                at("$.manifest.motif", ReleaseRefusal::TakenMotif),
                "{motif}"
            );
        }
    }

    #[test]
    fn given_a_motif_id_not_in_its_one_form_when_checked_then_it_is_refused() {
        for motif in ["Garden", "gar-den", "", "g\u{430}rden", "1garden"] {
            assert!(
                matches!(
                    refused(&with("/manifest/motif", json!(motif))),
                    CounterpointError::ReleaseManifest { at, .. } if at == "$.manifest.motif"
                ),
                "{motif}"
            );
        }
    }

    // -------------------------------------------- scope escalation

    #[test]
    fn given_a_tool_or_scope_of_another_motif_when_checked_then_it_is_refused() {
        assert_eq!(
            refused(&with("/manifest/tools/1/name", json!("fugue.publish"))),
            manifest(
                "$.manifest.tools[1]",
                "tool fugue.publish requires scope garden:write, which belongs to another motif"
            )
        );
        assert_eq!(
            refused(&with(
                "/manifest/tools/1/required_scope",
                json!("fugue:write")
            )),
            manifest(
                "$.manifest.tools[1]",
                "tool garden.water requires scope fugue:write, which belongs to another motif"
            )
        );
        let mut file = garden();
        file["manifest"]["tools"][1]["name"] = json!("fugue.publish");
        file["manifest"]["tools"][1]["required_scope"] = json!("fugue:write");
        assert_eq!(
            refused(&file.to_string()),
            manifest(
                "$.manifest.tools[1]",
                "tool fugue.publish is outside motif garden"
            )
        );
        assert_eq!(
            refused(&with("/scopes/0/scope", json!("fugue:write"))),
            at("$.scopes[0].scope", ReleaseRefusal::ScopeOfAnotherMotif)
        );
    }

    #[test]
    fn given_a_tool_whose_scope_is_not_listed_when_checked_then_it_is_refused() {
        let mut file = garden();
        file["scopes"].as_array_mut().unwrap().pop();
        assert_eq!(
            refused(&file.to_string()),
            at(
                "$.manifest.tools[1].required_scope",
                ReleaseRefusal::ScopeNotListed
            )
        );
    }

    #[test]
    fn given_a_listed_scope_no_tool_needs_when_checked_then_it_is_refused() {
        let mut file = garden();
        file["manifest"]["tools"].as_array_mut().unwrap().pop();
        assert_eq!(
            refused(&file.to_string()),
            at("$.scopes[1]", ReleaseRefusal::ScopeUnused)
        );
    }

    #[test]
    fn given_a_read_only_mark_that_disagrees_with_its_scope_when_checked_then_it_is_refused() {
        assert_eq!(
            refused(&with(
                "/manifest/tools/1/annotations/readOnlyHint",
                json!(true)
            )),
            at(
                "$.manifest.tools[1].annotations.readOnlyHint",
                ReleaseRefusal::ReadsUnderAWriteScope
            )
        );
        assert_eq!(
            refused(&with(
                "/manifest/tools/0/annotations/readOnlyHint",
                json!(false)
            )),
            at(
                "$.manifest.tools[0].annotations.readOnlyHint",
                ReleaseRefusal::WritesUnderAReadScope
            )
        );
        // The same lie told by the Scope.
        assert_eq!(
            refused(&with("/scopes/1/effect", json!("read"))),
            at(
                "$.manifest.tools[1].annotations.readOnlyHint",
                ReleaseRefusal::WritesUnderAReadScope
            )
        );
    }

    #[test]
    fn given_a_tool_without_the_read_only_mark_when_checked_then_it_is_refused() {
        let missing = at(
            "$.manifest.tools[1].annotations.readOnlyHint",
            ReleaseRefusal::NoReadOnlyMark,
        );
        for text in [
            without("/manifest/tools/1", "annotations"),
            without("/manifest/tools/1/annotations", "readOnlyHint"),
            with("/manifest/tools/1/annotations", json!(null)),
            with("/manifest/tools/1/annotations/readOnlyHint", json!(null)),
        ] {
            assert_eq!(refused(&text), missing, "{text}");
        }
    }

    #[test]
    fn given_scopes_repeated_or_out_of_order_when_checked_then_they_are_refused() {
        let scopes = garden()["scopes"].clone();
        for list in [json!([scopes[1], scopes[0]]), json!([scopes[0], scopes[0]])] {
            assert_eq!(
                refused(&with("/scopes", list)),
                at("$.scopes[1]", ReleaseRefusal::OutOfOrder)
            );
        }
    }

    #[test]
    fn given_a_scope_or_effect_not_in_its_one_form_when_checked_then_it_is_refused() {
        for scope in ["garden", "garden:", "Garden:read", "garden:read ", "*"] {
            assert_eq!(
                refused(&with("/scopes/0/scope", json!(scope))),
                at("$.scopes[0].scope", ReleaseRefusal::NotAScope)
            );
        }
        for effect in ["Read", "", "admin", "read "] {
            assert_eq!(
                refused(&with("/scopes/0/effect", json!(effect))),
                at("$.scopes[0].effect", ReleaseRefusal::NotAnEffect)
            );
        }
    }

    // ------------------------------------------ versions and names

    #[test]
    fn given_a_version_that_is_not_three_plain_numbers_when_checked_then_it_is_refused() {
        for key in ["version", "kit"] {
            for version in [
                "",
                "1",
                "1.4",
                "1.4.0.0",
                "v1.4.0",
                "1.4.0-rc.1",
                "1.4.0+1",
                "01.4.0",
                "1.4.x",
                " 1.4.0",
                "1.4.0\n",
                "^1.4.0",
                "latest",
                "1.4.65536",
                "1.4.\u{0660}",
            ] {
                assert_eq!(
                    refused(&with(&format!("/{key}"), json!(version))),
                    at(&format!("$.{key}"), ReleaseRefusal::NotAVersion),
                    "{version}"
                );
            }
        }
    }

    #[test]
    fn given_author_text_that_is_empty_too_long_or_edged_with_space_when_checked_then_refused() {
        for (pointer, place, most) in [
            ("/name", "$.name", MAX_RELEASE_NAME_CHARS),
            (
                "/scopes/1/title",
                "$.scopes[1].title",
                MAX_SCOPE_TITLE_CHARS,
            ),
            ("/scopes/1/says", "$.scopes[1].says", MAX_SCOPE_SAYS_CHARS),
        ] {
            Release::read(with(pointer, json!("é".repeat(most))).as_bytes()).unwrap();
            for (text, why) in [
                (String::new(), ReleaseRefusal::Empty),
                ("é".repeat(most + 1), ReleaseRefusal::TooLong),
                (" Garden".to_owned(), ReleaseRefusal::SpaceAtAnEdge),
                ("Garden\u{a0}".to_owned(), ReleaseRefusal::SpaceAtAnEdge),
                ("   ".to_owned(), ReleaseRefusal::SpaceAtAnEdge),
            ] {
                assert_eq!(refused(&with(pointer, json!(text))), at(place, why));
            }
        }
    }

    #[test]
    fn given_author_text_with_a_control_invisible_or_turning_character_when_checked_then_refused() {
        for c in [
            '\n',
            '\t',
            '\r',
            '\0',
            '\u{1b}',
            '\u{7f}',
            '\u{ad}',
            '\u{200b}',
            '\u{202e}',
            '\u{2028}',
            '\u{2066}',
            '\u{3164}',
            '\u{fe0f}',
            '\u{feff}',
            '\u{e0041}',
        ] {
            let text = json!(format!("Garden{c}log"));
            for (pointer, place) in [
                ("/name", "$.name"),
                ("/scopes/0/title", "$.scopes[0].title"),
                ("/scopes/0/says", "$.scopes[0].says"),
            ] {
                assert_eq!(
                    refused(&with(pointer, text.clone())),
                    at(place, ReleaseRefusal::RefusedCharacter),
                    "{c:?}"
                );
            }
        }
        assert_eq!(
            refused(&with(
                "/manifest/tools/0/description",
                json!("Lists\u{202e} beds.")
            )),
            manifest(
                "$.manifest.tools[0]",
                "invalid description: it holds a refused character"
            )
        );
    }

    // -------------------------------------- malformed and oversized

    #[test]
    fn given_an_unknown_field_at_any_depth_when_checked_then_it_is_refused_by_name() {
        for (pointer, place) in [
            ("", "$"),
            ("/manifest", "$.manifest"),
            ("/manifest/tools/1", "$.manifest.tools[1]"),
            (
                "/manifest/tools/1/annotations",
                "$.manifest.tools[1].annotations",
            ),
            ("/scopes/1", "$.scopes[1]"),
        ] {
            assert_eq!(
                refused(&adding(pointer, "secrets", json!([]))),
                field(place, "secrets", ReleaseFieldProblem::Unknown)
            );
        }
    }

    #[test]
    fn given_a_repeated_key_at_any_depth_when_checked_then_it_is_refused_by_name() {
        let good = garden().to_string();
        for (once, twice, place, name) in [
            (
                "\"version\":\"1.4.0\"",
                "\"version\":\"1.4.0\",\"versio\\u006e\":\"9.9.9\"",
                "$",
                "version",
            ),
            ("\"format\":1", "\"format\":1,\"format\":1", "$", "format"),
            (
                "\"motif\":\"garden\"",
                "\"motif\":\"garden\",\"motif\":\"fugue\"",
                "$.manifest",
                "motif",
            ),
            (
                "\"required_scope\":\"garden:write\"",
                "\"required_scope\":\"garden:write\",\"required_scope\":\"garden:read\"",
                "$.manifest.tools[1]",
                "required_scope",
            ),
            (
                "\"readOnlyHint\":false",
                "\"readOnlyHint\":true,\"readOnlyHint\":false",
                "$.manifest.tools[1].annotations",
                "readOnlyHint",
            ),
            (
                "\"effect\":\"write\"",
                "\"effect\":\"write\",\"effect\":\"read\"",
                "$.scopes[1]",
                "effect",
            ),
        ] {
            let text = good.replacen(once, twice, 1);
            assert_ne!(text, good);
            assert_eq!(
                refused(&text),
                field(place, name, ReleaseFieldProblem::Repeated)
            );
        }
    }

    #[test]
    fn given_a_repeated_key_inside_an_input_schema_when_checked_then_only_its_place_is_told() {
        let good = garden().to_string();
        let text = good.replacen("\"maxLength\":40", "\"x\":[{\"hush\":1,\"hush\":2}]", 1);
        assert_ne!(text, good);
        assert_eq!(
            refused(&text),
            at(
                "$.manifest.tools[0].input_schema",
                ReleaseRefusal::RepeatedSchemaKey
            )
        );
    }

    #[test]
    fn given_a_manifest_with_a_view_when_checked_then_it_is_refused() {
        let view = json!({"uri": "ui://garden/map", "sha256": "0".repeat(64)});
        for views in [json!([view]), json!([]), json!(null)] {
            assert_eq!(
                refused(&adding("/manifest", "views", views)),
                at("$.manifest.views", ReleaseRefusal::NoViews)
            );
        }
        for ui in [json!({"view": "ui://garden/map"}), json!(null)] {
            assert_eq!(
                refused(&adding("/manifest/tools/0", "ui", ui)),
                at("$.manifest.tools[0].ui", ReleaseRefusal::NoViews)
            );
        }
    }

    #[test]
    fn given_bytes_that_are_not_utf8_or_start_with_a_mark_when_read_then_they_are_refused() {
        let good = garden().to_string();
        let mut marked = b"\xef\xbb\xbf".to_vec();
        marked.extend_from_slice(good.as_bytes());
        assert_eq!(
            Release::read(&marked),
            Err(at("$", ReleaseRefusal::ByteOrderMark))
        );
        let mut broken = good.clone().into_bytes();
        let place = good.find("Garden log").unwrap();
        broken[place] = 0xff;
        let utf16: Vec<u8> = good.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let mut utf16_marked = vec![0xff, 0xfe];
        utf16_marked.extend_from_slice(&utf16);
        for bytes in [broken, utf16_marked, b"\xc0\xaf".to_vec()] {
            assert_eq!(Release::read(&bytes), Err(at("$", ReleaseRefusal::NotUtf8)));
        }
    }

    #[test]
    fn given_a_file_over_the_size_bound_when_read_then_it_is_refused_before_it_is_parsed() {
        let mut text = garden().to_string();
        text.push_str(&" ".repeat(MAX_RELEASE_BYTES - text.len()));
        Release::read(text.as_bytes()).unwrap();
        text.push(' ');
        assert_eq!(
            refused(&text),
            CounterpointError::ReleaseTooLarge {
                len: MAX_RELEASE_BYTES + 1
            }
        );
        assert_eq!(
            Release::read(&vec![0xff; MAX_RELEASE_BYTES + 1]),
            Err(CounterpointError::ReleaseTooLarge {
                len: MAX_RELEASE_BYTES + 1
            })
        );
    }

    #[test]
    fn given_a_file_nested_too_deep_when_read_then_it_is_refused_before_it_is_parsed() {
        let nested = |levels: usize| {
            garden().to_string().replacen(
                "\"maxLength\":40",
                &format!("\"default\":{}{}", "[".repeat(levels), "]".repeat(levels)),
                1,
            )
        };
        // The schema, its properties and `bed` are levels 1 to 3 of 32.
        Release::read(nested(29).as_bytes()).unwrap();
        for text in [nested(30), "[".repeat(100_000)] {
            assert_eq!(refused(&text), at("$", ReleaseRefusal::TooDeep));
        }
    }

    #[test]
    fn given_more_scopes_than_the_bound_when_checked_then_they_are_refused_before_any_is_read() {
        let many = vec![Value::Null; MAX_RELEASE_SCOPES + 1];
        assert_eq!(
            refused(&with("/scopes", json!(many))),
            at("$.scopes", ReleaseRefusal::TooMany)
        );
        assert_eq!(
            refused(&with("/scopes", json!(many[1..]))),
            at("$.scopes[0]", ReleaseRefusal::NotAnObject)
        );
    }

    // ------------------------------------------------------- leakage

    #[test]
    fn given_a_hostile_field_name_when_refused_then_the_answer_holds_it_cut_and_cleaned() {
        let name = format!("a\u{202e}\n{}", "b".repeat(100));
        let error = refused(&adding("", &name, json!("hush")));
        assert_eq!(
            error,
            field(
                "$",
                &format!("a\u{fffd}\u{fffd}{}", "b".repeat(61)),
                ReleaseFieldProblem::Unknown
            )
        );
    }

    #[test]
    fn given_a_hostile_tool_name_when_refused_then_no_answer_holds_a_refused_character_raw() {
        for c in [
            '\u{202e}',
            '\u{3164}',
            '\u{115f}',
            '\u{200b}',
            '\n',
            '\u{e0041}',
        ] {
            let error = refused(&with(
                "/manifest/tools/0/name",
                json!(format!("garden.{c}beds")),
            ));
            let json = serde_json::to_string(&error).unwrap();
            for text in [json, error.to_string()] {
                assert!(
                    !text.chars().any(counterpoint::refused::is_refused),
                    "{c:?}"
                );
            }
        }
    }

    #[test]
    fn given_a_wrong_value_when_refused_then_the_answer_never_quotes_it() {
        for pointer in [
            "/kit",
            "/version",
            "/name",
            "/scopes/0/scope",
            "/scopes/0/effect",
            "/manifest/tools/0/annotations",
            "/manifest/tools/0/input_schema",
            "/manifest/tools",
        ] {
            let error = refused(&with(pointer, json!("hush\u{0} ")));
            assert!(!format!("{error} {error:?}").contains("hush"), "{pointer}");
        }
    }
}
