//! CTR-0010 parity fixtures: the cases of `checkInputRequired` and
//! `mcpInputRequired`, each with the answer native Counterpoint gives, as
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
        CounterpointError, MAX_FORM_INTEGER, MAX_INPUT_REQUESTS, ToolResult, mcp_input_required,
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
        ]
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
        let v = json!({"check_input_required": check, "mcp_input_required": render});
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
