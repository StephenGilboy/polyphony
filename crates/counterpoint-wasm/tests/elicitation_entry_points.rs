//! CTR-0010: `check_input_required` and `mcp_input_required` across WASM.
//! Any input gives an envelope and nothing panics; the answer is
//! Counterpoint's own; no error carries the form's text.

#[cfg(test)]
mod elicitation_entry_points {
    use counterpoint::MAX_RETRY_BYTES;
    use counterpoint::{MAX_INPUT_REQUIRED_BYTES, ToolResult, mcp_input_required as render};
    use counterpoint_wasm::{
        check_answers, check_input_required, form_elicitation_declared, mcp_input_required,
        read_retry,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    fn envelope(answer: &str) -> Value {
        serde_json::from_str(answer).unwrap()
    }

    fn form(title: &str) -> String {
        json!({
            "kind": "input_required",
            "requests": {"confirm": {
                "message": "Publish this Lesson?",
                "fields": {
                    "confirm": {"type": "boolean", "title": title},
                    "audience": {"type": "choice", "title": "Audience", "options": [
                        {"value": "public", "title": "Everyone"},
                        {"value": "owner", "title": "Only me"}
                    ]}
                },
                "required": ["confirm"]
            }},
            "request_state": "req-1"
        })
        .to_string()
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>()) {
            prop_assert!(envelope(&check_input_required(&s))["ok"].is_boolean());
            prop_assert!(envelope(&mcp_input_required(&s))["ok"].is_boolean());
        }

        #[test]
        fn the_retry_exports_give_an_envelope_for_any_input(a in any::<String>(), b in any::<String>()) {
            prop_assert!(envelope(&read_retry(&a, &b))["ok"].is_boolean());
            prop_assert!(envelope(&check_answers(&a, &b))["ok"].is_boolean());
            prop_assert!(envelope(&form_elicitation_declared(&a))["ok"].is_boolean());
        }

        #[test]
        fn any_title_gives_an_envelope(title in any::<String>()) {
            prop_assert!(envelope(&check_input_required(&form(&title)))["ok"].is_boolean());
        }
    }

    #[test]
    fn a_good_form_is_checked_and_comes_back_in_counterpoints_shape() {
        let text = form("Publish");
        let v = envelope(&check_input_required(&text));
        assert_eq!(v["ok"], json!(true));
        let want: Value = serde_json::from_str(&text).unwrap();
        let mut got = v["value"].clone();
        got["kind"] = json!("input_required");
        assert_eq!(got, want);
    }

    #[test]
    fn a_good_form_renders_exactly_as_counterpoint_renders_it() {
        let text = form("Publish");
        let v = envelope(&mcp_input_required(&text));
        assert_eq!(v["ok"], json!(true));
        let checked = ToolResult::input_required_from_json(&text).unwrap();
        assert_eq!(v["value"], render(&checked));
        assert_eq!(v["value"]["resultType"], json!("input_required"));
    }

    #[test]
    fn a_form_with_a_link_is_refused_with_a_fixed_reason_and_no_text() {
        let text = form("see https://evil.example/SECRET");
        for answer in [check_input_required(&text), mcp_input_required(&text)] {
            let v = envelope(&answer);
            assert_eq!(v["ok"], json!(false));
            assert_eq!(v["error"]["type"], json!("InvalidForm"));
            assert_eq!(v["error"]["detail"]["why"], json!("link"));
            assert!(!answer.contains("SECRET"), "{answer}");
        }
    }

    #[test]
    fn an_ok_result_is_not_input_required() {
        let ok = r#"{"kind":"ok","content":[{"type":"text","text":"SECRET"}]}"#;
        let answer = check_input_required(ok);
        assert_eq!(
            envelope(&answer)["error"]["type"],
            json!("NotInputRequired")
        );
        assert!(!answer.contains("SECRET"));
    }

    #[test]
    fn an_oversized_text_is_too_large_before_any_parse() {
        let text = "x".repeat(MAX_INPUT_REQUIRED_BYTES + 1);
        let v = envelope(&check_input_required(&text));
        assert_eq!(v["error"]["type"], json!("InputRequiredTooLarge"));
        assert_eq!(
            v["error"]["detail"]["len"],
            json!(MAX_INPUT_REQUIRED_BYTES + 1)
        );
    }

    #[test]
    fn a_retry_is_read_and_its_answer_checked_against_the_form() {
        let r = envelope(&read_retry(
            "req-1",
            r#"{"confirm":{"action":"accept","content":{"confirm":true,"extra":1}},"x":{"role":"a"}}"#,
        ));
        assert_eq!(r["ok"], json!(true));
        let response = r["value"]["responses"]["confirm"].to_string();
        let form: Value = serde_json::from_str(&form("Publish")).unwrap();
        let form = form["requests"]["confirm"].to_string();
        let a = envelope(&check_answers(&form, &response));
        assert_eq!(
            a["value"],
            json!({"outcome": "accepted", "values": {"confirm": true}})
        );
    }

    #[test]
    fn form_elicitation_is_declared_only_by_a_form_capability() {
        let caps = |e: &str| {
            format!(r#"{{"io.modelcontextprotocol/clientCapabilities":{{"elicitation":{e}}}}}"#)
        };
        assert_eq!(
            envelope(&form_elicitation_declared(&caps("{}")))["value"],
            json!(true)
        );
        assert_eq!(
            envelope(&form_elicitation_declared(&caps(r#"{"url":{}}"#)))["value"],
            json!(false)
        );
        assert_eq!(
            envelope(&form_elicitation_declared("not json"))["value"],
            json!(false)
        );
        let big = " ".repeat(MAX_RETRY_BYTES + 1);
        assert_eq!(
            envelope(&form_elicitation_declared(&big))["error"]["type"],
            json!("RetryTooLarge")
        );
    }
}
