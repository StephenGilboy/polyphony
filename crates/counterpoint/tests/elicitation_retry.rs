//! CTR-0010 PR 2: the retried call. `read_retry` reads a client's
//! `requestState` and `inputResponses`, `check_answers` checks an accepted
//! answer against the form it answers, and `form_elicitation_declared`
//! reads a request's `_meta`.

#[cfg(test)]
mod elicitation_retry {
    use counterpoint::{
        AnswerValue, Answers, CounterpointError, ElicitAction, ElicitResponse, FormRequest,
        MAX_FORM_INTEGER, MAX_RETRY_BYTES, RetryRefusal, check_answers, form_elicitation_declared,
        read_retry,
    };
    use std::collections::BTreeMap;

    use proptest::prelude::*;
    use serde_json::{Value, json};

    /// REP-0005's shape: a confirm box, an optional audience choice, an
    /// optional note and an optional count.
    fn form() -> FormRequest {
        FormRequest::from_json(
            &json!({
                "message": "Publish this Lesson?",
                "fields": {
                    "confirm": {"type": "boolean", "title": "Publish"},
                    "audience": {"type": "choice", "title": "Audience", "options": [
                        {"value": "public", "title": "Everyone"},
                        {"value": "owner", "title": "Only me"}
                    ], "default": "owner"},
                    "note": {"type": "string", "title": "Note", "max_length": 10, "min_length": 2},
                    "count": {"type": "integer", "title": "How many", "minimum": 1, "maximum": 5}
                },
                "required": ["confirm"]
            })
            .to_string(),
        )
        .unwrap()
    }

    fn response(v: Value) -> ElicitResponse {
        ElicitResponse::from_json(&v.to_string()).unwrap()
    }

    fn accept(content: Value) -> Answers {
        check_answers(
            &form(),
            &response(json!({"action": "accept", "content": content})),
        )
    }

    fn invalid(fields: &[&str]) -> Answers {
        Answers::Invalid {
            fields: fields.iter().map(|s| (*s).to_owned()).collect(),
        }
    }

    // ------------------------------------------------- acceptance: read_retry

    #[test]
    fn a_retry_keeps_only_form_answers_under_input_keys() {
        let r = read_retry(
            "req-1",
            &json!({
                "confirm": {"action": "accept", "content": {"confirm": true, "Bad Key": 1}},
                "sample": {"role": "assistant", "content": {"type": "text", "text": "hi"}},
                "NotAKey": {"action": "accept"},
                "odd": {"action": "maybe"},
                "list": [1, 2]
            })
            .to_string(),
        )
        .unwrap();
        assert_eq!(r.request_state().as_str(), "req-1");
        let keys: Vec<&str> = r.responses().keys().map(|k| k.as_str()).collect();
        assert_eq!(keys, ["confirm"]);
        let c = &r.responses().values().next().unwrap();
        assert_eq!(c.action(), ElicitAction::Accept);
        let names: Vec<&str> = c.content().keys().map(|k| k.as_str()).collect();
        assert_eq!(names, ["confirm"]);
    }

    #[test]
    fn decline_and_cancel_without_content_read_as_declined_and_cancelled() {
        assert_eq!(
            check_answers(&form(), &response(json!({"action": "decline"}))),
            Answers::Declined
        );
        assert_eq!(
            check_answers(&form(), &response(json!({"action": "cancel"}))),
            Answers::Cancelled
        );
        let with = json!({"action": "decline", "content": {"confirm": true}});
        assert_eq!(check_answers(&form(), &response(with)), Answers::Declined);
    }

    #[test]
    fn an_accept_with_no_content_is_missing_the_required_fields() {
        let r = check_answers(&form(), &response(json!({"action": "accept"})));
        assert_eq!(
            r,
            Answers::Missing {
                fields: vec!["confirm".to_owned()]
            }
        );
    }

    #[test]
    fn retry_input_that_isnt_an_object_or_json_is_refused_with_a_fixed_reason() {
        assert_eq!(
            read_retry("s", "[1]"),
            Err(CounterpointError::InvalidRetry {
                why: RetryRefusal::NotObject
            })
        );
        assert_eq!(
            read_retry("s", "{SECRET"),
            Err(CounterpointError::InvalidRetry {
                why: RetryRefusal::NotJson
            })
        );
        assert_eq!(
            ElicitResponse::from_json(r#"{"action":"accept","content":"SECRET"}"#),
            Err(CounterpointError::InvalidRetry {
                why: RetryRefusal::NotObject
            })
        );
    }

    // ------------------------------------------------ acceptance: check_answers

    #[test]
    fn a_full_valid_answer_is_accepted_with_exactly_the_forms_fields() {
        let r =
            accept(json!({"confirm": true, "audience": "public", "note": "ok then", "count": 3}));
        let Answers::Accepted { values } = r else {
            panic!("{r:?}")
        };
        assert_eq!(values.len(), 4);
        assert_eq!(values["confirm"], AnswerValue::Bool(true));
        assert_eq!(values["audience"], AnswerValue::Text("public".to_owned()));
        assert_eq!(values["count"], AnswerValue::Integer(3));
    }

    #[test]
    fn an_unticked_confirm_is_accepted_as_false_never_as_approval() {
        // The HUMAN check: Claude Code let a form be accepted unticked.
        let r = accept(json!({"confirm": false}));
        let Answers::Accepted { values } = r else {
            panic!("{r:?}")
        };
        assert_eq!(values["confirm"], AnswerValue::Bool(false));
    }

    #[test]
    fn an_optional_field_left_out_stays_absent_and_never_takes_its_default() {
        let r = accept(json!({"confirm": true}));
        let Answers::Accepted { values } = r else {
            panic!("{r:?}")
        };
        assert_eq!(values.keys().collect::<Vec<_>>(), ["confirm"]);
    }

    /// FUG-0018's shape: a question and nothing to fill in.
    fn bare() -> FormRequest {
        FormRequest::from_json(r#"{"message": "Publish this Post?", "fields": {}}"#).unwrap()
    }

    #[test]
    fn a_form_with_no_fields_is_accepted_by_an_accept_with_nothing_in_it() {
        for v in [
            json!({"action": "accept"}),
            json!({"action": "accept", "content": {}}),
            json!({"action": "accept", "content": null}),
        ] {
            let r = check_answers(&bare(), &response(v));
            assert_eq!(
                r,
                Answers::Accepted {
                    values: BTreeMap::new()
                }
            );
        }
        for (action, want) in [
            ("decline", Answers::Declined),
            ("cancel", Answers::Cancelled),
        ] {
            assert_eq!(
                check_answers(&bare(), &response(json!({"action": action}))),
                want
            );
        }
    }

    #[test]
    fn invalid_is_reported_before_missing() {
        assert_eq!(accept(json!({"count": 9})), invalid(&["count"]));
    }

    // --------------------------------------------------------------- security

    #[test]
    fn security_a_field_the_form_didnt_ask_is_dropped_and_never_returned() {
        let r = accept(json!({"confirm": true, "admin": true, "publish_all": true}));
        let Answers::Accepted { values } = r else {
            panic!("{r:?}")
        };
        assert_eq!(values.keys().collect::<Vec<_>>(), ["confirm"]);
    }

    #[test]
    fn security_an_accept_that_holds_a_value_is_invalid_for_a_form_with_no_fields() {
        // The form asked nothing, so a value is an answer to another form.
        let r = response(
            json!({"action": "accept", "content": {"publish": false, "choice": "not_now"}}),
        );
        assert_eq!(check_answers(&bare(), &r), invalid(&["choice", "publish"]));
        let r = response(json!({"action": "accept", "content": {"confirm": null}}));
        assert_eq!(check_answers(&bare(), &r), invalid(&["confirm"]));
        let r = response(json!({"action": "decline", "content": {"confirm": true}}));
        assert_eq!(check_answers(&bare(), &r), Answers::Declined);
        // A key no field could have is still something in the answer, also
        // once readRetry has read it and the binding hands it back.
        for content in [
            json!({"Publish": false}),
            json!({"not-now": true}),
            json!({"": null}),
        ] {
            let sent = json!({"confirm": {"action": "accept", "content": content}}).to_string();
            let read = read_retry("s", &sent).unwrap();
            let r = read.responses().values().next().unwrap();
            let again = response(serde_json::to_value(r).unwrap());
            assert_eq!(check_answers(&bare(), r), invalid(&[]), "{content}");
            assert_eq!(check_answers(&bare(), &again), invalid(&[]), "{content}");
        }
    }

    #[test]
    fn a_key_no_field_could_have_changes_nothing_for_a_form_with_fields() {
        assert_eq!(
            accept(json!({"confirm": true, "Not A Name": 1})),
            accept(json!({"confirm": true}))
        );
    }

    #[test]
    fn security_a_value_of_the_wrong_type_or_out_of_bounds_is_invalid_never_accepted() {
        let cases = [
            (json!({"confirm": "true"}), "confirm"),
            (json!({"confirm": 1}), "confirm"),
            (json!({"confirm": null}), "confirm"),
            (json!({"confirm": true, "audience": "everyone"}), "audience"),
            (json!({"confirm": true, "audience": "Public"}), "audience"),
            (json!({"confirm": true, "audience": true}), "audience"),
            (json!({"confirm": true, "note": "x"}), "note"),
            (json!({"confirm": true, "note": "much too long"}), "note"),
            (json!({"confirm": true, "note": "ab\u{0007}"}), "note"),
            (json!({"confirm": true, "note": "ab\u{202E}cd"}), "note"),
            (json!({"confirm": true, "count": 0}), "count"),
            (json!({"confirm": true, "count": 6}), "count"),
            (json!({"confirm": true, "count": 3.0}), "count"),
            (json!({"confirm": true, "count": 2.5}), "count"),
            (json!({"confirm": true, "count": "3"}), "count"),
            (json!({"confirm": true, "count": [3]}), "count"),
        ];
        for (content, field) in cases {
            assert_eq!(accept(content.clone()), invalid(&[field]), "{content}");
        }
    }

    #[test]
    fn security_a_string_answer_may_hold_newlines_and_tabs() {
        assert!(matches!(
            accept(json!({"confirm": true, "note": "a\nb\tc"})),
            Answers::Accepted { .. }
        ));
    }

    #[test]
    fn security_an_integer_past_the_safe_range_is_invalid_even_without_bounds() {
        let f = FormRequest::from_json(
            &json!({"message": "m", "fields": {"n": {"type": "integer", "title": "N"}}})
                .to_string(),
        )
        .unwrap();
        let at = |n: Value| {
            check_answers(
                &f,
                &response(json!({"action": "accept", "content": {"n": n}})),
            )
        };
        assert!(matches!(
            at(json!(MAX_FORM_INTEGER)),
            Answers::Accepted { .. }
        ));
        assert!(matches!(
            at(json!(-MAX_FORM_INTEGER)),
            Answers::Accepted { .. }
        ));
        assert_eq!(at(json!(MAX_FORM_INTEGER + 1)), invalid(&["n"]));
        assert_eq!(at(json!(u64::MAX)), invalid(&["n"]));
    }

    #[test]
    fn security_input_responses_over_the_limit_are_refused_before_any_parse() {
        let big = format!("{{{}", " ".repeat(MAX_RETRY_BYTES));
        assert_eq!(
            read_retry("s", &big),
            Err(CounterpointError::RetryTooLarge { len: big.len() })
        );
        let at = format!("{{}}{}", " ".repeat(MAX_RETRY_BYTES - 2));
        assert!(read_retry("s", &at).is_ok());
    }

    #[test]
    fn security_a_bad_request_state_is_refused_and_not_echoed() {
        for s in ["", "has space", "SECRET\u{00e9}", &"x".repeat(513)] {
            let e = read_retry(s, "{}").unwrap_err();
            assert_eq!(
                e,
                CounterpointError::InvalidRetry {
                    why: RetryRefusal::BadRequestState
                }
            );
            assert!(!format!("{e} {e:?}").contains("SECRET"));
        }
    }

    // ------------------------------------------- form_elicitation_declared

    #[test]
    fn form_elicitation_is_declared_by_an_empty_or_form_object_only() {
        let caps =
            |e: Value| json!({"io.modelcontextprotocol/clientCapabilities": {"elicitation": e}});
        assert!(form_elicitation_declared(&caps(json!({}))));
        assert!(form_elicitation_declared(&caps(json!({"form": {}}))));
        assert!(form_elicitation_declared(&caps(
            json!({"form": {}, "url": {}})
        )));
        assert!(!form_elicitation_declared(&caps(json!({"url": {}}))));
        assert!(!form_elicitation_declared(&caps(json!(true))));
        assert!(!form_elicitation_declared(&caps(json!({"form": true}))));
        assert!(!form_elicitation_declared(&caps(Value::Null)));
        assert!(!form_elicitation_declared(&json!({})));
        assert!(!form_elicitation_declared(
            &json!({"io.modelcontextprotocol/clientCapabilities": {}})
        ));
        assert!(!form_elicitation_declared(&json!("meta")));
        assert!(!form_elicitation_declared(&json!([])));
    }

    // ------------------------------------------------------------ properties

    fn any_json() -> impl Strategy<Value = Value> {
        prop_oneof![
            Just(Value::Null),
            any::<bool>().prop_map(Value::from),
            any::<i64>().prop_map(Value::from),
            any::<f64>().prop_map(|f| json!(f)),
            "[a-z ]{0,12}".prop_map(Value::from),
            Just(json!([1])),
            Just(json!({"a": 1})),
        ]
    }

    proptest! {
        #[test]
        fn check_answers_never_returns_a_field_the_form_didnt_name_or_a_choice_outside_its_options(
            content in prop::collection::btree_map("[a-z_]{1,10}", any_json(), 0..8),
            extra in prop_oneof![Just("public"), Just("owner"), Just("x")],
            confirm in any_json(),
        ) {
            let mut c: serde_json::Map<String, Value> = content.into_iter().collect();
            c.insert("audience".to_owned(), json!(extra));
            c.insert("confirm".to_owned(), confirm);
            if let Answers::Accepted { values } = accept(Value::Object(c)) {
                for (k, v) in &values {
                    prop_assert!(form().fields().keys().any(|n| n.as_str() == k));
                    if k == "audience" {
                        prop_assert!(matches!(v, AnswerValue::Text(t) if t == "public" || t == "owner"));
                    }
                }
            }
        }

        #[test]
        fn read_retry_never_panics(state in ".{0,20}", text in ".{0,200}") {
            let _ = read_retry(&state, &text);
        }
    }
}
