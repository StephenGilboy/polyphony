//! CTR-0008 parity fixtures: each view export's cases (`checkUiResource`,
//! `resolveView`, `viewDigest`), each with the answer native Counterpoint
//! gives, as the JSON envelope the WASM wrapper answers with. Committed under
//! `edge/packages/counterpoint/test/fixtures/view_parity.json`; the TS suite
//! runs each case through its export and requires the same JSON.
//!
//! By default the test compares the built fixtures with the committed file
//! byte for byte. To refresh it, run
//!
//! ```text
//! COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test view_parity
//! ```
//!
//! which writes it and still fails if it changed anything; it is refused when
//! `CI` is set.

#[cfg(test)]
mod view_parity {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::{
        CONTRACT_VERSION, CounterpointError, ScopeSet, ToolManifest, ViewUri, check_ui_resource,
        resolve_view, view_digest,
    };
    use serde::Serialize;
    use serde_json::{Value, json};

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test view_parity";

    fn envelope<T: Serialize>(r: Result<T, CounterpointError>) -> Value {
        match r {
            Ok(v) => json!({"ok": true, "value": v}),
            Err(e) => json!({"ok": false, "error": e}),
        }
    }

    fn html(marker: &str) -> String {
        format!(
            "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='\">\n<title>Echo</title>\n</head>\n<body>\n<p>{marker}</p>\n<script>document.body.dataset.ready = \"1\";</script>\n</body>\n</html>\n"
        )
    }

    fn manifest(motif: &str, views: &[(&str, &str, &str, String)]) -> String {
        // (tool, required scope, view uri, html)
        let tools: Vec<Value> = views
            .iter()
            .map(|(name, scope, uri, _)| json!({"name": name, "description": "A tool.", "input_schema": {"type": "object"}, "required_scope": scope, "ui": {"view": uri}}))
            .collect();
        let mut listed: Vec<Value> = Vec::new();
        for (_, _, uri, html) in views {
            let v = json!({"uri": uri, "sha256": view_digest(html).as_str()});
            if !listed.contains(&v) {
                listed.push(v);
            }
        }
        json!({"motif": motif, "contract": CONTRACT_VERSION.to_string(), "tools": tools, "views": listed}).to_string()
    }

    fn echo() -> String {
        manifest(
            "echo",
            &[
                ("echo.show", "echo:read", "ui://echo/main", html("Main")),
                ("echo.edit", "echo:write", "ui://echo/main", html("Main")),
                ("echo.other", "echo:read", "ui://echo/other", html("Other")),
            ],
        )
    }

    fn resource(uri: &str, text: &str) -> Value {
        json!({"uri": uri, "mimeType": "text/html;profile=mcp-app", "text": text})
    }

    /// What the wrapper's `check_ui_resource` answers: the manifest, then
    /// the requested View URI, then the check.
    fn check(resource_json: &str, manifest_json: &str, requested: &str) -> Value {
        envelope((|| {
            let m = ToolManifest::from_json(manifest_json)?;
            let r = ViewUri::try_from(requested)?;
            check_ui_resource(resource_json, &m, &r)
        })())
    }

    fn check_cases() -> Vec<Value> {
        let m = echo();
        let rows: Vec<(String, String, &str)> = vec![
            (resource("ui://echo/main", &html("Main")).to_string(), m.clone(), "ui://echo/main"),
            (
                json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": html("Main"), "_meta": {"ui": {"prefersBorder": false, "csp": {"connectDomains": []}}}}).to_string(),
                m.clone(),
                "ui://echo/main",
            ),
            (resource("ui://echo/other", &html("Other")).to_string(), m.clone(), "ui://echo/main"),
            (resource("ui://echo/main", &html("Other")).to_string(), m.clone(), "ui://echo/main"),
            (resource("ui://echo/main", &html("Main").replace("connect-src 'none'", "connect-src *")).to_string(), m.clone(), "ui://echo/main"),
            (resource("ui://echo/main", &html("Main\u{202e}")).to_string(), m.clone(), "ui://echo/main"),
            (resource("ui://echo/main", &html("Main").replace("<script>", "<script src=x>")).to_string(), m.clone(), "ui://echo/main"),
            (resource("ui://echo/main", &html("Main").replace("<p>Main</p>", "<p>Main</p>\n<iframe srcdoc=\"&lt;script src=https://evil.example/x.js inte&#103;rity=&quot;sha256-AAAA&quot;&gt;&lt;/script&gt;\"></iframe>")).to_string(), m.clone(), "ui://echo/main"),
            (
                json!({"uri": "ui://echo/main", "mimeType": "text/html", "text": html("Main")}).to_string(),
                m.clone(),
                "ui://echo/main",
            ),
            (
                json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": html("Main"), "_meta": {"ui": {"permissions": {"camera": {}}}}}).to_string(),
                m.clone(),
                "ui://echo/main",
            ),
            (
                json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "blob": "eA=="}).to_string(),
                m.clone(),
                "ui://echo/main",
            ),
            (resource("ui://echo/main", &html("Main")).to_string(), m.clone(), "ui://echo/Main"),
            (resource("ui://echo/main", &html("Main")).to_string(), "{".to_owned(), "ui://echo/main"),
        ];
        rows.into_iter()
            .map(|(r, m, req)| json!({"resource": r, "manifest": m, "requested": req, "out": check(&r, &m, req)}))
            .collect()
    }

    fn resolve_cases() -> Vec<Value> {
        let manifests = vec![
            echo(),
            manifest(
                "tonic",
                &[("tonic.show", "tonic:read", "ui://tonic/main", html("Tonic"))],
            ),
        ];
        let rows = [
            ("echo:read", "ui://echo/main"),
            ("echo:write", "ui://echo/main"),
            ("echo:write", "ui://echo/other"),
            ("tonic:read", "ui://echo/main"),
            ("tonic:read", "ui://tonic/main"),
            ("echo:read", "ui://echo/Main"),
            ("echo:read", "ui://echo/main/"),
            ("echo:read", "ui://fugue/main"),
            ("", "ui://echo/main"),
            ("echo:read  tonic:read", "ui://echo/main"),
        ];
        rows.iter()
            .map(|(scopes, uri)| {
                let out = envelope((|| {
                    let s = ScopeSet::parse_oauth_string(scopes)?;
                    let parsed = manifests
                        .iter()
                        .map(|m| ToolManifest::from_json(m))
                        .collect::<Result<Vec<_>, _>>()?;
                    resolve_view(&parsed, &s, uri).cloned()
                })());
                json!({"manifests": manifests, "scopes": scopes, "uri": uri, "out": out})
            })
            .collect()
    }

    fn digest_cases() -> Vec<Value> {
        ["", "abc", "é\u{1f600}", &html("Main")]
            .iter()
            .map(|h| json!({"html": h, "out": envelope::<_>(Ok::<_, CounterpointError>(view_digest(h)))}))
            .collect()
    }

    fn fixtures() -> String {
        let v = json!({
            "check_ui_resource": check_cases(),
            "resolve_view": resolve_cases(),
            "view_digest": digest_cases(),
        });
        let mut text = serde_json::to_string_pretty(&v).unwrap();
        text.push('\n');
        text
    }

    fn path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../edge/packages/counterpoint/test/fixtures/view_parity.json")
    }

    #[test]
    fn the_committed_view_parity_fixtures_match_what_counterpoint_answers() {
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
    fn every_check_and_resolve_case_list_has_an_accepted_case_and_a_refusal() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        for name in ["check_ui_resource", "resolve_view"] {
            let cases = v[name].as_array().unwrap();
            assert!(
                cases.iter().any(|c| c["out"]["ok"] == json!(true)),
                "{name}"
            );
            assert!(
                cases.iter().any(|c| c["out"]["ok"] == json!(false)),
                "{name}"
            );
        }
    }
}
