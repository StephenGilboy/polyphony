//! CTR-0010 PR 1: a Motif's input-required Tool result. Acceptance 2 (the
//! variant, Contract 0.2.1, the MCP rendering) and 3 (the form check),
//! security 1 (refusals carry none of the form's text) and 2 (the request
//! state's shape). The wire and rendered shapes follow MCP 2026-07-28's
//! Multi Round-Trip Requests and form-mode elicitation pages.

#[cfg(test)]
mod elicitation_form {
    use counterpoint::{
        CounterpointError, FormRefusal as F, InputRequired, MAX_FORM_DESCRIPTION_CHARS,
        MAX_FORM_FIELDS, MAX_FORM_INTEGER, MAX_FORM_MESSAGE_CHARS, MAX_FORM_OPTIONS,
        MAX_FORM_STRING_CHARS, MAX_FORM_TITLE_CHARS, MAX_INPUT_REQUESTS, MAX_INPUT_REQUIRED_BYTES,
        MAX_REQUEST_STATE_BYTES, ToolResult, check_form_text, mcp_input_required,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    /// An input-required result with one form `confirm` holding `fields`.
    fn result_with(fields: Value, required: Value) -> Value {
        json!({
            "kind": "input_required",
            "requests": {"confirm": {"message": "Please confirm.", "fields": fields, "required": required}},
            "request_state": "h-1",
        })
    }

    fn read(v: &Value) -> Result<InputRequired, CounterpointError> {
        ToolResult::input_required_from_json(&v.to_string())
    }

    fn refusal(v: &Value) -> F {
        match read(v) {
            Err(CounterpointError::InvalidForm { why }) => why,
            other => panic!("expected InvalidForm, got {other:?} for {v}"),
        }
    }

    /// A form with one field of every kind.
    fn every_kind() -> Value {
        result_with(
            json!({
                "publish": {"type": "boolean", "title": "Publish", "description": "Tick to publish", "default": false},
                "count": {"type": "integer", "title": "How many", "minimum": 1, "maximum": 10, "default": 3},
                "note": {"type": "string", "title": "Note", "max_length": 80, "min_length": 1, "default": "ok"},
                "audience": {"type": "choice", "title": "Audience", "options": [
                    {"value": "public", "title": "Public"},
                    {"value": "owner", "title": "Only me"}
                ], "default": "owner"},
            }),
            // Sorted: a checked form keeps `required` as a set, so it
            // writes it back in name order.
            json!(["audience", "publish"]),
        )
    }

    // ------------------------------------------------- acceptance 2

    #[test]
    fn a_form_with_every_field_kind_is_accepted_and_round_trips_through_tool_result() {
        let v = every_kind();
        let input = read(&v).unwrap();
        let as_result = ToolResult::InputRequired(input.clone());
        assert_eq!(serde_json::to_value(&as_result).unwrap(), v);
        let back: ToolResult = serde_json::from_value(v).unwrap();
        assert_eq!(back, as_result);
        assert_eq!(input.request_state().as_str(), "h-1");
        assert_eq!(input.requests().len(), 1);
    }

    #[test]
    fn a_checked_form_renders_as_mcps_input_required_result() {
        let input = read(&every_kind()).unwrap();
        assert_eq!(
            mcp_input_required(&input),
            json!({
                "resultType": "input_required",
                "inputRequests": {"confirm": {
                    "method": "elicitation/create",
                    "params": {
                        "mode": "form",
                        "message": "Please confirm.",
                        "requestedSchema": {
                            "type": "object",
                            "properties": {
                                "audience": {"type": "string", "title": "Audience", "oneOf": [
                                    {"const": "public", "title": "Public"},
                                    {"const": "owner", "title": "Only me"}
                                ], "default": "owner"},
                                "count": {"type": "integer", "title": "How many", "minimum": 1, "maximum": 10, "default": 3},
                                "note": {"type": "string", "title": "Note", "maxLength": 80, "minLength": 1, "default": "ok"},
                                "publish": {"type": "boolean", "title": "Publish", "description": "Tick to publish", "default": false},
                            },
                            "required": ["audience", "publish"],
                        },
                    },
                }},
                "requestState": "h-1",
            })
        );
    }

    #[test]
    fn an_empty_required_list_is_left_out_of_the_rendered_schema() {
        let v = result_with(json!({"ok": {"type": "boolean", "title": "OK"}}), json!([]));
        let rendered = mcp_input_required(&read(&v).unwrap());
        let schema = &rendered["inputRequests"]["confirm"]["params"]["requestedSchema"];
        assert!(schema.get("required").is_none());
    }

    #[test]
    fn a_form_with_no_fields_asks_for_a_plain_yes_or_no() {
        // FUG-0018. MCP: "To ask only for approval, use `properties: {}`".
        for v in [
            result_with(json!({}), json!([])),
            json!({
                "kind": "input_required",
                "requests": {"confirm": {"message": "Please confirm.", "fields": {}}},
                "request_state": "h-1",
            }),
        ] {
            let input = read(&v).unwrap();
            assert_eq!(
                mcp_input_required(&input)["inputRequests"]["confirm"]["params"],
                json!({
                    "mode": "form",
                    "message": "Please confirm.",
                    "requestedSchema": {"type": "object", "properties": {}},
                })
            );
        }
    }

    #[test]
    fn security_a_form_with_no_fields_keeps_every_other_rule() {
        assert_eq!(
            refusal(&result_with(json!({}), json!(["confirm"]))),
            F::UnknownRequired
        );
        for (message, why) in [
            ("", F::EmptyMessage),
            (&"m".repeat(MAX_FORM_MESSAGE_CHARS + 1), F::MessageTooLong),
            ("Publish \"see www.example.com\"?", F::Link),
            ("Publish\u{202E}?", F::ControlCharacter),
        ] {
            let v = json!({
                "kind": "input_required",
                "requests": {"confirm": {"message": message, "fields": {}}},
                "request_state": "h-1",
            });
            assert_eq!(refusal(&v), why, "{message:?}");
        }
    }

    #[test]
    fn ok_and_err_results_serialise_exactly_as_before() {
        let ok = r#"{"kind":"ok","content":[{"type":"text","text":"hi"}]}"#;
        let err = r#"{"kind":"err","code":"not_found","message":"x"}"#;
        for text in [ok, err] {
            let r: ToolResult = serde_json::from_str(text).unwrap();
            assert_eq!(serde_json::to_string(&r).unwrap(), text);
        }
    }

    #[test]
    fn a_tool_result_of_any_kind_is_read_and_its_form_checked() {
        let ok = r#"{"kind":"ok","content":[{"type":"text","text":"hi"}]}"#;
        assert!(matches!(
            ToolResult::from_json(ok),
            Ok(ToolResult::Ok { .. })
        ));
        let form = every_kind().to_string();
        assert!(matches!(
            ToolResult::from_json(&form),
            Ok(ToolResult::InputRequired(_))
        ));
        let linked = result_with(
            json!({"f": {"type": "boolean", "title": "see https://x.example"}}),
            json!([]),
        );
        assert_eq!(
            ToolResult::from_json(&linked.to_string()),
            Err(CounterpointError::InvalidForm { why: F::Link })
        );
        assert!(matches!(
            ToolResult::from_json(r#"{"kind":"maybe"}"#),
            Err(CounterpointError::MalformedToolResult { .. })
        ));
    }

    #[test]
    fn reading_another_kind_as_input_required_is_not_input_required() {
        let ok = json!({"kind": "ok", "content": []});
        assert_eq!(read(&ok), Err(CounterpointError::NotInputRequired));
    }

    #[test]
    fn a_result_that_isnt_the_wire_shape_is_malformed_and_carries_no_text() {
        for bad in [
            json!({"kind": "input_required", "requests": {"a": {"message": "SECRET", "fields": {"f": {"type": "object", "title": "T"}}}}, "request_state": "s"}),
            json!({"kind": "input_required", "requests": {"a": {"message": "SECRET", "fields": {"f": {"type": "string", "title": "T", "max_length": 5, "format": "uri"}}}}, "request_state": "s"}),
            json!({"kind": "input_required", "requests": {"a": {"message": "SECRET", "fields": {"f": {"type": "integer", "title": "T", "default": 3.5}}}}, "request_state": "s"}),
            json!({"kind": "input_required", "requests": {"a": {"message": "SECRET", "fields": {"f": {"type": "boolean", "title": "T", "properties": {}}}}}, "request_state": "s"}),
        ] {
            let e = read(&bad).unwrap_err();
            assert!(
                matches!(e, CounterpointError::MalformedToolResult { .. }),
                "{e:?}"
            );
            assert!(!format!("{e:?} {e}").contains("SECRET"));
        }
    }

    #[test]
    fn a_result_over_the_byte_limit_is_refused_before_any_parse() {
        let big = format!("{{{}", " ".repeat(MAX_INPUT_REQUIRED_BYTES));
        assert_eq!(
            ToolResult::input_required_from_json(&big),
            Err(CounterpointError::InputRequiredTooLarge { len: big.len() })
        );
    }

    // ------------------------------------------------- acceptance 3

    fn with_message(m: &str) -> Value {
        json!({
            "kind": "input_required",
            "requests": {"confirm": {"message": m, "fields": {"ok": {"type": "boolean", "title": "OK"}}}},
            "request_state": "h",
        })
    }

    #[test]
    fn link_text_is_refused_only_at_a_token_start() {
        for good in [
            "metadata: x",
            "profile: y",
            "hotel: z",
            "example.com/path",
            "Check the data: it was stale.",
            "tel: none",
            "ends with data:",
            "data:\u{00A0}then a no-break space",
            "line one\r\nline two\ttabbed",
            "the www-team and awww.",
            // `.`, `-` and `+` continue a word, as in Repertoire's link_free.
            "a.www.b",
            "x-mailto:y",
            "a+tel:1",
        ] {
            assert_eq!(check_form_text(good), Ok(()), "{good:?}");
            assert!(read(&with_message(good)).is_ok(), "{good:?}");
        }
        for bad in [
            "https://example.com",
            "see ftp://x",
            "x data:text/html",
            "(www.a.b)",
            "www.example.com",
            "MAILTO:a",
            "mailto:a@b",
            "tel:+1555",
            "JavaScript:alert(1)",
            "file:/etc/passwd",
            "_www.b",
            "(data:x",
        ] {
            assert_eq!(check_form_text(bad), Err(F::Link), "{bad:?}");
            assert_eq!(refusal(&with_message(bad)), F::Link, "{bad:?}");
        }
    }

    #[test]
    fn a_repeated_field_name_or_request_key_is_malformed_never_last_wins() {
        let field = r#"{"kind":"input_required","request_state":"s","requests":{"c":{"message":"m","fields":{"a":{"type":"boolean","title":"see www.x.y"},"a":{"type":"boolean","title":"Ok"}}}}}"#;
        let request = r#"{"kind":"input_required","request_state":"s","requests":{"c":{"message":"see www.x.y","fields":{"a":{"type":"boolean","title":"A"}}},"c":{"message":"m","fields":{"a":{"type":"boolean","title":"A"}}}}}"#;
        for text in [field, request] {
            assert!(
                matches!(
                    ToolResult::input_required_from_json(text),
                    Err(CounterpointError::MalformedToolResult { .. })
                ),
                "{text}"
            );
        }
    }

    #[test]
    fn limits_hold_exactly_at_their_edges() {
        let d = |n: usize| json!({"f": {"type": "boolean", "title": "T", "description": "d".repeat(n)}});
        assert!(read(&result_with(d(MAX_FORM_DESCRIPTION_CHARS), json!([]))).is_ok());
        assert_eq!(
            refusal(&result_with(d(MAX_FORM_DESCRIPTION_CHARS + 1), json!([]))),
            F::DescriptionTooLong
        );
        let same = json!({"f": {"type": "integer", "title": "T", "minimum": 4, "maximum": 4}});
        assert!(read(&result_with(same, json!([]))).is_ok());
    }

    #[test]
    fn control_and_bidi_characters_are_refused() {
        for bad in [
            "a\u{0}b",
            "a\u{1b}[31m",
            "a\u{7f}",
            "a\u{202E}b",
            "a\u{2066}b",
            "a\u{85}b",
        ] {
            assert_eq!(check_form_text(bad), Err(F::ControlCharacter), "{bad:?}");
        }
    }

    #[test]
    fn every_text_a_client_shows_is_checked() {
        let link = "see www.x.y";
        let cases = [
            json!({"f": {"type": "boolean", "title": link}}),
            json!({"f": {"type": "boolean", "title": "T", "description": link}}),
            json!({"f": {"type": "choice", "title": "T", "options": [{"value": "a", "title": link}]}}),
            json!({"f": {"type": "string", "title": "T", "max_length": 50, "default": link}}),
        ];
        for fields in cases {
            assert_eq!(
                refusal(&result_with(fields.clone(), json!([]))),
                F::Link,
                "{fields}"
            );
        }
    }

    #[test]
    fn the_message_must_have_text_and_fit_its_limit() {
        assert_eq!(refusal(&with_message("  \n ")), F::EmptyMessage);
        let at = "m".repeat(MAX_FORM_MESSAGE_CHARS);
        assert!(read(&with_message(&at)).is_ok());
        let over = "m".repeat(MAX_FORM_MESSAGE_CHARS + 1);
        // Over the message limit is also over the byte limit only when the
        // text is long enough; the message rule is checked on the form.
        assert!(matches!(
            read(&with_message(&over)),
            Err(CounterpointError::InvalidForm {
                why: F::MessageTooLong
            })
        ));
    }

    #[test]
    fn field_counts_titles_and_descriptions_hold_their_limits() {
        let many = (0..=MAX_FORM_FIELDS)
            .map(|i| (format!("f{i}"), json!({"type": "boolean", "title": "T"})))
            .collect::<serde_json::Map<_, _>>();
        assert_eq!(
            refusal(&result_with(Value::Object(many), json!([]))),
            F::FieldCount
        );
        for title in [
            String::new(),
            " ".into(),
            "t".repeat(MAX_FORM_TITLE_CHARS + 1),
        ] {
            let f = json!({"f": {"type": "boolean", "title": title}});
            assert_eq!(refusal(&result_with(f, json!([]))), F::BadTitle);
        }
        let ok = json!({"f": {"type": "boolean", "title": "t".repeat(MAX_FORM_TITLE_CHARS)}});
        assert!(read(&result_with(ok, json!([]))).is_ok());
        let long = json!({"f": {"type": "boolean", "title": "T", "description": "d".repeat(MAX_FORM_DESCRIPTION_CHARS + 1)}});
        assert_eq!(
            refusal(&result_with(long, json!([]))),
            F::DescriptionTooLong
        );
    }

    #[test]
    fn names_keys_and_option_values_have_one_shape() {
        for bad in ["", "A", "1a", "a-b", "a b", "a.b", &"a".repeat(33)] {
            let f = json!({bad: {"type": "boolean", "title": "T"}});
            assert_eq!(refusal(&result_with(f, json!([]))), F::BadName, "{bad:?}");
            let opt = json!({"f": {"type": "choice", "title": "T", "options": [{"value": bad, "title": "V"}]}});
            assert_eq!(refusal(&result_with(opt, json!([]))), F::BadName, "{bad:?}");
        }
        let key = json!({"kind": "input_required", "requests": {"Bad": {"message": "m", "fields": {"f": {"type": "boolean", "title": "T"}}}}, "request_state": "s"});
        assert_eq!(refusal(&key), F::BadName);
    }

    #[test]
    fn string_bounds_and_defaults_are_checked() {
        for f in [
            json!({"type": "string", "title": "T", "max_length": 0}),
            json!({"type": "string", "title": "T", "max_length": MAX_FORM_STRING_CHARS + 1}),
            json!({"type": "string", "title": "T", "max_length": 5, "min_length": 6}),
        ] {
            assert_eq!(
                refusal(&result_with(json!({"f": f}), json!([]))),
                F::StringBounds,
                "{f}"
            );
        }
        for f in [
            json!({"type": "string", "title": "T", "max_length": 3, "default": "four"}),
            json!({"type": "string", "title": "T", "max_length": 9, "min_length": 3, "default": "ab"}),
        ] {
            assert_eq!(
                refusal(&result_with(json!({"f": f}), json!([]))),
                F::DefaultOutOfRange,
                "{f}"
            );
        }
        let edge =
            json!({"f": {"type": "string", "title": "T", "max_length": MAX_FORM_STRING_CHARS}});
        assert!(read(&result_with(edge, json!([]))).is_ok());
    }

    #[test]
    fn integer_bounds_and_defaults_stay_in_order_and_in_javascripts_safe_range() {
        let at = MAX_FORM_INTEGER;
        let ok =
            json!({"type": "integer", "title": "T", "minimum": -at, "maximum": at, "default": at});
        assert!(read(&result_with(json!({"f": ok}), json!([]))).is_ok());
        for f in [
            json!({"type": "integer", "title": "T", "minimum": at + 1}),
            json!({"type": "integer", "title": "T", "maximum": -at - 1}),
            json!({"type": "integer", "title": "T", "minimum": 5, "maximum": 4}),
        ] {
            assert_eq!(
                refusal(&result_with(json!({"f": f}), json!([]))),
                F::IntegerBounds,
                "{f}"
            );
        }
        for f in [
            json!({"type": "integer", "title": "T", "default": at + 1}),
            json!({"type": "integer", "title": "T", "minimum": 1, "default": 0}),
            json!({"type": "integer", "title": "T", "maximum": 1, "default": 2}),
        ] {
            assert_eq!(
                refusal(&result_with(json!({"f": f}), json!([]))),
                F::DefaultOutOfRange,
                "{f}"
            );
        }
    }

    #[test]
    fn choice_options_are_counted_unique_and_hold_the_default() {
        let opts = |n: usize| {
            (0..n)
                .map(|i| json!({"value": format!("v{i}"), "title": "V"}))
                .collect::<Vec<_>>()
        };
        for (options, why) in [
            (opts(0), F::OptionCount),
            (opts(MAX_FORM_OPTIONS + 1), F::OptionCount),
        ] {
            let f = json!({"f": {"type": "choice", "title": "T", "options": options}});
            assert_eq!(refusal(&result_with(f, json!([]))), why);
        }
        let dup = json!({"f": {"type": "choice", "title": "T", "options": [{"value": "a", "title": "A"}, {"value": "a", "title": "B"}]}});
        assert_eq!(refusal(&result_with(dup, json!([]))), F::DuplicateOption);
        let outside = json!({"f": {"type": "choice", "title": "T", "options": [{"value": "a", "title": "A"}], "default": "b"}});
        assert_eq!(
            refusal(&result_with(outside, json!([]))),
            F::DefaultNotAnOption
        );
        let at = json!({"f": {"type": "choice", "title": "T", "options": opts(MAX_FORM_OPTIONS)}});
        assert!(read(&result_with(at, json!([]))).is_ok());
    }

    #[test]
    fn required_names_only_fields_the_form_has() {
        let f = json!({"ok": {"type": "boolean", "title": "OK"}});
        assert_eq!(
            refusal(&result_with(f, json!(["missing"]))),
            F::UnknownRequired
        );
    }

    #[test]
    fn a_result_asks_for_one_to_four_forms() {
        let form = json!({"message": "m", "fields": {"f": {"type": "boolean", "title": "T"}}});
        let none = json!({"kind": "input_required", "requests": {}, "request_state": "s"});
        assert_eq!(refusal(&none), F::RequestCount);
        let many = (0..=MAX_INPUT_REQUESTS)
            .map(|i| (format!("k{i}"), form.clone()))
            .collect::<serde_json::Map<_, _>>();
        let too_many = json!({"kind": "input_required", "requests": many, "request_state": "s"});
        assert_eq!(refusal(&too_many), F::RequestCount);
    }

    #[test]
    fn a_whole_result_over_the_byte_limit_is_too_large() {
        // Four forms with long messages: each message is within its own
        // limit, the whole is not.
        let m = "m".repeat(MAX_FORM_MESSAGE_CHARS);
        let form = json!({"message": m, "fields": {"f": {"type": "boolean", "title": "T"}}});
        let requests = (0..MAX_INPUT_REQUESTS)
            .map(|i| (format!("k{i}"), form.clone()))
            .collect::<serde_json::Map<_, _>>();
        let v = json!({"kind": "input_required", "requests": requests, "request_state": "s"});
        let text = v.to_string();
        assert!(text.len() > MAX_INPUT_REQUIRED_BYTES);
        // Read as text: refused on length before it is parsed.
        assert_eq!(
            ToolResult::input_required_from_json(&text),
            Err(CounterpointError::InputRequiredTooLarge { len: text.len() })
        );
        // Read as a value (no text to measure): refused once checked, by
        // the whole-result rule.
        let e = serde_json::from_value::<ToolResult>(v).unwrap_err();
        assert!(e.to_string().contains("invalid form: TooLarge"), "{e}");
    }

    // ---------------------------------------------------- security 1

    #[test]
    fn given_a_refused_form_when_checked_then_the_error_carries_none_of_its_text() {
        let secret = "SECRET-TOKEN-xyz";
        let cases = [
            with_message(&format!("{secret} https://evil")),
            result_with(
                json!({"f": {"type": "boolean", "title": format!("{secret} www.e.x")}}),
                json!([]),
            ),
            result_with(
                json!({"f": {"type": "string", "title": "T", "max_length": 3, "default": secret}}),
                json!([]),
            ),
            result_with(
                json!({"f": {"type": "boolean", "title": "T"}}),
                json!([secret]),
            ),
        ];
        for v in cases {
            let e = read(&v).unwrap_err();
            let shown = format!("{e:?} {e} {}", serde_json::to_string(&e).unwrap());
            assert!(!shown.contains("SECRET"), "{shown}");
        }
    }

    // ---------------------------------------------------- security 2

    #[test]
    fn given_a_request_state_over_its_limit_or_not_printable_ascii_then_it_is_refused() {
        let with_state = |s: &str| {
            json!({
                "kind": "input_required",
                "requests": {"a": {"message": "m", "fields": {"f": {"type": "boolean", "title": "T"}}}},
                "request_state": s,
            })
        };
        let at = "s".repeat(MAX_REQUEST_STATE_BYTES);
        assert!(read(&with_state(&at)).is_ok());
        for bad in [
            String::new(),
            "s".repeat(MAX_REQUEST_STATE_BYTES + 1),
            "a b".into(),
            "caf\u{e9}".into(),
            "a\nb".into(),
            "a\u{7f}".into(),
        ] {
            assert_eq!(refusal(&with_state(&bad)), F::BadRequestState, "{bad:?}");
        }
    }

    // ---------------------------------------------------- properties

    fn field() -> impl Strategy<Value = Value> {
        prop_oneof![
            any::<Option<bool>>().prop_map(|d| json!({"type": "boolean", "title": "B", "default": d})),
            (-1000i64..1000, 0i64..1000).prop_map(|(lo, span)| json!({"type": "integer", "title": "I", "minimum": lo, "maximum": lo + span})),
            (1usize..200).prop_map(|n| json!({"type": "string", "title": "S", "max_length": n})),
            (1usize..5).prop_map(|n| json!({"type": "choice", "title": "C", "options": (0..n).map(|i| json!({"value": format!("v{i}"), "title": "V"})).collect::<Vec<_>>()})),
        ]
        .prop_map(|mut v| {
            if v["default"].is_null()
                && let Some(o) = v.as_object_mut()
            {
                o.remove("default");
            }
            v
        })
    }

    proptest! {
        #[test]
        fn a_checked_form_renders_flat_and_round_trips(fields in proptest::collection::vec(field(), 1..8)) {
            let fields = fields
                .into_iter()
                .enumerate()
                .map(|(i, f)| (format!("f{i}"), f))
                .collect::<serde_json::Map<_, _>>();
            let v = result_with(Value::Object(fields), json!(["f0"]));
            let input = read(&v).unwrap();
            let r = ToolResult::InputRequired(input.clone());
            let back: ToolResult = serde_json::from_str(&serde_json::to_string(&r).unwrap()).unwrap();
            prop_assert_eq!(&back, &r);
            let rendered = mcp_input_required(&input);
            let schema = &rendered["inputRequests"]["confirm"]["params"]["requestedSchema"];
            prop_assert_eq!(&schema["type"], &json!("object"));
            for (_, p) in schema["properties"].as_object().unwrap() {
                let t = p["type"].as_str().unwrap();
                prop_assert!(t != "object" && t != "array");
                prop_assert!(p.get("properties").is_none() && p.get("items").is_none());
            }
        }

        #[test]
        fn the_link_check_never_refuses_text_with_no_colon_and_no_www(s in "[^:\\p{Cc}\u{202A}-\u{202E}\u{2066}-\u{2069}]{0,80}") {
            prop_assume!(!s.to_ascii_lowercase().contains("www."));
            prop_assert_eq!(check_form_text(&s), Ok(()));
        }
    }
}
