//! CTR-0010 parity fixtures: the cases of `checkInputRequired`,
//! `mcpInputRequired`, `readRetry`, `checkAnswers` and
//! `formElicitationDeclared`, each with the answer native Counterpoint gives, as
//! the JSON envelope the WASM wrapper answers with. Committed under
//! `edge/packages/counterpoint/test/fixtures/elicitation_parity.json`; the
//! TS suite runs each case through its export and requires the same JSON.
//!
//! By default the test compares the built fixtures with the committed file
//! byte for byte. To refresh it, run
//!
//! ```text
//! COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test elicitation_parity
//! ```
//!
//! which writes it and still fails if it changed anything; it is refused when
//! `CI` is set.

#[cfg(test)]
mod elicitation_parity {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::{
        CounterpointError, ElicitResponse, FormRequest, MAX_FORM_INTEGER, MAX_INPUT_REQUESTS,
        ToolResult, check_answers, form_elicitation_declared, mcp_input_required, read_retry,
    };
    use serde::Serialize;
    use serde_json::{Value, json};

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test elicitation_parity";

    fn envelope<T: Serialize>(r: Result<T, CounterpointError>) -> Value {
        match r {
            Ok(v) => json!({"ok": true, "value": v}),
            Err(e) => json!({"ok": false, "error": e}),
        }
    }

    fn result_with(fields: Value) -> Value {
        json!({
            "kind": "input_required",
            "requests": {"confirm": {"message": "Publish this Lesson?", "fields": fields, "required": ["confirm"]}},
            "request_state": "req-1",
        })
    }

    fn confirm(title: &str) -> Value {
        json!({"confirm": {"type": "boolean", "title": title}})
    }

    /// The result texts every export is run on.
    fn texts() -> Vec<String> {
        let every = result_with(json!({
            "confirm": {"type": "boolean", "title": "Publish", "default": false},
            "count": {"type": "integer", "title": "How many", "minimum": 1, "maximum": MAX_FORM_INTEGER},
            "note": {"type": "string", "title": "Note", "max_length": 80},
            "audience": {"type": "choice", "title": "Audience", "options": [
                {"value": "public", "title": "Everyone"}, {"value": "owner", "title": "Only me"}
            ], "default": "owner"},
        }));
        let form = json!({"message": "m", "fields": confirm("T")});
        let requests = (0..=MAX_INPUT_REQUESTS)
            .map(|i| (format!("k{i}"), form.clone()))
            .collect::<serde_json::Map<_, _>>();
        vec![
            every.to_string(),
            result_with(confirm("see www.example.com")).to_string(),
            result_with(confirm("bad\u{202E}text")).to_string(),
            result_with(json!({"confirm": {"type": "integer", "title": "N", "maximum": MAX_FORM_INTEGER + 1}})).to_string(),
            json!({"kind": "ok", "content": [{"type": "text", "text": "hi"}]}).to_string(),
            json!({"kind": "input_required", "requests": {"a": form}, "request_state": "bad state"}).to_string(),
            json!({"kind": "input_required", "requests": requests, "request_state": "s"}).to_string(),
            "{".to_owned(),
            // A repeated field name: malformed, never last-wins.
            r#"{"kind":"input_required","request_state":"s","requests":{"c":{"message":"m","fields":{"a":{"type":"boolean","title":"see www.x.y"},"a":{"type":"boolean","title":"Ok"}}}}}"#.to_owned(),
            // `.`, `-`, `+` continue a word; `_` and `(` don't.
            result_with(confirm("a.www.b x-mailto:y a+tel:1")).to_string(),
            result_with(confirm("_www.b")).to_string(),
            result_with(confirm("(data:x")).to_string(),
            // No fields: a plain yes or no (FUG-0018).
            json!({"kind": "input_required", "requests": {"confirm": {"message": "Publish this Post?", "fields": {}}}, "request_state": "s"}).to_string(),
        ]
    }

    fn retry_cases() -> Vec<Value> {
        let cases: Vec<(&str, String)> = vec![
            ("req-1", json!({"confirm": {"action": "accept", "content": {"confirm": true, "Bad": 1, "n": 3.0}}, "x": {"role": "a"}}).to_string()),
            ("req-1", json!({"confirm": {"action": "decline"}}).to_string()),
            ("req-1", "[]".to_owned()),
            ("req-1", "{".to_owned()),
            ("bad state", "{}".to_owned()),
        ];
        cases
            .into_iter()
            .map(|(s, t)| json!({"request_state": s, "responses": t, "out": envelope(read_retry(s, &t))}))
            .collect()
    }

    fn answer_cases() -> Vec<Value> {
        let form = json!({
            "message": "Publish this Lesson?",
            "fields": {
                "confirm": {"type": "boolean", "title": "Publish"},
                "audience": {"type": "choice", "title": "Audience", "options": [
                    {"value": "public", "title": "Everyone"}, {"value": "owner", "title": "Only me"}
                ]},
                "note": {"type": "string", "title": "Note", "max_length": 10},
                "count": {"type": "integer", "title": "N", "minimum": 1, "maximum": 5}
            },
            "required": ["confirm"]
        })
        .to_string();
        let responses = [
            json!({"action": "accept", "content": {"confirm": true, "audience": "owner", "note": "hi", "count": 2, "extra": 1}}),
            json!({"action": "accept", "content": {"confirm": false}}),
            json!({"action": "accept"}),
            json!({"action": "accept", "content": {"confirm": true, "count": 3.0}}),
            json!({"action": "accept", "content": {"confirm": true, "audience": "all"}}),
            json!({"action": "decline"}),
            json!({"action": "cancel", "content": {"confirm": true}}),
            json!({"action": "maybe"}),
        ];
        let mut out: Vec<Value> = responses
            .iter()
            .map(|r| {
                let t = r.to_string();
                let a = FormRequest::from_json(&form)
                    .and_then(|f| ElicitResponse::from_json(&t).map(|r| check_answers(&f, &r)));
                json!({"form": form, "response": t, "out": envelope(a)})
            })
            .collect();
        let bad_form =
            json!({"message": "see www.x.y", "fields": {"a": {"type": "boolean", "title": "A"}}})
                .to_string();
        let t = json!({"action": "decline"}).to_string();
        let a = FormRequest::from_json(&bad_form)
            .and_then(|f| ElicitResponse::from_json(&t).map(|r| check_answers(&f, &r)));
        out.push(json!({"form": bad_form, "response": t, "out": envelope(a)}));
        // No fields: only an accept with nothing in it is a yes (FUG-0018).
        let bare = json!({"message": "Publish this Post?", "fields": {}}).to_string();
        for r in [
            json!({"action": "accept"}),
            json!({"action": "accept", "content": {}}),
            json!({"action": "accept", "content": {"confirm": true}}),
            json!({"action": "accept", "content": {"Publish": false}}),
            json!({"action": "decline"}),
        ] {
            let t = r.to_string();
            let a = FormRequest::from_json(&bare)
                .and_then(|f| ElicitResponse::from_json(&t).map(|r| check_answers(&f, &r)));
            out.push(json!({"form": bare, "response": t, "out": envelope(a)}));
        }
        out
    }

    fn declared_cases() -> Vec<Value> {
        let caps =
            |e: Value| json!({"io.modelcontextprotocol/clientCapabilities": {"elicitation": e}});
        [
            caps(json!({})),
            caps(json!({"form": {}})),
            caps(json!({"form": {}, "url": {}})),
            caps(json!({"url": {}})),
            caps(json!(true)),
            json!({}),
        ]
        .into_iter()
        .map(|m| json!({"meta": m, "out": envelope::<bool>(Ok(form_elicitation_declared(&m)))}))
        .collect()
    }

    fn fixtures() -> String {
        let check: Vec<Value> = texts()
            .into_iter()
            .map(
                |t| json!({"result": t, "out": envelope(ToolResult::input_required_from_json(&t))}),
            )
            .collect();
        let render: Vec<Value> = texts()
            .into_iter()
            .map(|t| {
                let out = envelope(
                    ToolResult::input_required_from_json(&t).map(|i| mcp_input_required(&i)),
                );
                json!({"result": t, "out": out})
            })
            .collect();
        let v = json!({
            "check_input_required": check,
            "mcp_input_required": render,
            "read_retry": retry_cases(),
            "check_answers": answer_cases(),
            "form_elicitation_declared": declared_cases(),
        });
        let mut text = serde_json::to_string_pretty(&v).unwrap();
        text.push('\n');
        text
    }

    fn path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../edge/packages/counterpoint/test/fixtures/elicitation_parity.json")
    }

    #[test]
    fn the_committed_elicitation_parity_fixtures_match_what_counterpoint_answers() {
        let built = fixtures();
        let write = std::env::var("COUNTERPOINT_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let committed = fs::read_to_string(path()).ok();
        if committed.as_deref() == Some(built.as_str()) {
            return;
        }
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            fs::create_dir_all(path().parent().unwrap()).unwrap();
            fs::write(path(), &built).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!(
            "{} differs from what Counterpoint answers; to refresh: {REFRESH}",
            path().display()
        );
    }

    #[test]
    fn the_cases_cover_each_answer() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        let cases = v["check_input_required"].as_array().unwrap();
        assert!(cases.iter().any(|c| c["out"]["ok"] == json!(true)));
        for why in [
            "link",
            "control_character",
            "integer_bounds",
            "request_count",
            "bad_request_state",
        ] {
            assert!(
                cases
                    .iter()
                    .any(|c| c["out"]["error"]["detail"]["why"] == json!(why)),
                "{why}"
            );
        }
        // Too large is pinned in the TS suite's own test (a 32 KiB case
        // would swamp this file).
        for t in ["NotInputRequired", "MalformedToolResult"] {
            assert!(
                cases.iter().any(|c| c["out"]["error"]["type"] == json!(t)),
                "{t}"
            );
        }
        let rendered = v["mcp_input_required"].as_array().unwrap();
        assert!(
            rendered
                .iter()
                .any(|c| c["out"]["value"]["resultType"] == json!("input_required"))
        );
    }
}
