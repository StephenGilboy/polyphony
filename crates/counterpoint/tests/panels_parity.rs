//! CTR-0009 PR 1 parity fixtures: `checkPageBlocks`'s cases, each with the
//! answer native Counterpoint gives, as the JSON envelope the WASM wrapper
//! answers with. Committed under
//! `edge/packages/counterpoint/test/fixtures/panels_parity.json`; the TS
//! suite runs each case through its export and requires the same JSON.
//!
//! By default the test compares the built fixtures with the committed file
//! byte for byte. To refresh it, run
//!
//! ```text
//! COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test panels_parity
//! ```
//!
//! which writes it and still fails if it changed anything; it is refused when
//! `CI` is set.

#[cfg(test)]
mod panels_parity {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::{CounterpointError, PageBlocks, check_page_blocks};
    use serde::Serialize;
    use serde_json::{Value, json};

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test panels_parity";

    fn envelope<T: Serialize>(r: Result<T, CounterpointError>) -> Value {
        match r {
            Ok(v) => json!({"ok": true, "value": v}),
            Err(e) => json!({"ok": false, "error": e}),
        }
    }

    /// What the wrapper's `check_page_blocks` answers: the Blocks read from
    /// JSON, then checked.
    fn check(text: &str) -> Value {
        envelope(PageBlocks::from_json(text).and_then(|p| check_page_blocks(&p)))
    }

    fn panel(kind: &str, args: Value) -> Value {
        json!({"type": "panel", "kind": kind, "args": args})
    }

    fn check_cases() -> Vec<Value> {
        let own = json!({"type": "own"});
        let pages = [
            json!({"place": "home", "blocks": []}),
            json!({"place": "home", "blocks": [own, panel("site.mcp_url", json!({})), panel("tonic.profile", json!({})), panel("fugue.latest", json!({})), panel("site.chat", json!({}))]}),
            json!({"place": "path", "blocks": [own, panel("fugue.read", json!({"slug": "hello-world"}))]}),
            json!({"place": "home", "blocks": [own, panel("Tonic.profile", json!({}))]}),
            json!({"place": "home", "blocks": [panel("fugue.lаtest", json!({}))]}),
            json!({"place": "home", "blocks": [panel("fugue.latest", json!({"tool": "fugue.write"}))]}),
            json!({"place": "home", "blocks": [panel("fugue.read", json!({}))]}),
            json!({"place": "home", "blocks": [panel("fugue.read", json!({"slug": 1}))]}),
            json!({"place": "home", "blocks": [panel("fugue.read", json!({"slug": "a".repeat(65)}))]}),
            json!({"place": "home", "blocks": [panel("fugue.read", json!({"slug": "Hello"}))]}),
            json!({"place": "home", "blocks": [panel("fugue.latest", json!([]))]}),
            json!({"place": "home", "blocks": [{"type": "panel", "kind": "fugue.latest", "args": {}, "tool": "fugue.write"}]}),
            json!({"place": "nowhere", "blocks": []}),
            json!({"place": "home", "blocks": vec![own; 201]}),
        ];
        let mut texts: Vec<String> = pages.iter().map(Value::to_string).collect();
        texts.push("{".to_owned());
        texts.push(String::new());
        texts
            .into_iter()
            .map(|t| json!({"blocks": t, "out": check(&t)}))
            .collect()
    }

    fn fixtures() -> String {
        let v = json!({ "check_page_blocks": check_cases() });
        let mut text = serde_json::to_string_pretty(&v).unwrap();
        text.push('\n');
        text
    }

    fn path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../edge/packages/counterpoint/test/fixtures/panels_parity.json")
    }

    #[test]
    fn the_committed_panels_parity_fixtures_match_what_counterpoint_answers() {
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
    fn the_case_list_has_an_accepted_page_and_each_kind_of_refusal() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        let cases = v["check_page_blocks"].as_array().unwrap();
        assert!(cases.iter().any(|c| c["out"]["ok"] == json!(true)));
        for t in [
            "InvalidPanelBlock",
            "MalformedPageBlocks",
            "TooManyPageBlocks",
        ] {
            assert!(
                cases.iter().any(|c| c["out"]["error"]["type"] == json!(t)),
                "{t}"
            );
        }
    }
}
