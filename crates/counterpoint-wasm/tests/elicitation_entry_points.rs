//! CTR-0010: `check_input_required` and `mcp_input_required` across WASM.
//! Any input gives an envelope and nothing panics; the answer is
//! Counterpoint's own; no error carries the form's text.

#[cfg(test)]
mod elicitation_entry_points {
    use counterpoint::{MAX_INPUT_REQUIRED_BYTES, ToolResult, mcp_input_required as render};
    use counterpoint_wasm::{check_input_required, mcp_input_required};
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
}
