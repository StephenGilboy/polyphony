//! Behaviour of the Release file's judge (KIT-0001, D-406): what a good file
//! becomes, the one order of checks, and the place each answer names.

#[cfg(test)]
mod common;

#[cfg(test)]
mod acceptance {
    use counterpoint::{
        CounterpointError, Effect, JsonErrorCategory, MAX_RELEASE_BYTES, Release,
        ReleaseFieldProblem, ReleaseRefusal, ReleaseStorage, Sha256Digest, ToolManifest,
    };
    use serde_json::{Value, json};

    use super::common::{adding, at, garden, refused, with, without};

    #[test]
    fn given_a_file_that_keeps_every_rule_when_read_then_the_release_names_what_it_says() {
        let text = garden().to_string();
        let release = Release::read(text.as_bytes()).unwrap();
        assert_eq!(release.motif().as_str(), "garden");
        assert_eq!(release.name(), "Garden log");
        assert_eq!(release.version().to_string(), "1.4.0");
        assert_eq!(release.kit().to_string(), "0.1.0");
        assert_eq!(release.manifest().tools().len(), 2);
        let scopes: Vec<_> = release
            .scopes()
            .iter()
            .map(|s| (s.scope().as_str(), s.effect(), s.title(), s.says()))
            .collect();
        assert_eq!(
            scopes,
            [
                (
                    "garden:read",
                    Effect::Read,
                    "See your garden",
                    "Beds, plants, and what needs water."
                ),
                (
                    "garden:write",
                    Effect::Write,
                    "Keep your garden log",
                    "Notes what you planted and watered."
                ),
            ]
        );
    }

    #[test]
    fn given_a_motif_with_no_tools_when_read_then_it_needs_no_scope() {
        let mut file = garden();
        file["manifest"]["tools"] = json!([]);
        file["scopes"] = json!([]);
        let release = Release::read(file.to_string().as_bytes()).unwrap();
        assert!(release.scopes().is_empty());
    }

    #[test]
    fn given_a_good_file_when_read_then_its_fingerprint_is_the_sha256_of_its_exact_bytes() {
        let compact = garden().to_string();
        let pretty = serde_json::to_string_pretty(&garden()).unwrap();
        for text in [&compact, &pretty] {
            let release = Release::read(text.as_bytes()).unwrap();
            assert_eq!(release.fingerprint(), &Sha256Digest::of(text.as_bytes()));
        }
        assert_ne!(
            Release::read(compact.as_bytes()).unwrap().fingerprint(),
            Release::read(pretty.as_bytes()).unwrap().fingerprint()
        );
    }

    #[test]
    fn given_space_around_a_good_file_when_read_then_the_fingerprint_covers_it_too() {
        let good = garden().to_string();
        for text in [format!("{good}\n"), format!("\r\n {good}")] {
            let release = Release::read(text.as_bytes()).unwrap();
            assert_eq!(release.fingerprint(), &Sha256Digest::of(text.as_bytes()));
            assert_ne!(release.fingerprint(), &Sha256Digest::of(good.as_bytes()));
        }
    }

    #[test]
    fn given_a_higher_format_when_read_then_it_is_too_new_whatever_else_it_holds() {
        assert_eq!(
            refused(r#"{"format": 2, "colour": "green", "colour": 1}"#),
            CounterpointError::ReleaseFormatTooNew { format: 2 }
        );
    }

    #[test]
    fn given_a_format_that_is_not_a_whole_number_above_zero_when_read_then_it_is_not_too_new() {
        for format in [
            "0", "-1", "1.0", "1e0", "2.5", "\"1\"", "null", "true", "[]",
        ] {
            let text = garden()
                .to_string()
                .replace("\"format\":1", &format!("\"format\":{format}"));
            assert_eq!(
                refused(&text),
                at("$.format", ReleaseRefusal::NotAFormat),
                "{format}"
            );
        }
        assert_eq!(
            refused(&without("", "format")),
            at("$.format", ReleaseRefusal::Missing)
        );
    }

    #[test]
    fn given_text_that_is_not_json_when_read_then_the_answer_is_its_line_and_column() {
        assert_eq!(
            refused("{\n  \"format\": 1,\n  oops\n}"),
            CounterpointError::MalformedRelease {
                line: 3,
                column: 3,
                category: JsonErrorCategory::Syntax
            }
        );
        assert!(matches!(
            refused(""),
            CounterpointError::MalformedRelease {
                category: JsonErrorCategory::Eof,
                ..
            }
        ));
        for text in ["[]", "1", "null", "\"garden\""] {
            assert_eq!(
                refused(text),
                at("$", ReleaseRefusal::NotAnObject),
                "{text}"
            );
        }
    }

    #[test]
    fn given_any_part_left_out_when_read_then_it_is_refused_as_missing_at_its_place() {
        for (pointer, place, keys) in [
            (
                "",
                "$",
                &[
                    "kit",
                    "version",
                    "name",
                    "manifest",
                    "scopes",
                    "storage",
                    "timers",
                    "addresses",
                    "links",
                    "packages",
                    "files",
                ][..],
            ),
            ("/manifest", "$.manifest", &["motif", "contract", "tools"]),
            (
                "/manifest/tools/1",
                "$.manifest.tools[1]",
                &["name", "description", "input_schema", "required_scope"],
            ),
            (
                "/scopes/1",
                "$.scopes[1]",
                &["scope", "effect", "title", "says"],
            ),
            ("/timers/1", "$.timers[1]", &["name", "every_hours"]),
            ("/packages/1", "$.packages[1]", &["name", "version"]),
            ("/files/1", "$.files[1]", &["path", "bytes", "sha256"]),
        ] {
            for key in keys {
                assert_eq!(
                    refused(&without(pointer, key)),
                    at(&format!("{place}.{key}"), ReleaseRefusal::Missing)
                );
            }
        }
    }

    #[test]
    fn given_a_part_that_is_not_a_list_when_read_then_it_is_refused() {
        for key in [
            "storage",
            "timers",
            "addresses",
            "links",
            "packages",
            "files",
        ] {
            for value in [json!({}), json!(null), json!("none")] {
                assert_eq!(
                    refused(&with(&format!("/{key}"), value)),
                    at(&format!("$.{key}"), ReleaseRefusal::NotAList)
                );
            }
        }
    }

    #[test]
    fn given_a_motif_that_asks_for_nothing_when_read_then_empty_lists_say_so_and_pass() {
        let mut file = garden();
        for key in ["storage", "timers", "addresses", "links", "packages"] {
            file[key] = json!([]);
        }
        file["files"].as_array_mut().unwrap().truncate(1);
        let release = Release::read(file.to_string().as_bytes()).unwrap();
        assert!(release.storage().is_empty() && release.timers().is_empty());
        assert!(release.addresses().is_empty() && release.links().is_empty());
        assert!(release.packages().is_empty());
    }

    #[test]
    fn given_what_a_motif_is_made_of_when_read_then_the_release_holds_it_as_written() {
        let release = Release::read(garden().to_string().as_bytes()).unwrap();
        let packages: Vec<_> = release
            .packages()
            .iter()
            .map(|p| (p.name(), p.version()))
            .collect();
        assert_eq!(
            packages,
            [("@garden/soil", "2.1.0-beta.1"), ("example", "1.0.0")]
        );
        let files: Vec<_> = release
            .files()
            .iter()
            .map(|f| (f.path(), f.bytes(), f.sha256().as_str().to_owned()))
            .collect();
        assert_eq!(
            files,
            [
                ("motif.js", 48_213, "a".repeat(64)),
                ("sql/0001_beds.sql", 312, "b".repeat(64)),
                ("sql/0002_waterings.sql", 97, "c".repeat(64)),
            ]
        );
    }

    #[test]
    fn given_what_a_motif_reaches_when_read_then_the_release_holds_it_as_written() {
        let release = Release::read(garden().to_string().as_bytes()).unwrap();
        assert_eq!(release.storage(), [ReleaseStorage::Database]);
        let timers: Vec<_> = release
            .timers()
            .iter()
            .map(|t| (t.name(), t.every_hours()))
            .collect();
        assert_eq!(timers, [("remind", 24), ("tidy", 6)]);
        let addresses: Vec<_> = release
            .addresses()
            .iter()
            .map(|a| (a.as_str(), a.host()))
            .collect();
        assert_eq!(
            addresses,
            [
                ("api.weather.example/v1/", "api.weather.example"),
                ("seeds.example.com/", "seeds.example.com"),
            ]
        );
        let links: Vec<_> = release.links().iter().map(|l| l.as_str()).collect();
        assert_eq!(links, ["example.com"]);
    }

    #[test]
    fn given_a_value_of_the_wrong_kind_when_read_then_the_answer_says_what_was_wanted() {
        for (pointer, place, why) in [
            ("/kit", "$.kit", ReleaseRefusal::NotText),
            ("/version", "$.version", ReleaseRefusal::NotText),
            ("/name", "$.name", ReleaseRefusal::NotText),
            ("/manifest", "$.manifest", ReleaseRefusal::NotAnObject),
            (
                "/manifest/motif",
                "$.manifest.motif",
                ReleaseRefusal::NotText,
            ),
            (
                "/manifest/contract",
                "$.manifest.contract",
                ReleaseRefusal::NotText,
            ),
            (
                "/manifest/tools",
                "$.manifest.tools",
                ReleaseRefusal::NotAList,
            ),
            (
                "/manifest/tools/0",
                "$.manifest.tools[0]",
                ReleaseRefusal::NotAnObject,
            ),
            (
                "/manifest/tools/0/name",
                "$.manifest.tools[0].name",
                ReleaseRefusal::NotText,
            ),
            (
                "/manifest/tools/0/annotations",
                "$.manifest.tools[0].annotations",
                ReleaseRefusal::NotAnObject,
            ),
            (
                "/manifest/tools/0/annotations/readOnlyHint",
                "$.manifest.tools[0].annotations.readOnlyHint",
                ReleaseRefusal::NotTrueOrFalse,
            ),
            ("/storage/0", "$.storage[0]", ReleaseRefusal::NotAStorage),
            ("/timers/0", "$.timers[0]", ReleaseRefusal::NotAnObject),
            (
                "/timers/0/name",
                "$.timers[0].name",
                ReleaseRefusal::NotText,
            ),
            ("/addresses/0", "$.addresses[0]", ReleaseRefusal::NotText),
            ("/links/0", "$.links[0]", ReleaseRefusal::NotText),
            ("/packages/0", "$.packages[0]", ReleaseRefusal::NotAnObject),
            (
                "/packages/0/name",
                "$.packages[0].name",
                ReleaseRefusal::NotText,
            ),
            (
                "/packages/0/version",
                "$.packages[0].version",
                ReleaseRefusal::NotText,
            ),
            ("/files/0", "$.files[0]", ReleaseRefusal::NotAnObject),
            ("/files/0/path", "$.files[0].path", ReleaseRefusal::NotText),
            (
                "/files/0/sha256",
                "$.files[0].sha256",
                ReleaseRefusal::NotText,
            ),
            ("/scopes", "$.scopes", ReleaseRefusal::NotAList),
            ("/scopes/0", "$.scopes[0]", ReleaseRefusal::NotAnObject),
            (
                "/scopes/0/title",
                "$.scopes[0].title",
                ReleaseRefusal::NotText,
            ),
            (
                "/scopes/0/effect",
                "$.scopes[0].effect",
                ReleaseRefusal::NotAnEffect,
            ),
        ] {
            assert_eq!(refused(&with(pointer, json!(7))), at(place, why));
        }
    }

    // ------------------------------------------------------ one order

    /// Each step of the order breaks its rule, on top of every later one.
    #[test]
    fn given_two_broken_rules_when_read_then_the_earlier_step_answers() {
        let mut file = garden();
        // Last first: tables with no database to hold them, then a Scope no
        // Tool needs.
        file["storage"] = json!([]);
        let mut answers = vec![refused(&file.to_string())];
        file["scopes"].as_array_mut().unwrap().push(json!({
            "scope": "garden:zeal", "effect": "read", "title": "Zeal", "says": "Zeal."
        }));
        answers.push(refused(&file.to_string()));
        let steps: [(&str, Value); 12] = [
            ("/files/0/bytes", json!(0)),
            ("/packages/0/version", json!("*")),
            ("/links/0", json!("")),
            ("/addresses/0", json!("")),
            ("/timers/0/name", json!("")),
            ("/storage", json!([""])),
            ("/scopes/0/says", json!("")),
            ("/manifest/tools/1/description", json!("")),
            ("/manifest/contract", json!("one")),
            ("/name", json!("")),
            ("/version", json!("1.4")),
            ("/kit", json!("0.1")),
        ];
        for (pointer, value) in steps {
            *file.pointer_mut(pointer).unwrap() = value;
            answers.push(refused(&file.to_string()));
        }
        file.as_object_mut().unwrap().remove("links");
        answers.push(refused(&file.to_string()));
        file["addreses"] = json!([]);
        answers.push(refused(&file.to_string()));
        file["format"] = json!(9);
        answers.push(refused(&file.to_string()));
        let manifest = |place: &str, reason: &str| CounterpointError::ReleaseManifest {
            at: place.to_owned(),
            reason: reason.to_owned(),
        };
        assert_eq!(
            answers,
            [
                at("$.files[1].path", ReleaseRefusal::TablesWithoutADatabase),
                at("$.scopes[2]", ReleaseRefusal::ScopeUnused),
                at("$.files[0].bytes", ReleaseRefusal::NotAFileSize),
                at("$.packages[0].version", ReleaseRefusal::NotAPackageVersion),
                at("$.links[0]", ReleaseRefusal::Empty),
                at("$.addresses[0]", ReleaseRefusal::Empty),
                at("$.timers[0].name", ReleaseRefusal::NotATimerName),
                at("$.storage[0]", ReleaseRefusal::NotAStorage),
                at("$.scopes[0].says", ReleaseRefusal::Empty),
                manifest("$.manifest.tools[1]", "invalid description: it is empty"),
                manifest("$.manifest.contract", "invalid ContractVersion: \"one\""),
                at("$.name", ReleaseRefusal::Empty),
                at("$.version", ReleaseRefusal::NotAVersion),
                at("$.kit", ReleaseRefusal::NotAVersion),
                at("$.links", ReleaseRefusal::Missing),
                CounterpointError::ReleaseField {
                    at: "$".to_owned(),
                    field: "addreses".to_owned(),
                    why: ReleaseFieldProblem::Unknown
                },
                CounterpointError::ReleaseFormatTooNew { format: 9 },
            ]
        );
    }

    #[test]
    fn given_a_null_mark_and_a_bad_scope_when_read_then_the_manifest_answers_first() {
        let mut file = garden();
        file["manifest"]["tools"][0]["annotations"]["readOnlyHint"] = json!(null);
        file["scopes"][0]["title"] = json!("");
        assert_eq!(
            refused(&file.to_string()),
            at(
                "$.manifest.tools[0].annotations.readOnlyHint",
                ReleaseRefusal::NoReadOnlyMark
            )
        );
    }

    #[test]
    fn given_a_misspelt_field_when_read_then_the_typo_is_named_before_what_it_leaves_missing() {
        let text = garden()
            .to_string()
            .replace("\"addresses\"", "\"addreses\"");
        assert_eq!(
            refused(&text),
            CounterpointError::ReleaseField {
                at: "$".to_owned(),
                field: "addreses".to_owned(),
                why: ReleaseFieldProblem::Unknown
            }
        );
    }

    #[test]
    fn given_two_problems_with_the_top_fields_when_read_then_the_first_in_the_file_answers() {
        let field = |field: &str, why| CounterpointError::ReleaseField {
            at: "$".to_owned(),
            field: field.to_owned(),
            why,
        };
        assert_eq!(
            refused(r#"{"format":1,"kit":"1","kit":"1","colour":1}"#),
            field("kit", ReleaseFieldProblem::Repeated)
        );
        assert_eq!(
            refused(r#"{"format":1,"kit":"1","colour":1,"kit":"1"}"#),
            field("colour", ReleaseFieldProblem::Unknown)
        );
    }

    // -------------------------------------------------- the manifest

    #[test]
    fn given_a_repeated_tool_when_read_then_the_answer_is_at_the_tools() {
        let tools = garden()["manifest"]["tools"].clone();
        let twice = json!([tools[0], tools[0]]);
        assert_eq!(
            refused(&with("/manifest/tools", twice)),
            CounterpointError::ReleaseManifest {
                at: "$.manifest.tools".to_owned(),
                reason: "duplicate tool garden.beds".to_owned()
            }
        );
    }

    #[test]
    fn given_a_manifest_over_its_own_limit_when_read_then_the_answer_is_at_the_manifest() {
        let text = adding(
            "/manifest/tools/0/input_schema",
            "examples",
            json!("a".repeat(70_000)),
        );
        assert!(text.len() < MAX_RELEASE_BYTES);
        assert!(matches!(
            refused(&text),
            CounterpointError::ReleaseManifest { at, reason }
                if at == "$.manifest" && reason.starts_with("manifest too large")
        ));
    }

    /// The text that isn't a manifest is only this file's; the manifest's
    /// is exactly `manifest`, whatever else has the key.
    fn around(manifest: &str) -> String {
        let mut file = garden();
        file["manifest"] = json!("HERE");
        file.to_string().replace("\"HERE\"", manifest)
    }

    #[test]
    fn given_numbers_that_move_when_written_back_when_read_then_the_manifest_is_the_authors_own() {
        let manifest = garden()["manifest"].to_string().replace(
            "\"maxLength\":40",
            "\"maximum\":123456789012345678901,\"minimum\":-1.7976931348623157e308,\
             \"default\":0.30000000000000004",
        );
        assert!(manifest.contains("123456789012345678901"));
        let release = Release::read(around(&manifest).as_bytes()).unwrap();
        assert_eq!(
            release.manifest(),
            &ToolManifest::from_json(&manifest).unwrap()
        );
    }

    #[test]
    fn given_a_manifest_key_written_with_escapes_when_read_then_the_same_manifest_is_judged() {
        let text = garden()
            .to_string()
            .replace("\"manifest\":", "\"\\u006danifest\" : ");
        let release = Release::read(text.as_bytes()).unwrap();
        assert_eq!(release.motif().as_str(), "garden");
    }

    #[test]
    fn given_an_honest_manifest_near_its_limit_that_grows_when_written_back_then_it_passes() {
        let numbers = vec!["1e15"; 11_800].join(",");
        let manifest = garden()["manifest"]
            .to_string()
            .replace("\"maxLength\":40", &format!("\"enum\":[{numbers}]"));
        assert!((59_000..65_536).contains(&manifest.len()));
        Release::read(around(&manifest).as_bytes()).unwrap();
    }

    #[test]
    fn given_any_refusal_when_printed_then_it_is_a_sentence_with_its_place() {
        assert_eq!(
            refused(&without("/scopes/0", "title")).to_string(),
            "release file, at $.scopes[0].title: it is missing"
        );
        assert_eq!(
            refused(&adding("", "colour", json!(1))).to_string(),
            "release file, at $: the field \"colour\" is not one this format has"
        );
        assert_eq!(
            refused(&with("/format", json!(3))).to_string(),
            "release file of format 3, newer than this Polyphony reads (1)"
        );
    }
}
