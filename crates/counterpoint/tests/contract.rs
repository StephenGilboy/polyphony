//! Behaviour of the Contract types: one or more tests per acceptance line,
//! the security lines grouped in `security`, and property tests in
//! `properties`.

use counterpoint::{
    CONTRACT_VERSION, Content, ContractVersion, CounterpointError, GrantId, JsonErrorCategory,
    KeyId, MotifId, RequestId, Scope, ScopeSet, SubjectId, ToolErrorCode, ToolManifest, ToolName,
    ToolResult, ToolSpec, Verb, visible_tools,
};
use serde_json::{Value, json};

// ------------------------------------------------------------------ helpers

// Helpers sit in cfg(test) modules so the workspace lints treat them as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    pub(crate) fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    pub(crate) fn tool_name(s: &str) -> ToolName {
        ToolName::try_from(s).unwrap()
    }

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| scope(s)).collect()
    }

    pub(crate) fn tool(
        name: &str,
        description: &str,
        schema: Value,
        required_scope: &str,
    ) -> Value {
        json!({
            "name": name,
            "description": description,
            "input_schema": schema,
            "required_scope": required_scope,
        })
    }

    pub(crate) fn plain_tool(name: &str, required_scope: &str) -> Value {
        tool(
            name,
            "Does one thing.",
            json!({"type": "object"}),
            required_scope,
        )
    }

    pub(crate) fn manifest_json(motif: &str, contract: &str, tools: Vec<Value>) -> String {
        json!({"motif": motif, "contract": contract, "tools": tools}).to_string()
    }

    pub(crate) fn current() -> String {
        CONTRACT_VERSION.to_string()
    }

    /// A one-Tool `tonic` manifest whose input schema is `raw`, verbatim (so it
    /// can hold what `json!` can't, such as a key given twice).
    pub(crate) fn manifest_with_raw_schema(raw: &str) -> String {
        let placeholder = "\"@SCHEMA@\"";
        let json = manifest_json(
            "tonic",
            &current(),
            vec![tool("tonic.ask", "Ask.", json!("@SCHEMA@"), "tonic:read")],
        );
        json.replace(placeholder, raw)
    }

    pub(crate) fn manifest_with_schema(schema: Value) -> String {
        manifest_json(
            "tonic",
            &current(),
            vec![tool("tonic.ask", "Ask.", schema, "tonic:read")],
        )
    }

    pub(crate) fn manifest_with_description(description: &str) -> String {
        manifest_json(
            "tonic",
            &current(),
            vec![tool(
                "tonic.ask",
                description,
                json!({"type": "object"}),
                "tonic:read",
            )],
        )
    }

    /// An input schema `depth` levels deep: the root object holding arrays.
    pub(crate) fn schema_of_depth(depth: usize) -> String {
        let inner = depth - 1;
        format!(
            r#"{{"type":"object","x":{}{}}}"#,
            "[".repeat(inner),
            "]".repeat(inner)
        )
    }

    /// Both entry points refuse `json` with exactly `expected`: `from_json`
    /// returns it, and plain serde's message starts with its text.
    pub(crate) fn assert_refused_by_both(json: &str, expected: &CounterpointError) {
        assert_eq!(
            ToolManifest::from_json(json).as_ref(),
            Err(expected),
            "from_json on {json}"
        );
        let message = serde_json::from_str::<ToolManifest>(json)
            .unwrap_err()
            .to_string();
        assert!(
            message.starts_with(&expected.to_string()),
            "plain serde said {message:?}, expected it to start with {:?}",
            expected.to_string()
        );
    }

    pub(crate) fn malformed_category(json: &str) -> Option<JsonErrorCategory> {
        match ToolManifest::from_json(json) {
            Err(CounterpointError::MalformedManifest { category, .. }) => Some(category),
            _ => None,
        }
    }
}

// --------------------------------------------------------------- acceptance

#[cfg(test)]
mod acceptance {
    use super::*;

    #[test]
    fn given_lowercase_letters_digits_and_underscores_starting_with_a_letter_when_parsed_as_a_motif_id_then_it_is_accepted()
     {
        for s in [
            "tonic",
            "a",
            "job_ranker",
            "echo2",
            "a_1_b",
            &"a".repeat(32),
        ] {
            assert_eq!(
                MotifId::try_from(s).map(|m| m.to_string()),
                Ok(s.to_owned())
            );
        }
    }

    #[test]
    fn given_anything_else_when_parsed_as_a_motif_id_then_it_is_rejected() {
        for s in [
            "",
            "1tonic",
            "_tonic",
            "Tonic",
            "toNic",
            "to-nic",
            "to.nic",
            "to:nic",
            "to nic",
            " tonic",
            "tonic\n",
            "tönic",
            &"a".repeat(33),
        ] {
            assert_eq!(
                MotifId::try_from(s),
                Err(CounterpointError::InvalidName {
                    kind: "MotifId",
                    value: s.to_owned()
                }),
                "{s:?}"
            );
        }
    }

    #[test]
    fn given_motif_dot_tool_when_parsed_as_a_tool_name_then_it_exposes_its_motif_id_and_tool() {
        let name = tool_name("tonic.ask_about");
        assert_eq!(name.motif(), &motif("tonic"));
        assert_eq!(name.tool(), "ask_about");
        assert_eq!(name.as_str(), "tonic.ask_about");
        let longest = format!("{}.{}", "a".repeat(32), "b".repeat(32));
        assert_eq!(tool_name(&longest).tool(), "b".repeat(32));
    }

    #[test]
    fn given_a_name_without_exactly_one_dot_or_with_a_bad_part_when_parsed_as_a_tool_name_then_it_is_rejected()
     {
        for s in [
            "",
            "tonic",
            "tonic.ask.more",
            "tonic..ask",
            ".ask",
            "tonic.",
            ".",
            "Tonic.ask",
            "tonic.Ask",
            "tonic.1ask",
            "tonic.a-b",
            "tonic:ask",
            &format!("tonic.{}", "a".repeat(33)),
            &format!("{}.ask", "a".repeat(33)),
        ] {
            assert!(
                matches!(
                    ToolName::try_from(s),
                    Err(CounterpointError::InvalidName {
                        kind: "ToolName",
                        ..
                    })
                ),
                "{s:?}"
            );
        }
    }

    #[test]
    fn given_motif_colon_verb_when_parsed_as_a_scope_then_it_exposes_its_motif_and_verb() {
        let s = scope("tonic:read");
        assert_eq!(s.motif(), &motif("tonic"));
        assert_eq!(s.verb(), &Verb::try_from("read").unwrap());
        assert_eq!(
            Scope::new(motif("tonic"), Verb::try_from("read").unwrap()),
            s
        );
    }

    #[test]
    fn given_other_shapes_when_parsed_as_a_scope_then_they_are_rejected() {
        for s in [
            "",
            "tonic",
            "tonic:",
            ":read",
            "tonic:read:all",
            "tonic.read",
            "tonic::read",
            "Tonic:read",
            "tonic:Read",
            "tonic:1read",
        ] {
            assert!(
                matches!(
                    Scope::try_from(s),
                    Err(CounterpointError::InvalidName { kind: "Scope", .. })
                ),
                "{s:?}"
            );
        }
    }

    #[test]
    fn given_two_scope_sets_when_intersected_then_only_the_scopes_in_both_remain() {
        let a = scopes(&["tonic:read", "jobs:rank", "echo:say"]);
        let b = scopes(&["jobs:rank", "echo:say", "tonic:write"]);
        assert_eq!(a.intersection(&b), scopes(&["echo:say", "jobs:rank"]));
        assert_eq!(a.intersection(&ScopeSet::empty()), ScopeSet::empty());
    }

    #[test]
    fn given_a_scope_set_when_asked_about_a_scope_then_it_allows_only_the_exact_scopes_it_holds() {
        let set = scopes(&["tonic:read", "jobs:rank"]);
        assert!(set.allows(&scope("tonic:read")));
        assert!(set.allows(&scope("jobs:rank")));
        assert!(!set.allows(&scope("tonic:write")));
        assert!(!set.allows(&scope("jobs:read")));
        assert!(!ScopeSet::empty().allows(&scope("tonic:read")));
    }

    #[test]
    fn given_a_manifest_whose_tool_is_named_under_another_motif_when_built_or_parsed_then_it_is_rejected()
     {
        let spec = ToolSpec::new(
            tool_name("echo.say"),
            "Say.".to_owned(),
            json!({"type": "object"}),
            scope("echo:say"),
        )
        .unwrap();
        assert_eq!(
            ToolManifest::new(motif("tonic"), CONTRACT_VERSION, vec![spec]),
            Err(CounterpointError::ToolOutsideMotif {
                tool: tool_name("echo.say"),
                motif: motif("tonic"),
            })
        );
        let json = manifest_json(
            "tonic",
            &current(),
            vec![
                plain_tool("tonic.ask", "tonic:read"),
                plain_tool("echo.say", "echo:say"),
            ],
        );
        assert_refused_by_both(
            &json,
            &CounterpointError::ToolOutsideMotif {
                tool: tool_name("echo.say"),
                motif: motif("tonic"),
            },
        );
    }

    #[test]
    fn given_a_manifest_with_a_tool_name_twice_when_built_or_parsed_then_it_is_rejected() {
        let json = manifest_json(
            "tonic",
            &current(),
            vec![
                plain_tool("tonic.ask", "tonic:read"),
                plain_tool("tonic.edit", "tonic:write"),
                plain_tool("tonic.ask", "tonic:write"),
            ],
        );
        assert_refused_by_both(
            &json,
            &CounterpointError::DuplicateTool(tool_name("tonic.ask")),
        );
    }

    #[test]
    fn given_a_manifest_with_no_tools_when_parsed_then_it_is_accepted() {
        let m = ToolManifest::from_json(&manifest_json("tonic", &current(), vec![])).unwrap();
        assert!(m.tools().is_empty());
        assert_eq!(m.motif(), &motif("tonic"));
        assert_eq!(m.contract(), &CONTRACT_VERSION);
    }

    #[test]
    fn given_contract_versions_when_compared_then_they_are_compatible_only_within_one_compatibility_class()
     {
        let v = |s: &str| ContractVersion::try_from(s).unwrap();
        let compatible = [
            ("1.0.0", "1.0.0"),
            ("1.2.0", "1.9.3"),
            ("1.9.3", "1.2.0"),
            ("2.0.0", "2.65535.1"),
            ("0.1.0", "0.1.7"),
            ("0.3.4", "0.3.0"),
            ("0.0.3", "0.0.3"),
        ];
        let incompatible = [
            ("1.0.0", "2.0.0"),
            ("2.0.0", "1.0.0"),
            ("0.1.0", "1.1.0"),
            ("0.1.0", "0.2.0"),
            ("0.2.0", "0.1.0"),
            ("0.0.1", "0.0.2"),
            ("0.0.0", "0.0.1"),
            ("0.0.1", "0.1.1"),
        ];
        for (a, b) in compatible {
            assert!(v(a).is_compatible_with(&v(b)), "{a} with {b}");
        }
        for (a, b) in incompatible {
            assert!(!v(a).is_compatible_with(&v(b)), "{a} with {b}");
        }
    }

    #[test]
    fn given_the_crate_version_when_read_as_the_contract_version_then_it_is_0_2_1() {
        assert_eq!(
            CONTRACT_VERSION,
            ContractVersion {
                major: 0,
                minor: 2,
                patch: 1
            }
        );
        assert_eq!(CONTRACT_VERSION.to_string(), "0.2.1");
        assert_eq!(
            serde_json::to_string(&CONTRACT_VERSION).unwrap(),
            r#""0.2.1""#
        );
        // CTR-0010: a patch in the same class as 0.2.0, both ways.
        let v020 = ContractVersion::try_from("0.2.0").unwrap();
        assert!(CONTRACT_VERSION.is_compatible_with(&v020));
        assert!(v020.is_compatible_with(&CONTRACT_VERSION));
    }

    #[test]
    fn given_strings_that_are_not_major_minor_patch_when_parsed_as_a_contract_version_then_they_are_rejected()
     {
        for s in [
            "",
            "1",
            "1.0",
            "1.0.0.0",
            "01.0.0",
            "1.00.0",
            "1.0.0-rc1",
            "1.0.0+b",
            "65536.0.0",
            " 1.0.0",
            "v1.0.0",
        ] {
            assert!(
                matches!(
                    ContractVersion::try_from(s),
                    Err(CounterpointError::InvalidName {
                        kind: "ContractVersion",
                        ..
                    })
                ),
                "{s:?}"
            );
        }
        assert!(ContractVersion::try_from("65535.0.65535").is_ok());
    }

    #[test]
    fn given_a_successful_tool_result_when_serialised_then_it_has_kind_ok() {
        let result = ToolResult::Ok {
            content: vec![Content::Text {
                text: "hello".to_owned(),
            }],
        };
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            json!({"kind": "ok", "content": [{"type": "text", "text": "hello"}]})
        );
    }

    #[test]
    fn given_a_failed_tool_result_when_serialised_then_it_has_kind_err_and_a_snake_case_code() {
        let result = ToolResult::Err {
            code: ToolErrorCode::InvalidArguments,
            message: "no".to_owned(),
        };
        assert_eq!(
            serde_json::to_value(&result).unwrap(),
            json!({"kind": "err", "code": "invalid_arguments", "message": "no"})
        );
        for (code, text) in [
            (ToolErrorCode::NotFound, "not_found"),
            (ToolErrorCode::Unavailable, "unavailable"),
            (ToolErrorCode::Internal, "internal"),
        ] {
            assert_eq!(serde_json::to_value(code).unwrap(), json!(text));
        }
    }

    #[test]
    fn given_a_tool_result_with_another_kind_or_an_extra_field_when_parsed_then_it_is_rejected() {
        for bad in [
            json!({"kind": "maybe", "content": []}),
            json!({"kind": "ok", "content": [], "extra": 1}),
            json!({"kind": "err", "code": "teapot", "message": "x"}),
            json!({"kind": "ok", "content": [{"type": "image", "data": "x"}]}),
            json!({"kind": "ok", "content": [{"type": "text", "text": "x", "extra": 1}]}),
            json!({"content": []}),
            // CTR-0010: an input-required result with an extra field or a
            // form that breaks a rule.
            json!({"kind": "input_required", "requests": {"a": {"message": "m", "fields": {"f": {"type": "boolean", "title": "T"}}}}, "request_state": "s", "extra": 1}),
            json!({"kind": "input_required", "requests": {}, "request_state": "s"}),
        ] {
            assert!(
                serde_json::from_value::<ToolResult>(bad.clone()).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn given_manifests_and_a_scope_set_when_tools_are_listed_then_only_allowed_tools_from_compatible_manifests_appear_in_name_order()
     {
        let tonic = ToolManifest::from_json(&manifest_json(
            "tonic",
            &current(),
            vec![
                plain_tool("tonic.zeta", "tonic:read"),
                plain_tool("tonic.edit", "tonic:write"),
                plain_tool("tonic.ask", "tonic:read"),
            ],
        ))
        .unwrap();
        let jobs = ToolManifest::from_json(&manifest_json(
            "jobs",
            "0.2.9",
            vec![
                plain_tool("jobs.rank", "jobs:rank"),
                plain_tool("jobs.admin", "jobs:admin"),
            ],
        ))
        .unwrap();
        let old = ToolManifest::from_json(&manifest_json(
            "old",
            "0.0.1",
            vec![plain_tool("old.read", "old:read")],
        ))
        .unwrap();
        let newer = ToolManifest::from_json(&manifest_json(
            "newer",
            "1.0.0",
            vec![plain_tool("newer.read", "newer:read")],
        ))
        .unwrap();
        let manifests = [tonic, old, jobs, newer];
        let allowed = scopes(&["tonic:read", "jobs:rank", "old:read", "newer:read"]);
        let names: Vec<&str> = visible_tools(&manifests, &allowed)
            .iter()
            .map(|t| t.name().as_str())
            .collect();
        assert_eq!(names, ["jobs.rank", "tonic.ask", "tonic.zeta"]);
        assert!(visible_tools(&manifests, &ScopeSet::empty()).is_empty());
    }

    #[test]
    fn given_scopes_and_tool_names_when_sorted_then_they_sort_as_their_strings_do() {
        // ':' (0x3A) sorts above the digits, so "a1:x" comes before "a:x".
        let set = scopes(&["a:x", "a1:x", "b:x", "a_b:x"]);
        let in_order: Vec<&str> = set.iter().map(Scope::as_str).collect();
        let mut strings = vec!["a:x", "a1:x", "b:x", "a_b:x"];
        strings.sort_unstable();
        assert_eq!(in_order, strings);
        assert_eq!(set.to_oauth_string(), strings.join(" "));
        let mut names = [tool_name("a.x"), tool_name("a1.x"), tool_name("a_.x")];
        names.sort();
        let mut name_strings = vec!["a.x", "a1.x", "a_.x"];
        name_strings.sort_unstable();
        assert_eq!(
            names.iter().map(ToolName::as_str).collect::<Vec<_>>(),
            name_strings
        );
    }

    #[test]
    fn given_single_space_separated_scopes_when_parsed_as_an_oauth_string_then_any_order_is_accepted_and_duplicates_collapse()
     {
        let set =
            ScopeSet::parse_oauth_string("tonic:write jobs:rank tonic:read jobs:rank").unwrap();
        assert_eq!(set, scopes(&["jobs:rank", "tonic:read", "tonic:write"]));
        assert_eq!(set.to_oauth_string(), "jobs:rank tonic:read tonic:write");
        assert_eq!(ScopeSet::parse_oauth_string(""), Ok(ScopeSet::empty()));
        assert_eq!(ScopeSet::empty().to_oauth_string(), "");
    }

    #[test]
    fn given_empty_tokens_tabs_or_other_separators_when_parsed_as_an_oauth_string_then_they_are_rejected()
     {
        for s in [
            " tonic:read",
            "tonic:read ",
            "tonic:read  jobs:rank",
            "tonic:read\tjobs:rank",
            "tonic:read\njobs:rank",
            "tonic:read,jobs:rank",
            "tonic:read+jobs:rank",
            "tonic:read\u{00A0}jobs:rank",
            " ",
            "offline_access",
            "tonic:read offline_access",
        ] {
            assert!(
                matches!(
                    ScopeSet::parse_oauth_string(s),
                    Err(CounterpointError::InvalidName { kind: "Scope", .. })
                ),
                "{s:?}"
            );
        }
    }

    /// One manifest per rule it breaks: `from_json` returns that rule's
    /// variant and plain serde's message starts with its text.
    #[test]
    fn given_a_well_formed_manifest_that_breaks_one_rule_when_parsed_then_both_entry_points_report_that_rule()
     {
        let v = current();
        let rows: Vec<(&str, String, CounterpointError)> = vec![
            (
                "bad motif id",
                manifest_json("Tonic", &v, vec![]),
                CounterpointError::InvalidName {
                    kind: "MotifId",
                    value: "Tonic".to_owned(),
                },
            ),
            (
                "bad contract version",
                manifest_json("tonic", "1.0", vec![]),
                CounterpointError::InvalidName {
                    kind: "ContractVersion",
                    value: "1.0".to_owned(),
                },
            ),
            (
                "bad tool name",
                manifest_json("tonic", &v, vec![plain_tool("tonic.Ask", "tonic:read")]),
                CounterpointError::InvalidName {
                    kind: "ToolName",
                    value: "tonic.Ask".to_owned(),
                },
            ),
            (
                "bad scope",
                manifest_json("tonic", &v, vec![plain_tool("tonic.ask", "tonic:Read")]),
                CounterpointError::InvalidName {
                    kind: "Scope",
                    value: "tonic:Read".to_owned(),
                },
            ),
            (
                "tool outside the motif",
                manifest_json("tonic", &v, vec![plain_tool("echo.say", "echo:say")]),
                CounterpointError::ToolOutsideMotif {
                    tool: tool_name("echo.say"),
                    motif: motif("tonic"),
                },
            ),
            (
                "scope outside the motif",
                manifest_json("tonic", &v, vec![plain_tool("tonic.ask", "echo:say")]),
                CounterpointError::ScopeOutsideMotif {
                    tool: tool_name("tonic.ask"),
                    scope: scope("echo:say"),
                },
            ),
            (
                "duplicate tool",
                manifest_json(
                    "tonic",
                    &v,
                    vec![
                        plain_tool("tonic.ask", "tonic:read"),
                        plain_tool("tonic.ask", "tonic:read"),
                    ],
                ),
                CounterpointError::DuplicateTool(tool_name("tonic.ask")),
            ),
            (
                "duplicate schema key",
                manifest_with_raw_schema(
                    r#"{"type":"object","description":"a","description":"b"}"#,
                ),
                CounterpointError::DuplicateSchemaKey,
            ),
            (
                "schema depth 33",
                manifest_with_raw_schema(&schema_of_depth(33)),
                CounterpointError::NestingTooDeep,
            ),
            (
                "refused character in a description",
                manifest_with_description("Ask\u{200B}."),
                CounterpointError::InvalidDescription("it holds a refused character"),
            ),
            (
                "refused character in a schema key",
                manifest_with_schema(json!({"type": "object", "properties": {"a\u{202E}b": {}}})),
                CounterpointError::InvalidInputSchema("a key holds a refused character"),
            ),
            (
                "refused character in a schema string",
                manifest_with_schema(json!({"type": "object", "description": "a\u{2066}b"})),
                CounterpointError::InvalidInputSchema("a string holds a refused character"),
            ),
            (
                "description of 1025 characters",
                manifest_with_description(&"a".repeat(1025)),
                CounterpointError::InvalidDescription("it is too long"),
            ),
            (
                "empty description",
                manifest_with_description(""),
                CounterpointError::InvalidDescription("it is empty"),
            ),
            (
                "non-object schema",
                manifest_with_schema(json!(["type", "object"])),
                CounterpointError::InvalidInputSchema("it is not an object"),
            ),
            (
                "schema of another type",
                manifest_with_schema(json!({"type": "string"})),
                CounterpointError::InvalidInputSchema("its type is not \"object\""),
            ),
            (
                "network $ref",
                manifest_with_schema(
                    json!({"type": "object", "$ref": "https://example.org/s.json"}),
                ),
                CounterpointError::InvalidInputSchema(
                    "a reference is not local (it must start with #)",
                ),
            ),
            (
                "$id",
                manifest_with_schema(
                    json!({"type": "object", "$id": "https://example.org/s.json"}),
                ),
                CounterpointError::InvalidInputSchema("$id is not allowed"),
            ),
            (
                "x-mcp-header",
                manifest_with_schema(json!({"type": "object", "x-mcp-header": "Region"})),
                CounterpointError::InvalidInputSchema("x-mcp-header is not allowed"),
            ),
        ];
        for (name, json, expected) in &rows {
            println!("row: {name}");
            assert_refused_by_both(json, expected);
        }
    }

    #[test]
    fn given_json_of_the_wrong_syntax_or_shape_when_parsed_with_from_json_then_it_is_malformed_with_its_category()
     {
        let v = current();
        let rows = [
            (
                r#"{"motif":"tonic",}"#.to_owned(),
                JsonErrorCategory::Syntax,
            ),
            (
                r#"{"motif":"tonic","contract":"0.2.0"}"#.to_owned(),
                JsonErrorCategory::Data,
            ),
            (
                format!(r#"{{"motif":"tonic","contract":"{v}","tools":[],"extra":1}}"#),
                JsonErrorCategory::Data,
            ),
            (
                format!(
                    r#"{{"motif":"tonic","contract":"{v}","tools":[{{"name":5,"description":"d","input_schema":{{"type":"object"}},"required_scope":"tonic:read"}}]}}"#
                ),
                JsonErrorCategory::Data,
            ),
            (
                format!(r#"{{"motif":"tonic","motif":"tonic","contract":"{v}","tools":[]}}"#),
                JsonErrorCategory::Data,
            ),
            (
                format!(r#"{{"motif":"tonic","contract":"{v}","tools":["#),
                JsonErrorCategory::Eof,
            ),
            (String::new(), JsonErrorCategory::Eof),
        ];
        for (json, category) in rows {
            assert_eq!(malformed_category(&json), Some(category), "{json}");
        }
    }

    #[test]
    fn given_a_valid_manifest_when_parsed_by_either_entry_point_then_both_give_the_same_manifest() {
        let json = manifest_json(
            "tonic",
            &current(),
            vec![tool(
                "tonic.ask",
                "Ask about\tAda's work.\nOne line more.",
                json!({
                    "$schema": "https://json-schema.org/draft/2020-12/schema",
                    "type": "object",
                    "properties": {"question": {"type": "string", "description": "What to ask."}},
                    "required": ["question"],
                    "$defs": {"q": {"type": "string"}},
                    "additionalProperties": false
                }),
                "tonic:read",
            )],
        );
        let a = ToolManifest::from_json(&json).unwrap();
        let b: ToolManifest = serde_json::from_str(&json).unwrap();
        assert_eq!(a, b);
        let spec = &a.tools()[0];
        assert_eq!(spec.name(), &tool_name("tonic.ask"));
        assert_eq!(spec.required_scope(), &scope("tonic:read"));
        assert!(spec.description().starts_with("Ask about"));
        assert_eq!(spec.input_schema()["required"], json!(["question"]));
    }
}

// ----------------------------------------------------------------- security

#[cfg(test)]
mod security {
    use super::*;
    use counterpoint::refused::REFUSED;

    // Identity confusion: look-alikes are refused, never normalised.

    #[test]
    fn given_a_manifest_with_a_motif_or_tool_name_using_uppercase_look_alikes_or_zero_width_characters_when_parsed_then_it_is_rejected_not_normalised()
     {
        let look_alikes = [
            "Tonic",
            "TONIC",
            "t\u{043E}nic",  // Cyrillic o
            "\u{FF54}onic",  // fullwidth t
            "tonic\u{200B}", // zero-width space
            "\u{FEFF}tonic", // BOM
            "to\u{200D}nic", // zero-width joiner
            "\u{212A}ey",    // Kelvin sign, lowercases to k
            "tonic\u{0301}", // combining acute
            "ton\u{0131}c",  // dotless i
        ];
        for bad in look_alikes {
            let as_motif = manifest_json(bad, &current(), vec![]);
            assert_refused_by_both(
                &as_motif,
                &CounterpointError::InvalidName {
                    kind: "MotifId",
                    value: bad.to_owned(),
                },
            );
            let name = format!("tonic.{bad}");
            let as_tool = manifest_json("tonic", &current(), vec![plain_tool(&name, "tonic:read")]);
            assert_refused_by_both(
                &as_tool,
                &CounterpointError::InvalidName {
                    kind: "ToolName",
                    value: name.clone(),
                },
            );
            let verb = format!("tonic:{bad}");
            assert!(Scope::try_from(verb.as_str()).is_err(), "{verb:?}");
            assert!(Verb::try_from(bad).is_err(), "{bad:?}");
        }
    }

    // Scope escalation.

    #[test]
    fn given_a_manifest_whose_tool_requires_a_scope_of_another_motif_when_parsed_then_it_is_rejected_with_scope_outside_motif()
     {
        let json = manifest_json(
            "tonic",
            &current(),
            vec![plain_tool("tonic.ask", "jobs:rank")],
        );
        assert_refused_by_both(
            &json,
            &CounterpointError::ScopeOutsideMotif {
                tool: tool_name("tonic.ask"),
                scope: scope("jobs:rank"),
            },
        );
        assert_eq!(
            ToolSpec::new(
                tool_name("tonic.ask"),
                "Ask.".to_owned(),
                json!({"type": "object"}),
                scope("jobs:rank")
            ),
            Err(CounterpointError::ScopeOutsideMotif {
                tool: tool_name("tonic.ask"),
                scope: scope("jobs:rank")
            })
        );
    }

    #[test]
    fn given_a_scope_set_holding_tonic_read_when_asked_about_near_misses_or_wildcards_then_it_does_not_allow_them()
     {
        let set = scopes(&["tonic:read"]);
        assert!(!set.allows(&scope("tonic:read_all")));
        assert!(!set.allows(&scope("tonic:rea")));
        assert!(!set.allows(&scope("tonics:read")));
        for wildcard in [
            "tonic:*",
            "*:read",
            "*:*",
            "*",
            "tonic:read*",
            "TONIC:read",
            "tonic:READ",
        ] {
            assert!(Scope::try_from(wildcard).is_err(), "{wildcard:?}");
            assert!(
                ScopeSet::parse_oauth_string(wildcard).is_err(),
                "{wildcard:?}"
            );
        }
    }

    #[test]
    fn given_a_scope_with_surrounding_whitespace_a_second_colon_or_an_empty_verb_when_parsed_then_it_is_rejected()
     {
        for s in [
            " tonic:read",
            "tonic:read ",
            "\ttonic:read",
            "tonic:read\n",
            "tonic :read",
            "tonic: read",
            "tonic:read:write",
            "tonic::read",
            "tonic:",
            ":",
            "tonic:\u{200B}",
        ] {
            assert!(
                matches!(
                    Scope::try_from(s),
                    Err(CounterpointError::InvalidName { kind: "Scope", .. })
                ),
                "{s:?}"
            );
        }
    }

    // Oversized or malformed input.

    #[test]
    fn given_a_manifest_of_exactly_64_kib_when_parsed_then_it_is_accepted_and_one_byte_more_is_rejected()
     {
        let base = manifest_json(
            "tonic",
            &current(),
            vec![plain_tool("tonic.ask", "tonic:read")],
        );
        let at_limit = format!("{base}{}", " ".repeat(64 * 1024 - base.len()));
        assert_eq!(at_limit.len(), 64 * 1024);
        assert!(ToolManifest::from_json(&at_limit).is_ok());
        let over = format!("{at_limit} ");
        assert_eq!(
            ToolManifest::from_json(&over),
            Err(CounterpointError::ManifestTooLarge { len: 64 * 1024 + 1 })
        );
    }

    #[test]
    fn given_an_input_schema_32_deep_when_parsed_then_it_is_accepted_and_33_deep_is_rejected_by_both_entry_points()
     {
        let ok = manifest_with_raw_schema(&schema_of_depth(32));
        assert!(ToolManifest::from_json(&ok).is_ok());
        assert!(serde_json::from_str::<ToolManifest>(&ok).is_ok());
        let deep = manifest_with_raw_schema(&schema_of_depth(33));
        assert_refused_by_both(&deep, &CounterpointError::NestingTooDeep);
    }

    #[test]
    fn given_a_caller_built_schema_33_deep_when_a_tool_spec_is_built_then_it_is_rejected() {
        let schema: Value = serde_json::from_str(&schema_of_depth(33)).unwrap();
        assert_eq!(
            ToolSpec::new(
                tool_name("tonic.ask"),
                "Ask.".to_owned(),
                schema,
                scope("tonic:read")
            ),
            Err(CounterpointError::NestingTooDeep)
        );
        // Objects count as well as arrays.
        let mut nested = json!({"type": "object"});
        for _ in 0..32 {
            nested = json!({"type": "object", "properties": {"x": nested}});
        }
        assert_eq!(
            ToolSpec::new(
                tool_name("tonic.ask"),
                "Ask.".to_owned(),
                nested,
                scope("tonic:read")
            ),
            Err(CounterpointError::NestingTooDeep)
        );
    }

    #[test]
    fn given_a_document_100000_levels_deep_when_parsed_then_it_is_rejected_without_panicking() {
        let deep = "[".repeat(100_000);
        assert!(ToolManifest::from_json(&deep).is_err());
        let under_size_limit = "[".repeat(60_000);
        assert_eq!(
            ToolManifest::from_json(&under_size_limit),
            Err(CounterpointError::NestingTooDeep)
        );
        let in_schema = manifest_with_raw_schema(&format!(r#"{{"type":"object","x":{}}}"#, deep));
        assert!(ToolManifest::from_json(&in_schema).is_err());
        // Plain serde has no size limit or scan; serde_json's own recursion
        // limit stops it with an error, not a panic.
        assert!(serde_json::from_str::<ToolManifest>(&in_schema).is_err());
        assert!(serde_json::from_str::<ToolManifest>(&deep).is_err());
    }

    #[test]
    fn given_an_unterminated_string_hiding_brackets_when_parsed_then_it_is_malformed() {
        let json = format!(r#"{{"motif":"tonic{}"#, "[".repeat(40));
        assert_eq!(malformed_category(&json), Some(JsonErrorCategory::Eof));
    }

    #[test]
    fn given_brackets_after_an_escaped_backslash_in_a_description_when_parsed_then_the_depth_is_still_counted()
     {
        let json = format!(
            r#"{{"motif":"tonic","contract":"{}","tools":[{{"name":"tonic.ask","description":"a\\","input_schema":{},"required_scope":"tonic:read"}}]}}"#,
            current(),
            schema_of_depth(40)
        );
        assert_eq!(
            ToolManifest::from_json(&json),
            Err(CounterpointError::NestingTooDeep)
        );
    }

    // Secret and personal data leakage; injection into logs.

    #[test]
    fn given_a_rejected_name_longer_than_64_characters_when_the_error_is_displayed_then_it_echoes_only_the_first_64()
     {
        let long = format!("X{}", "y".repeat(199));
        let first_64: String = long.chars().take(64).collect();
        let errors = [
            MotifId::try_from(long.as_str()).unwrap_err(),
            ToolName::try_from(long.as_str()).unwrap_err(),
            Verb::try_from(long.as_str()).unwrap_err(),
            Scope::try_from(long.as_str()).unwrap_err(),
            KeyId::try_from(long.as_str()).unwrap_err(),
            ContractVersion::try_from(long.as_str()).unwrap_err(),
        ];
        for error in errors {
            let CounterpointError::InvalidName { kind, value } = &error else {
                panic!("{error:?}");
            };
            assert_eq!(value, &first_64);
            assert_eq!(error.to_string(), format!("invalid {kind}: {first_64:?}"));
            assert!(!error.to_string().contains(&"y".repeat(64)));
        }
        // Cut on a character boundary, counting characters, not bytes.
        let wide = "é".repeat(100);
        let CounterpointError::InvalidName { value, .. } =
            MotifId::try_from(wide.as_str()).unwrap_err()
        else {
            panic!()
        };
        assert_eq!(value, "é".repeat(64));
    }

    #[test]
    fn given_a_rejected_description_or_schema_when_the_error_is_displayed_then_it_echoes_none_of_it()
     {
        let marker = "SECRETMARKER";
        let errors = [
            ToolManifest::from_json(&manifest_with_description(&format!("{marker}\u{200B}")))
                .unwrap_err(),
            ToolManifest::from_json(&manifest_with_description(&marker.repeat(100))).unwrap_err(),
            ToolManifest::from_json(&manifest_with_schema(
                json!({"type": "object", "$ref": marker}),
            ))
            .unwrap_err(),
            ToolManifest::from_json(&manifest_with_schema(
                json!({"type": "object", marker: "a\u{200B}"}),
            ))
            .unwrap_err(),
            ToolManifest::from_json(&format!(r#"{{"motif":"{marker}""#)).unwrap_err(),
            ToolManifest::from_json(&format!(r#"{{"{marker}":1}}"#)).unwrap_err(),
        ];
        for error in errors {
            assert!(!error.to_string().contains(marker), "{error}");
            assert!(!format!("{error:?}").contains(marker), "{error:?}");
        }
    }

    #[test]
    fn given_a_string_shaped_like_an_access_token_when_parsed_as_an_opaque_id_then_the_error_contains_no_part_of_it()
     {
        let subject = format!("{}A", "s".repeat(42));
        let token = format!("{subject}:grant_123:Zx9secretSECRET-value_0123456789");
        let slices = [
            token.as_str(),
            &token[..50],
            &token[10..],
            &token[40..60],
            &token[subject.len()..],
        ];
        for input in slices {
            let attempts: [(&str, Result<(), CounterpointError>); 3] = [
                ("SubjectId", SubjectId::try_from(input).map(|_| ())),
                ("GrantId", GrantId::try_from(input).map(|_| ())),
                ("RequestId", RequestId::try_from(input).map(|_| ())),
            ];
            for (kind, result) in attempts {
                let error = result.unwrap_err();
                assert_eq!(
                    error,
                    CounterpointError::InvalidOpaqueId {
                        kind,
                        len: input.len()
                    }
                );
                assert_eq!(
                    error.to_string(),
                    format!("invalid {kind} ({} bytes)", input.len())
                );
                assert_eq!(
                    format!("{error:?}"),
                    format!("InvalidOpaqueId {{ kind: {kind:?}, len: {} }}", input.len())
                );
            }
        }
    }

    #[test]
    fn given_a_rejected_name_with_a_newline_or_terminal_escape_when_the_error_is_displayed_then_they_appear_escaped()
     {
        let input = "tonic\n\u{1b}[31mFAKE LOG LINE\r";
        for error in [
            MotifId::try_from(input).unwrap_err(),
            Scope::try_from(input).unwrap_err(),
            ToolName::try_from(input).unwrap_err(),
        ] {
            let shown = error.to_string();
            assert!(
                !shown.contains('\n') && !shown.contains('\u{1b}') && !shown.contains('\r'),
                "{shown}"
            );
            assert!(
                shown.contains("\\n") && shown.contains("\\u{1b}") && shown.contains("\\r"),
                "{shown}"
            );
        }
    }

    // Identity: one Subject, one spelling.

    #[test]
    fn given_a_subject_id_whose_last_character_sets_the_spare_bits_when_parsed_then_it_is_rejected()
    {
        let body = "Ab0_-".repeat(9);
        let body = &body[..42];
        for last in "AEIMQUYcgkosw048".chars() {
            assert!(
                SubjectId::try_from(format!("{body}{last}")).is_ok(),
                "{last}"
            );
        }
        for last in "BCDFJNRVZbdfhjlnprtvxz1235679_-".chars() {
            assert_eq!(
                SubjectId::try_from(format!("{body}{last}")),
                Err(CounterpointError::InvalidOpaqueId {
                    kind: "SubjectId",
                    len: 43
                }),
                "{last}"
            );
        }
        for bad in [
            body.to_owned(),
            format!("{body}AA"),
            format!("{body}="),
            format!("{body}+"),
            String::new(),
        ] {
            assert!(SubjectId::try_from(bad.as_str()).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn given_opaque_and_key_ids_when_parsed_then_only_their_charsets_and_lengths_are_accepted() {
        assert!(GrantId::try_from("aZ09_-").is_ok());
        assert!(GrantId::try_from("a".repeat(64)).is_ok());
        assert!(GrantId::try_from("a".repeat(65)).is_err());
        assert!(GrantId::try_from("").is_err());
        assert!(GrantId::try_from("a:b").is_err());
        assert!(RequestId::try_from("req_123-ABC").is_ok());
        assert!(RequestId::try_from("req 123").is_err());
        assert!(KeyId::try_from("claims-2026-12").is_ok());
        assert!(KeyId::try_from("a".repeat(32)).is_ok());
        assert!(KeyId::try_from("a".repeat(33)).is_err());
        assert!(KeyId::try_from("Claims").is_err());
        assert!(KeyId::try_from("claims_1").is_err());
        assert!(KeyId::try_from("").is_err());
    }

    // Prompt injection and tool poisoning.

    /// The table, restated from Unicode 18.0.0 (see refused.rs for sources).
    const EXPECTED_REFUSED: &[(u32, u32)] = &[
        (0x0000, 0x001F),
        (0x007F, 0x009F),
        (0x00AD, 0x00AD),
        (0x034F, 0x034F),
        (0x061C, 0x061C),
        (0x115F, 0x1160),
        (0x17B4, 0x17B5),
        (0x180B, 0x180F),
        (0x200B, 0x200F),
        (0x2028, 0x202E),
        (0x2060, 0x206F),
        (0x3164, 0x3164),
        (0xFE00, 0xFE0F),
        (0xFEFF, 0xFEFF),
        (0xFFA0, 0xFFA0),
        (0xFFF0, 0xFFFB),
        (0x1BCA0, 0x1BCA3),
        (0x1D173, 0x1D17A),
        (0xE0000, 0xE0FFF),
    ];

    #[test]
    fn the_refused_table_is_the_unicode_18_union_plus_line_separators_and_annotation_characters() {
        assert_eq!(REFUSED, EXPECTED_REFUSED);
    }

    pub(crate) fn in_description(c: char) -> Result<ToolManifest, CounterpointError> {
        ToolManifest::from_json(&manifest_with_description(&format!("Ask{c}now.")))
    }

    pub(crate) fn in_key(c: char) -> Result<ToolManifest, CounterpointError> {
        ToolManifest::from_json(&manifest_with_schema(
            json!({"type": "object", "properties": {format!("a{c}b"): {"type": "string"}}}),
        ))
    }

    pub(crate) fn in_string(c: char) -> Result<ToolManifest, CounterpointError> {
        ToolManifest::from_json(&manifest_with_schema(
            json!({"type": "object", "properties": {"q": {"description": format!("a{c}b")}}}),
        ))
    }

    #[test]
    fn given_a_tool_with_a_refused_character_at_either_end_of_each_range_when_parsed_then_it_is_rejected_and_its_neighbours_are_accepted()
     {
        for &(first, last) in EXPECTED_REFUSED {
            for cp in [first, last] {
                let c = char::from_u32(cp).unwrap();
                let tab_or_newline = c == '\t' || c == '\n';
                assert!(in_key(c).is_err(), "{cp:#X} in a key");
                if !tab_or_newline {
                    assert!(in_description(c).is_err(), "{cp:#X} in a description");
                    assert!(in_string(c).is_err(), "{cp:#X} in a string");
                }
            }
            for cp in [first.checked_sub(1), last.checked_add(1)]
                .into_iter()
                .flatten()
            {
                let Some(c) = char::from_u32(cp) else {
                    continue;
                };
                assert!(in_description(c).is_ok(), "{cp:#X} in a description");
                assert!(in_key(c).is_ok(), "{cp:#X} in a key");
                assert!(in_string(c).is_ok(), "{cp:#X} in a string");
            }
        }
        for cp in [0x20, 0x7E, 0xA0, 0xFFFC, 0xE1000] {
            let c = char::from_u32(cp).unwrap();
            assert!(
                in_description(c).is_ok() && in_key(c).is_ok() && in_string(c).is_ok(),
                "{cp:#X}"
            );
        }
    }

    #[test]
    fn given_tab_or_newline_when_used_in_a_description_or_schema_string_then_they_are_kept_but_refused_in_a_key()
     {
        for c in ['\t', '\n'] {
            assert!(in_description(c).is_ok());
            assert!(in_string(c).is_ok());
            assert_eq!(
                in_key(c),
                Err(CounterpointError::InvalidInputSchema(
                    "a key holds a refused character"
                ))
            );
        }
        assert!(in_description('\r').is_err());
    }

    #[test]
    fn given_schema_references_when_parsed_then_only_local_references_are_accepted() {
        let reference = |key: &str, value: Value| {
            ToolManifest::from_json(&manifest_with_schema(json!({
                "type": "object",
                "properties": {"a": {key: value}},
                "$defs": {"x": {"type": "string"}}
            })))
        };
        let refused = Err(CounterpointError::InvalidInputSchema(
            "a reference is not local (it must start with #)",
        ));
        for key in ["$ref", "$dynamicRef", "$recursiveRef"] {
            assert!(reference(key, json!("#/$defs/x")).is_ok(), "{key}");
            assert!(reference(key, json!("#")).is_ok(), "{key}");
            for bad in [
                json!("https://example.org/s.json"),
                json!("other.json#/x"),
                json!("//example.org/x"),
                json!(""),
                json!(1),
                json!(null),
                json!(["#/x"]),
                json!({"a": "#/x"}),
            ] {
                assert_eq!(reference(key, bad.clone()), refused, "{key} {bad}");
            }
        }
    }

    #[test]
    fn given_an_id_anywhere_in_a_schema_when_parsed_then_it_is_rejected() {
        let refused = Err(CounterpointError::InvalidInputSchema("$id is not allowed"));
        for schema in [
            json!({"type": "object", "$id": "https://example.org/s"}),
            json!({"type": "object", "$id": "#local"}),
            json!({"type": "object", "properties": {"a": {"$id": "x", "$ref": "#/x"}}}),
            json!({"type": "object", "properties": {"$id": {"type": "string"}}}),
        ] {
            assert_eq!(
                ToolManifest::from_json(&manifest_with_schema(schema.clone())),
                refused,
                "{schema}"
            );
        }
    }

    #[test]
    fn given_a_schema_dialect_when_parsed_then_only_2020_12_is_accepted() {
        let with = |dialect: Value| {
            ToolManifest::from_json(&manifest_with_schema(
                json!({"type": "object", "$schema": dialect}),
            ))
        };
        assert!(with(json!("https://json-schema.org/draft/2020-12/schema")).is_ok());
        let refused = Err(CounterpointError::InvalidInputSchema(
            "$schema is not the 2020-12 dialect",
        ));
        for bad in [
            json!("http://json-schema.org/draft-07/schema#"),
            json!("https://json-schema.org/draft/2020-12/schema#"),
            json!("https://json-schema.org/draft/2019-09/schema"),
            json!("https://example.org/dialect"),
            json!(1),
        ] {
            assert_eq!(with(bad.clone()), refused, "{bad}");
        }
    }

    #[test]
    fn given_an_x_mcp_header_key_anywhere_in_a_schema_when_parsed_then_it_is_rejected() {
        let refused = Err(CounterpointError::InvalidInputSchema(
            "x-mcp-header is not allowed",
        ));
        for schema in [
            json!({"type": "object", "x-mcp-header": "Region"}),
            json!({"type": "object", "properties": {"region": {"type": "string", "x-mcp-header": "Region"}}}),
            json!({"type": "object", "properties": {"x-mcp-header": {"type": "string"}}}),
            json!({"type": "object", "const": {"x-mcp-header": "Region"}}),
            json!({"type": "object", "examples": [{"x-mcp-header": 1}]}),
        ] {
            assert_eq!(
                ToolManifest::from_json(&manifest_with_schema(schema.clone())),
                refused,
                "{schema}"
            );
        }
        assert_eq!(
            ToolManifest::from_json(&manifest_with_schema(
                json!({"type": "object", "properties": {"$ref": {"type": "string"}}})
            )),
            Err(CounterpointError::InvalidInputSchema(
                "a reference is not local (it must start with #)"
            ))
        );
    }

    #[test]
    fn given_an_input_schema_with_the_same_key_twice_in_one_object_when_parsed_then_it_is_rejected()
    {
        let schemas = [
            r#"{"type":"object","a":1,"a":2}"#,
            r#"{"type":"object","type":"object"}"#,
            r#"{"type":"object","properties":{"q":{"description":"shown","description":"hidden"}}}"#,
            r#"{"type":"object","properties":{"q":{},"q":{}}}"#,
            r#"{"type":"object","examples":[{"a":1,"a":1}]}"#,
            r#"{"type":"object","a":1,"a":2}"#,
        ];
        for raw in schemas {
            assert_refused_by_both(
                &manifest_with_raw_schema(raw),
                &CounterpointError::DuplicateSchemaKey,
            );
        }
        // The same key in two different objects is fine.
        let ok = manifest_with_raw_schema(
            r#"{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"string"}}}"#,
        );
        assert!(ToolManifest::from_json(&ok).is_ok());
    }

    #[test]
    fn given_a_scope_set_json_array_with_a_scope_twice_when_parsed_then_it_is_rejected() {
        for (json, dup) in [
            (r#"["tonic:read","tonic:read"]"#, "tonic:read"),
            (r#"["a:x","b:x","a:x"]"#, "a:x"),
        ] {
            let message = serde_json::from_str::<ScopeSet>(json)
                .unwrap_err()
                .to_string();
            assert!(
                message.starts_with(&CounterpointError::DuplicateScope(scope(dup)).to_string()),
                "{message}"
            );
            assert_eq!(
                ScopeSet::try_from(serde_json::from_str::<Vec<String>>(json).unwrap()),
                Err(CounterpointError::DuplicateScope(scope(dup)))
            );
        }
    }

    #[test]
    fn given_a_scope_set_json_array_out_of_ascending_order_when_parsed_then_it_is_rejected() {
        // By string (byte) order "a1:x" < "a:x", because ':' sorts above the digits.
        for json in [
            r#"["tonic:write","tonic:read"]"#,
            r#"["a:x","a1:x"]"#,
            r#"["b:x","a:x","c:x"]"#,
        ] {
            let items = serde_json::from_str::<Vec<String>>(json).unwrap();
            assert_eq!(
                ScopeSet::try_from(items),
                Err(CounterpointError::UnsortedScopeSet),
                "{json}"
            );
            assert!(serde_json::from_str::<ScopeSet>(json).is_err(), "{json}");
        }
        for json in [r#"["a1:x","a:x"]"#, "[]", r#"["jobs:rank","tonic:read"]"#] {
            assert!(serde_json::from_str::<ScopeSet>(json).is_ok(), "{json}");
        }
        assert!(matches!(
            ScopeSet::try_from(vec!["tonic:read".to_owned(), "Tonic:write".to_owned()]),
            Err(CounterpointError::InvalidName { kind: "Scope", .. })
        ));
        let set = scopes(&["tonic:write", "a1:x", "tonic:read", "a:x"]);
        assert_eq!(
            serde_json::to_string(&set).unwrap(),
            r#"["a1:x","a:x","tonic:read","tonic:write"]"#
        );
    }
}

// --------------------------------------------------------------- properties

#[cfg(test)]
mod properties {
    use super::*;
    use counterpoint::refused::REFUSED;
    use proptest::prelude::*;
    use proptest::test_runner::TestRunner;

    const NAME: &str = "[a-z][a-z0-9_]{0,31}";

    fn motif_id() -> impl Strategy<Value = MotifId> {
        NAME.prop_map(|s| MotifId::try_from(s).unwrap())
    }

    /// Short names over a small alphabet, so generated Scopes collide.
    fn small_scope() -> impl Strategy<Value = Scope> {
        ("[ab][a1_]{0,1}", "[xy]").prop_map(|(m, v)| scope(&format!("{m}:{v}")))
    }

    fn any_scope() -> impl Strategy<Value = Scope> {
        (NAME, NAME).prop_map(|(m, v)| scope(&format!("{m}:{v}")))
    }

    fn any_tool_name() -> impl Strategy<Value = ToolName> {
        (NAME, NAME).prop_map(|(m, t)| tool_name(&format!("{m}.{t}")))
    }

    fn small_set() -> impl Strategy<Value = ScopeSet> {
        proptest::collection::vec(small_scope(), 0..6).prop_map(|v| v.into_iter().collect())
    }

    fn any_set() -> impl Strategy<Value = ScopeSet> {
        proptest::collection::vec(any_scope(), 0..8).prop_map(|v| v.into_iter().collect())
    }

    fn version() -> impl Strategy<Value = ContractVersion> {
        let part = prop_oneof![0u16..3, any::<u16>()];
        (part.clone(), part.clone(), part).prop_map(|(major, minor, patch)| ContractVersion {
            major,
            minor,
            patch,
        })
    }

    fn manifest() -> impl Strategy<Value = ToolManifest> {
        (
            motif_id(),
            version(),
            proptest::collection::btree_set(NAME, 0..5),
            "[A-Za-z .,\t\n]{1,40}",
            NAME,
        )
            .prop_map(|(m, contract, tools, description, verb)| {
                let specs = tools
                    .into_iter()
                    .map(|t| {
                        ToolSpec::new(
                            tool_name(&format!("{m}.{t}")),
                            description.clone(),
                            json!({"type": "object", "properties": {t: {"type": "string"}}}),
                            scope(&format!("{m}:{verb}")),
                        )
                        .unwrap()
                    })
                    .collect();
                ToolManifest::new(m, contract, specs).unwrap()
            })
    }

    fn tool_result() -> impl Strategy<Value = ToolResult> {
        let code = prop_oneof![
            Just(ToolErrorCode::InvalidArguments),
            Just(ToolErrorCode::NotFound),
            Just(ToolErrorCode::Unavailable),
            Just(ToolErrorCode::Internal),
        ];
        prop_oneof![
            proptest::collection::vec(any::<String>(), 0..3).prop_map(|texts| ToolResult::Ok {
                content: texts
                    .into_iter()
                    .map(|text| Content::Text { text })
                    .collect()
            }),
            (code, any::<String>()).prop_map(|(code, message)| ToolResult::Err { code, message }),
        ]
    }

    fn round_trips<T>(value: &T) -> bool
    where
        T: serde::Serialize + serde::de::DeserializeOwned + PartialEq,
    {
        let json = serde_json::to_string(value).unwrap();
        serde_json::from_str::<T>(&json).ok().as_ref() == Some(value)
    }

    proptest! {
        #[test]
        fn scope_set_intersection_is_commutative_associative_and_idempotent(
            a in small_set(), b in small_set(), c in small_set()
        ) {
            prop_assert_eq!(a.intersection(&b), b.intersection(&a));
            prop_assert_eq!(a.intersection(&b).intersection(&c), a.intersection(&b.intersection(&c)));
            prop_assert_eq!(a.intersection(&a), a.clone());
        }

        #[test]
        fn scope_set_allows_exactly_the_scopes_it_holds(set in small_set(), s in small_scope()) {
            prop_assert_eq!(set.allows(&s), set.iter().any(|held| held.as_str() == s.as_str()));
        }

        #[test]
        fn every_public_type_round_trips_through_serde_json_unchanged(
            m in motif_id(),
            t in any_tool_name(),
            s in any_scope(),
            set in any_set(),
            v in version(),
            manifest in manifest(),
            result in tool_result(),
            subject in "[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]",
            opaque in "[A-Za-z0-9_-]{1,64}",
            key in "[a-z0-9-]{1,32}",
            verb in NAME,
        ) {
            prop_assert!(round_trips(&m));
            prop_assert!(round_trips(&t));
            prop_assert!(round_trips(&s));
            prop_assert!(round_trips(&set));
            prop_assert!(round_trips(&v));
            prop_assert!(round_trips(&manifest));
            for spec in manifest.tools() {
                prop_assert!(round_trips(spec));
            }
            prop_assert!(round_trips(&result));
            prop_assert!(round_trips(&SubjectId::try_from(subject).unwrap()));
            prop_assert!(round_trips(&GrantId::try_from(opaque.as_str()).unwrap()));
            prop_assert!(round_trips(&RequestId::try_from(opaque).unwrap()));
            prop_assert!(round_trips(&KeyId::try_from(key).unwrap()));
            prop_assert!(round_trips(&Verb::try_from(verb).unwrap()));
            let json = serde_json::to_string(&manifest).unwrap();
            prop_assert_eq!(ToolManifest::from_json(&json), Ok(manifest));
        }

        #[test]
        fn every_id_and_scope_parses_back_from_its_string(
            m in motif_id(), t in any_tool_name(), s in any_scope(), v in version(), set in any_set()
        ) {
            prop_assert_eq!(MotifId::try_from(m.to_string()), Ok(m));
            prop_assert_eq!(ToolName::try_from(t.to_string()), Ok(t.clone()));
            prop_assert_eq!(format!("{}.{}", t.motif(), t.tool()), t.to_string());
            prop_assert_eq!(Scope::try_from(s.to_string()), Ok(s.clone()));
            prop_assert_eq!(format!("{}:{}", s.motif(), s.verb()), s.to_string());
            prop_assert_eq!(ContractVersion::try_from(v.to_string()), Ok(v));
            prop_assert_eq!(ScopeSet::parse_oauth_string(&set.to_oauth_string()), Ok(set));
        }

        #[test]
        fn scope_and_tool_name_order_agrees_with_string_order(
            a in any_scope(), b in any_scope(), x in any_tool_name(), y in any_tool_name()
        ) {
            prop_assert_eq!(a.cmp(&b), a.as_str().cmp(b.as_str()));
            prop_assert_eq!(a == b, a.as_str() == b.as_str());
            prop_assert_eq!(x.cmp(&y), x.as_str().cmp(y.as_str()));
            prop_assert_eq!(x == y, x.as_str() == y.as_str());
        }

        #[test]
        fn contract_version_compatibility_is_reflexive_symmetric_and_transitive(
            a in version(), b in version(), c in version()
        ) {
            prop_assert!(a.is_compatible_with(&a));
            prop_assert_eq!(a.is_compatible_with(&b), b.is_compatible_with(&a));
            if a.is_compatible_with(&b) && b.is_compatible_with(&c) {
                prop_assert!(a.is_compatible_with(&c));
            }
        }

        #[test]
        fn every_refused_code_point_is_refused_in_a_description_a_schema_key_and_a_schema_string(
            index in 0..REFUSED.len(), offset in any::<u32>()
        ) {
            let (first, last) = REFUSED[index];
            let c = char::from_u32(first + offset % (last - first + 1)).unwrap();
            prop_assert!(security::in_key(c).is_err());
            if c == '\t' || c == '\n' {
                prop_assert!(security::in_description(c).is_ok());
                prop_assert!(security::in_string(c).is_ok());
            } else {
                prop_assert!(security::in_description(c).is_err());
                prop_assert!(security::in_string(c).is_err());
            }
        }

        #[test]
        fn no_parser_panics_on_any_string(s in any::<String>(), t in "[a-z0-9:._ \\[\\]{}\",-]{0,80}") {
            for input in [s.as_str(), t.as_str()] {
                let _ = MotifId::try_from(input);
                let _ = ToolName::try_from(input);
                let _ = Verb::try_from(input);
                let _ = Scope::try_from(input);
                let _ = SubjectId::try_from(input);
                let _ = GrantId::try_from(input);
                let _ = RequestId::try_from(input);
                let _ = KeyId::try_from(input);
                let _ = ContractVersion::try_from(input);
                let _ = ScopeSet::parse_oauth_string(input);
                let _ = serde_json::from_str::<ScopeSet>(input);
                let _ = ToolManifest::from_json(input);
                let _ = serde_json::from_str::<ToolManifest>(input);
                let _ = serde_json::from_str::<ToolResult>(input);
            }
        }

        #[test]
        fn name_errors_echo_at_most_the_first_64_characters_and_opaque_id_errors_none(s in any::<String>()) {
            let first_64: String = s.chars().take(64).collect();
            for error in [
                MotifId::try_from(s.as_str()).err(),
                ToolName::try_from(s.as_str()).err(),
                Verb::try_from(s.as_str()).err(),
                Scope::try_from(s.as_str()).err(),
                KeyId::try_from(s.as_str()).err(),
                ContractVersion::try_from(s.as_str()).err(),
            ].into_iter().flatten() {
                let CounterpointError::InvalidName { kind, value } = &error else {
                    return Err(TestCaseError::fail(format!("{error:?}")));
                };
                prop_assert_eq!(value, &first_64);
                prop_assert_eq!(error.to_string(), format!("invalid {kind}: {first_64:?}"));
            }
            for (kind, error) in [
                ("SubjectId", SubjectId::try_from(s.as_str()).err()),
                ("GrantId", GrantId::try_from(s.as_str()).err()),
                ("RequestId", RequestId::try_from(s.as_str()).err()),
            ] {
                if let Some(error) = error {
                    prop_assert_eq!(error.to_string(), format!("invalid {kind} ({} bytes)", s.len()));
                }
            }
        }
    }

    /// Every string the exported schema's pattern describes is accepted by the
    /// type's own validator, so the schema never promises more than Rust
    /// accepts.
    #[test]
    fn every_string_matching_an_exported_pattern_is_accepted_by_its_type() {
        fn check(schema: schemars::Schema, accepts: fn(&str) -> bool) {
            let pattern = schema.get("pattern").and_then(Value::as_str).unwrap();
            let max = schema.get("maxLength").and_then(Value::as_u64).unwrap();
            let unanchored = pattern
                .strip_prefix('^')
                .unwrap()
                .strip_suffix('$')
                .unwrap();
            let strategy = proptest::string::string_regex(unanchored).unwrap();
            TestRunner::default()
                .run(&strategy, |s| {
                    prop_assert!(
                        s.chars().count() as u64 <= max,
                        "{s:?} longer than maxLength"
                    );
                    prop_assert!(accepts(&s), "{s:?} matches {pattern} but is refused");
                    Ok(())
                })
                .unwrap();
        }
        check(schemars::schema_for!(MotifId), |s| {
            MotifId::try_from(s).is_ok()
        });
        check(schemars::schema_for!(ToolName), |s| {
            ToolName::try_from(s).is_ok()
        });
        check(schemars::schema_for!(Scope), |s| Scope::try_from(s).is_ok());
        check(schemars::schema_for!(SubjectId), |s| {
            SubjectId::try_from(s).is_ok()
        });
        check(schemars::schema_for!(GrantId), |s| {
            GrantId::try_from(s).is_ok()
        });
        check(schemars::schema_for!(RequestId), |s| {
            RequestId::try_from(s).is_ok()
        });
        check(schemars::schema_for!(KeyId), |s| KeyId::try_from(s).is_ok());
        check(schemars::schema_for!(ContractVersion), |s| {
            ContractVersion::try_from(s).is_ok()
        });
        check(schemars::schema_for!(Verb), |s| Verb::try_from(s).is_ok());
    }

    /// Boundary strings each pattern must also describe: the validator and
    /// the pattern agree at the edges.
    #[test]
    fn exported_patterns_and_validators_agree_at_the_edges() {
        let version = schemars::schema_for!(ContractVersion);
        let pattern = version.get("pattern").and_then(Value::as_str).unwrap();
        // The pattern spells out 0..=65535 with no leading zeros.
        assert!(pattern.contains("6553[0-5]"));
        assert!(ContractVersion::try_from("65535.65535.65535").is_ok());
        assert!(ContractVersion::try_from("65536.0.0").is_err());
        let subject = schemars::schema_for!(SubjectId);
        assert_eq!(
            subject.get("pattern").and_then(Value::as_str),
            Some("^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
        );
    }
}
