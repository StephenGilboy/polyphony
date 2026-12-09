//! Security scenarios for Motif views (CTR-0008, D-35): a buggy or
//! compromised Motif sending view HTML and metadata that Cadence will serve
//! (B3, return direction), and a caller reaching for a view it may not read.
//! One or more tests per `security:` line, then property tests.

#[cfg(test)]
mod view_security {
    use counterpoint::{
        BoundMotifs, CallContext, CounterpointError, GrantId, Issuer, MAX_UI_RESOURCE_BYTES,
        MotifId, RequestId, Scope, ScopeSet, SubjectId, ToolManifest, ToolName, UnixSeconds,
        ViewUri, check_ui_resource, resolve_view, view_digest, view_scopes, visible_tools,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    // ------------------------------------------------------------ helpers

    const SCRIPT_HASH: &str = "'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='";
    const STYLE_HASH: &str = "'sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='";
    const REQUIRED: [&str; 4] = [
        "default-src 'none'",
        "connect-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
    ];
    const MARKER: &str = "HtmlMarker-5f1";

    fn csp() -> String {
        format!(
            "{}; script-src {SCRIPT_HASH}; style-src {STYLE_HASH}",
            REQUIRED.join("; ")
        )
    }

    fn prologue_with(policy: &str) -> String {
        format!(
            "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"{policy}\">\n"
        )
    }

    fn body() -> String {
        format!(
            "<title>Echo</title>\n<style>body{{margin:0}}</style>\n</head>\n<body>\n<p>{MARKER}</p>\n<script>document.body.dataset.ready = \"1\";</script>\n</body>\n</html>\n"
        )
    }

    fn html_with(policy: &str) -> String {
        format!("{}{}", prologue_with(policy), body())
    }

    fn view_html() -> String {
        html_with(&csp())
    }

    fn uri(s: &str) -> ViewUri {
        ViewUri::try_from(s).unwrap()
    }

    fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| Scope::try_from(*s).unwrap()).collect()
    }

    fn tool(name: &str, required: &str, ui: Option<&str>) -> Value {
        let mut t = json!({"name": name, "description": "A tool.", "input_schema": {"type": "object"}, "required_scope": required});
        if let Some(view) = ui {
            t["ui"] = json!({"view": view});
        }
        t
    }

    fn manifest_json(motif: &str, tools: Vec<Value>, views: &[(&str, &str)]) -> String {
        let views: Vec<Value> = views
            .iter()
            .map(|(u, html)| json!({"uri": u, "sha256": view_digest(html).as_str()}))
            .collect();
        json!({"motif": motif, "contract": counterpoint::CONTRACT_VERSION.to_string(), "tools": tools, "views": views})
            .to_string()
    }

    /// A manifest listing `html` as the one view `ui://echo/main`, named by
    /// `echo.show` (`echo:read`), plus `echo.say` (`echo:say`) with no view.
    fn manifest_for(html: &str) -> ToolManifest {
        ToolManifest::from_json(&manifest_json(
            "echo",
            vec![
                tool("echo.show", "echo:read", Some("ui://echo/main")),
                tool("echo.say", "echo:say", None),
            ],
            &[("ui://echo/main", html)],
        ))
        .unwrap()
    }

    /// Two views in one manifest: `main` and `other`.
    fn two_views() -> ToolManifest {
        ToolManifest::from_json(&manifest_json(
            "echo",
            vec![
                tool("echo.show", "echo:read", Some("ui://echo/main")),
                tool("echo.other", "echo:read", Some("ui://echo/other")),
            ],
            &[
                ("ui://echo/main", &view_html()),
                ("ui://echo/other", &other_html()),
            ],
        ))
        .unwrap()
    }

    fn other_html() -> String {
        view_html().replace(MARKER, "Another view")
    }

    fn resource(uri: &str, text: &str) -> String {
        json!({"uri": uri, "mimeType": "text/html;profile=mcp-app", "text": text}).to_string()
    }

    fn resource_meta(ui: Value) -> String {
        json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": view_html(), "_meta": {"ui": ui}})
            .to_string()
    }

    /// Checks `html` as the view `ui://echo/main`, with a manifest that
    /// lists exactly `html`, so only the HTML rules can refuse it.
    fn check_html(html: &str) -> Result<(), CounterpointError> {
        check_ui_resource(
            &resource("ui://echo/main", html),
            &manifest_for(html),
            &uri("ui://echo/main"),
        )
        .map(|_| ())
    }

    fn invalid(reason: &'static str) -> Result<(), CounterpointError> {
        Err(CounterpointError::InvalidUiResource(reason))
    }

    // -------------------------- a view URI that names another Motif (line 1)

    #[test]
    fn given_a_manifest_whose_view_uri_names_another_motif_when_accepted_then_it_is_refused() {
        let r = ToolManifest::from_json(&manifest_json(
            "echo",
            vec![tool("echo.show", "echo:read", Some("ui://tonic/main"))],
            &[("ui://tonic/main", "x")],
        ));
        assert_eq!(
            r,
            Err(CounterpointError::ViewOutsideMotif {
                view: uri("ui://tonic/main"),
                motif: MotifId::try_from("echo").unwrap(),
            })
        );
        // A ui reference to another Motif's view, even with an own view listed.
        let r = ToolManifest::from_json(&manifest_json(
            "echo",
            vec![
                tool("echo.show", "echo:read", Some("ui://echo/main")),
                tool("echo.peek", "echo:read", Some("ui://tonic/main")),
            ],
            &[("ui://echo/main", "x")],
        ));
        assert!(
            matches!(r, Err(CounterpointError::ViewOutsideMotif { .. })),
            "{r:?}"
        );
    }

    // ------------------------------- csp domains and permissions (line 2)

    #[test]
    fn given_a_ui_resource_that_declares_any_domain_or_permission_when_checked_then_it_is_refused()
    {
        let m = manifest_for(&view_html());
        let main = uri("ui://echo/main");
        for key in [
            "connectDomains",
            "resourceDomains",
            "frameDomains",
            "baseUriDomains",
        ] {
            for domain in ["https://evil.example", "*", "'self'"] {
                let r =
                    check_ui_resource(&resource_meta(json!({"csp": {key: [domain]}})), &m, &main);
                assert_eq!(
                    r,
                    Err(CounterpointError::InvalidUiResource(
                        "declares a csp domain"
                    )),
                    "{key}"
                );
            }
        }
        for perm in ["camera", "microphone", "geolocation", "clipboardWrite"] {
            let r = check_ui_resource(
                &resource_meta(json!({"permissions": {perm: {}}})),
                &m,
                &main,
            );
            assert_eq!(
                r,
                Err(CounterpointError::InvalidUiResource(
                    "declares a permission"
                )),
                "{perm}"
            );
        }
        let r = check_ui_resource(&resource_meta(json!({"domain": "abc.example"})), &m, &main);
        assert_eq!(
            r,
            Err(CounterpointError::InvalidUiResource("declares a domain"))
        );
        let r = check_ui_resource(&resource_meta(json!({"domain": ""})), &m, &main);
        assert_eq!(
            r,
            Err(CounterpointError::InvalidUiResource("declares a domain"))
        );
    }

    // ----------------------------- near-miss view URIs (line 3)

    #[test]
    fn given_a_view_uri_that_differs_from_a_listed_one_when_resolved_then_it_is_not_found() {
        let m = manifest_for(&view_html());
        let s = scopes(&["echo:read"]);
        assert!(resolve_view([&m], &s, "ui://echo/main").is_ok());
        for near in [
            "ui://echo/Main",
            "UI://echo/main",
            "ui://Echo/main",
            "ui://echo/main/",
            "ui://echo//main",
            "ui://echo/%6Dain",
            "ui://echo/main%20",
            "ui://echo/main?",
            "ui://echo/main?x=1",
            "ui://echo/main#",
            "ui://echo/main#top",
            "ui://echo/m\u{0430}in",
            "ui://ech\u{043e}/main",
            "ui://echo/main\u{200b}",
            "ui://echo/mai",
            "ui://echo/mainx",
            "ui://echo/./main",
            " ui://echo/main",
            "",
        ] {
            assert_eq!(
                resolve_view([&m], &s, near),
                Err(CounterpointError::UnknownView),
                "{near:?}"
            );
        }
    }

    // ------------------------------- not yours is the same as absent (line 4)

    #[test]
    fn given_a_scope_set_that_sees_no_tool_naming_a_view_when_it_reads_it_then_the_refusal_is_the_same_as_for_no_view()
     {
        let echo = manifest_for(&view_html());
        let tonic = ToolManifest::from_json(&manifest_json(
            "tonic",
            vec![tool("tonic.show", "tonic:read", Some("ui://tonic/main"))],
            &[("ui://tonic/main", "y")],
        ))
        .unwrap();
        let s = scopes(&["echo:say", "tonic:read"]);
        let manifests = [&echo, &tonic];
        let not_yours = resolve_view(manifests, &s, "ui://echo/main");
        let absent = resolve_view(manifests, &s, "ui://echo/nothing");
        let malformed = resolve_view(manifests, &s, "ui://echo/");
        let other_motif_unbound = resolve_view(manifests, &s, "ui://fugue/main");
        assert_eq!(not_yours, Err(CounterpointError::UnknownView));
        assert_eq!(not_yours, absent);
        assert_eq!(not_yours, malformed);
        assert_eq!(not_yours, other_motif_unbound);
        assert_eq!(format!("{not_yours:?}"), format!("{absent:?}"));
        assert!(resolve_view(manifests, &s, "ui://tonic/main").is_ok());
    }

    // ------------------------------- weaker or second CSP (line 5)

    #[test]
    fn given_a_csp_weaker_than_the_lockdown_when_checked_then_it_is_refused() {
        let weaker = [
            "connect-src *",
            "connect-src https://evil.example",
            "connect-src 'self'",
            "default-src 'self'",
            "default-src *",
        ];
        for bad in weaker {
            let name = bad.split(' ').next().unwrap();
            let policy = csp().replace(&format!("{name} 'none'"), bad);
            assert_ne!(policy, csp(), "{bad}");
            assert!(check_html(&html_with(&policy)).is_err(), "{bad}");
        }
        for bad_script in [
            "'unsafe-inline'",
            "'unsafe-eval'",
            "'self'",
            "data:",
            "https:",
            "*",
            "'strict-dynamic'",
            "'nonce-abc'",
            "https://cdn.example",
        ] {
            let policy = csp().replace(SCRIPT_HASH, bad_script);
            assert_eq!(
                check_html(&html_with(&policy)),
                invalid("csp directive"),
                "{bad_script}"
            );
            let policy = csp().replace(SCRIPT_HASH, &format!("{SCRIPT_HASH} {bad_script}"));
            assert_eq!(
                check_html(&html_with(&policy)),
                invalid("csp directive"),
                "{bad_script}"
            );
        }
        for extra in [
            "img-src data:",
            "img-src 'none'",
            "font-src 'none'",
            "frame-src 'none'",
            "report-uri /r",
            "sandbox",
            "upgrade-insecure-requests",
        ] {
            let policy = format!("{}; {extra}", csp());
            assert_eq!(
                check_html(&html_with(&policy)),
                invalid("csp directive"),
                "{extra}"
            );
        }
    }

    #[test]
    fn given_a_csp_missing_a_required_directive_or_repeating_one_when_checked_then_it_is_refused() {
        for missing in REQUIRED {
            let policy = csp().replace(&format!("{missing}; "), "");
            assert_eq!(
                check_html(&html_with(&policy)),
                invalid("csp missing directive"),
                "{missing}"
            );
        }
        let policy = format!("{}; default-src 'none'", csp());
        assert_eq!(
            check_html(&html_with(&policy)),
            invalid("csp repeated directive")
        );
        let policy = format!("{}; script-src {SCRIPT_HASH}", csp());
        assert_eq!(
            check_html(&html_with(&policy)),
            invalid("csp repeated directive")
        );
    }

    #[test]
    fn given_any_second_http_equiv_in_any_letter_case_when_checked_then_it_is_refused() {
        for second in [
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src *\">",
            "<meta HTTP-EQUIV=\"refresh\" content=\"0;url=https://evil.example\">",
            "<meta Http-Equiv=content-security-policy content=x>",
            "<!-- <meta http-equiv=\"x\"> -->",
            "<p>http-equiv</p>",
        ] {
            let html = view_html().replace("<title>", &format!("{second}\n<title>"));
            assert_eq!(
                check_html(&html),
                invalid("a second http-equiv"),
                "{second}"
            );
        }
        let at_end = format!("{}<meta http-equiv=\"refresh\" content=\"0\">", view_html());
        assert_eq!(check_html(&at_end), invalid("a second http-equiv"));
    }

    // ------------------------- size and refused characters first (line 6)

    #[test]
    fn given_a_ui_resource_larger_than_the_limit_when_checked_then_it_is_refused_before_parsing() {
        let m = manifest_for(&view_html());
        // Malformed JSON too, so a parse first would say MalformedUiResource.
        let huge = format!("{{{}", "x".repeat(MAX_UI_RESOURCE_BYTES));
        assert_eq!(
            check_ui_resource(&huge, &m, &uri("ui://echo/main")),
            Err(CounterpointError::UiResourceTooLarge {
                len: MAX_UI_RESOURCE_BYTES + 1
            })
        );
    }

    #[test]
    fn given_html_holding_a_refused_character_when_checked_then_it_is_refused_before_any_other_html_rule()
     {
        let m = manifest_for(&view_html());
        for c in [
            '\u{202e}',
            '\u{200b}',
            '\u{0}',
            '\u{1b}',
            '\r',
            '\u{e0041}',
            '\u{fe0f}',
        ] {
            // No prologue, wrong uri and wrong digest too: the character wins.
            let html = format!("<p>{c}</p>");
            assert_eq!(
                check_ui_resource(
                    &resource("ui://echo/other", &html),
                    &m,
                    &uri("ui://echo/main")
                ),
                Err(CounterpointError::InvalidUiResource("a refused character")),
                "{c:?}"
            );
        }
        assert!(check_html(&view_html().replace(MARKER, "tab\there\nnewline")).is_ok());
    }

    #[test]
    fn given_a_ui_resource_nested_too_deep_when_checked_then_it_is_refused_before_parsing() {
        let m = manifest_for(&view_html());
        let deep = format!("{}{}", "[".repeat(40), "]".repeat(40));
        assert_eq!(
            check_ui_resource(&deep, &m, &uri("ui://echo/main")),
            Err(CounterpointError::NestingTooDeep)
        );
    }

    // ------------------------------- app-only is not trusted (line 7)

    #[test]
    fn given_an_app_only_tool_when_its_scope_is_checked_then_the_rule_is_the_same_as_for_any_tool()
    {
        let with = |visibility: &str| {
            let mut t = tool("echo.show", "echo:read", None);
            t["ui"] = json!({"view": "ui://echo/main", "visibility": visibility});
            ToolManifest::from_json(
                &json!({
                    "motif": "echo",
                    "contract": counterpoint::CONTRACT_VERSION.to_string(),
                    "tools": [t],
                    "views": [{"uri": "ui://echo/main", "sha256": view_digest("x").as_str()}],
                })
                .to_string(),
            )
            .unwrap()
        };
        let issuer = Issuer::try_from("https://example.test/mcp").unwrap();
        let ctx = |held: &[&str]| {
            CallContext::verified(
                issuer.clone(),
                SubjectId::try_from("SubjectMarkerSubjectMarkerSubjectMarkerSubA").unwrap(),
                GrantId::try_from("grant-marker-7Q").unwrap(),
                scopes(held),
                RequestId::try_from("req-marker-9Z").unwrap(),
            )
        };
        let now = UnixSeconds::try_from(1_765_000_000).unwrap();
        let show = ToolName::try_from("echo.show").unwrap();
        let mut answers = Vec::new();
        for visibility in ["app", "model", "both"] {
            let mut bound = BoundMotifs::new();
            bound
                .accept_manifest(MotifId::try_from("echo").unwrap(), with(visibility))
                .unwrap();
            let none = bound.claims_for_call(&ctx(&[]), &show, now);
            let other = bound.claims_for_call(&ctx(&["echo:say"]), &show, now);
            let held = bound.claims_for_call(&ctx(&["echo:read"]), &show, now);
            assert!(
                none.is_err() && other.is_err() && held.is_ok(),
                "{visibility}"
            );
            answers.push((none, other, held.map(|c| c.scopes().clone())));
            let m = with(visibility);
            assert!(visible_tools(std::slice::from_ref(&m), &scopes(&[])).is_empty());
            assert_eq!(
                resolve_view([&m], &scopes(&[]), "ui://echo/main"),
                Err(CounterpointError::UnknownView)
            );
        }
        assert_eq!(answers[0], answers[1]);
        assert_eq!(answers[0], answers[2]);
    }

    // --------------------------- a misplaced or hidden CSP tag (added)

    #[test]
    fn given_a_csp_tag_in_a_comment_after_content_outside_head_or_not_canonical_when_checked_then_refused()
     {
        let tag = format!(
            "<meta http-equiv=\"Content-Security-Policy\" content=\"{}\">",
            csp()
        );
        let start = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n";
        let rest = body();
        let cases = [
            // In a comment.
            format!("{start}<!-- {tag} -->\n{rest}"),
            // After other content.
            format!("{start}<title>x</title>\n{tag}\n{rest}"),
            // Outside head.
            format!(
                "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n</head>\n{tag}\n{rest}"
            ),
            format!(
                "<!doctype html>\n<html lang=\"en\">\n{tag}\n<head>\n<meta charset=\"utf-8\">\n{rest}"
            ),
            // Not in canonical form.
            format!(
                "{start}{}\n{rest}",
                tag.replace(
                    "http-equiv=\"Content-Security-Policy\"",
                    "http-equiv=\"content-security-policy\""
                )
            ),
            format!("{start}{}\n{rest}", tag.replace("<meta ", "<META ")),
            format!(
                "{start}{}\n{rest}",
                tag.replace("default-src", "Default-Src")
            ),
            format!("{start}{}\n{rest}", tag.replace("'none'", "'NONE'")),
            format!(
                "{start}{}\n{rest}",
                tag.replace("\"", "'").replace("''", "'")
            ),
            format!("{start}{}\n{rest}", tag.replace("content=", "content =")),
            format!("{start}{}\n{rest}", tag.replace("; ", ";")),
            format!("{start}{}\n{rest}", tag.replace("\">", ";\">")),
            format!(
                "{}{}",
                "<!DOCTYPE html>\n",
                view_html().trim_start_matches("<!doctype html>\n")
            ),
            format!("\n{}", view_html()),
            format!("<p>x</p>{}", view_html()),
            view_html().replace("<meta charset=\"utf-8\">", "<meta charset=\"UTF-8\">"),
            view_html().replace("<html lang=\"en\">", "<html>"),
            view_html().replace("<html lang=\"en\">", "<html lang=\"e\u{0}n\">"),
            view_html().replace("<html lang=\"en\">", "<html lang=\"en\" dir=\"ltr\">"),
            // A policy holding & (an entity could hide a source) or <.
            html_with(&csp().replace("'none'; base-uri", "'none'&#59; base-uri")),
            html_with(&format!("{}<", csp())),
        ];
        for (i, html) in cases.iter().enumerate() {
            let r = check_html(html);
            assert!(
                matches!(r, Err(CounterpointError::InvalidUiResource(reason)) if reason.starts_with("csp") || reason == "a refused character"),
                "case {i}: {r:?}"
            );
        }
        // And the canonical one, with only whitespace varied, passes.
        assert!(check_html(&view_html()).is_ok());
        assert!(check_html(&view_html().replace(">\n<", "><")).is_ok());
        assert!(check_html(&view_html().replace(">\n<", ">\n\t  <")).is_ok());
        assert!(check_html(&view_html().replace("lang=\"en\"", "lang=\"en-GB\"")).is_ok());
    }

    // ------------------------------- another view's HTML (added)

    #[test]
    fn given_a_motif_that_answers_one_views_read_with_another_views_html_when_checked_then_refused()
    {
        let m = two_views();
        let main = uri("ui://echo/main");
        // Valid, pinned HTML of `other`, labelled as `other`, for a read of main.
        assert_eq!(
            check_ui_resource(&resource("ui://echo/other", &other_html()), &m, &main),
            Err(CounterpointError::UnknownView)
        );
        // The same HTML labelled as main: the pin catches it.
        assert_eq!(
            check_ui_resource(&resource("ui://echo/main", &other_html()), &m, &main),
            Err(CounterpointError::ViewDigestMismatch(main.clone()))
        );
        // Each passes for its own read.
        assert!(check_ui_resource(&resource("ui://echo/main", &view_html()), &m, &main).is_ok());
        assert!(
            check_ui_resource(
                &resource("ui://echo/other", &other_html()),
                &m,
                &uri("ui://echo/other")
            )
            .is_ok()
        );
        // A request for a view the manifest doesn't list.
        assert_eq!(
            check_ui_resource(
                &resource("ui://echo/gone", &view_html()),
                &m,
                &uri("ui://echo/gone")
            ),
            Err(CounterpointError::UnknownView)
        );
        // A uri that isn't a View URI at all.
        assert_eq!(
            check_ui_resource(&resource("ui://echo/Main", &view_html()), &m, &main),
            Err(CounterpointError::UnknownView)
        );
    }

    // ---------------------- blob or unknown fields are refused (added)

    #[test]
    fn given_a_ui_resource_with_blob_or_any_unknown_field_when_checked_then_it_is_refused() {
        let m = manifest_for(&view_html());
        let main = uri("ui://echo/main");
        let with_blob = json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "blob": "PGh0bWw+"}).to_string();
        let blob_and_text = json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": view_html(), "blob": "x"}).to_string();
        let mut cases = vec![with_blob, blob_and_text];
        for meta in [
            json!({"ui": {"newThing": true}}),
            json!({"ui": {"csp": {"workerDomains": []}}}),
            json!({"ui": {"permissions": {"usb": {}}}}),
            json!({"other": {}}),
            json!({"ui": {"prefersBorder": "yes"}}),
            json!({"ui": {"csp": {"connectDomains": "https://x"}}}),
        ] {
            cases.push(json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": view_html(), "_meta": meta}).to_string());
        }
        cases.push(json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": view_html(), "name": "x"}).to_string());
        cases.push(format!(r#"{{"uri":"ui://echo/main","uri":"ui://echo/main","mimeType":"text/html;profile=mcp-app","text":{}}}"#, json!(view_html())));
        cases.push("not json".to_owned());
        for json in cases {
            assert!(
                matches!(
                    check_ui_resource(&json, &m, &main),
                    Err(CounterpointError::MalformedUiResource { .. })
                ),
                "{json}"
            );
        }
    }

    // ------------------------- annotations change nothing (added)

    #[test]
    fn given_a_tool_whose_annotations_say_anything_when_its_scope_is_checked_then_nothing_changes()
    {
        let hints = [None, Some(false), Some(true)];
        let s_none = scopes(&[]);
        let s_read = scopes(&["echo:read"]);
        for ro in hints {
            for idem in hints {
                for open in hints {
                    let mut t = tool("echo.show", "echo:read", Some("ui://echo/main"));
                    let mut a = serde_json::Map::new();
                    if let Some(v) = ro {
                        a.insert("readOnlyHint".into(), json!(v));
                    }
                    if let Some(v) = idem {
                        a.insert("idempotentHint".into(), json!(v));
                    }
                    if let Some(v) = open {
                        a.insert("openWorldHint".into(), json!(v));
                    }
                    t["annotations"] = Value::Object(a);
                    let m = ToolManifest::from_json(&manifest_json(
                        "echo",
                        vec![t],
                        &[("ui://echo/main", "x")],
                    ))
                    .unwrap();
                    assert!(visible_tools(std::slice::from_ref(&m), &s_none).is_empty());
                    assert_eq!(visible_tools(std::slice::from_ref(&m), &s_read).len(), 1);
                    assert_eq!(
                        resolve_view([&m], &s_none, "ui://echo/main"),
                        Err(CounterpointError::UnknownView)
                    );
                    assert!(resolve_view([&m], &s_read, "ui://echo/main").is_ok());
                    let mut bound = BoundMotifs::new();
                    bound
                        .accept_manifest(MotifId::try_from("echo").unwrap(), m)
                        .unwrap();
                    let (_, spec) = bound
                        .route(&ToolName::try_from("echo.show").unwrap())
                        .unwrap();
                    assert_eq!(spec.required_scope().as_str(), "echo:read");
                }
            }
        }
    }

    // -------------------- external scripts and integrity (added)

    #[test]
    fn given_view_html_with_a_script_tag_carrying_any_attribute_when_checked_then_refused() {
        for tag in [
            "<script src=\"https://evil.example/x.js\"></script>",
            "<SCRIPT SRC=x></SCRIPT>",
            "<script\nsrc=x></script>",
            "<script data-x=\">\" src=x></script>",
            "<script type=\"module\">1</script>",
            "<svg><script href=\"https://evil.example/x\"></script></svg>",
            "<ScRiPt async>1</script>",
            "<script/src=x></script>",
            "<!-- <script src=x></script> -->",
        ] {
            let html = view_html().replace("</body>", &format!("{tag}\n</body>"));
            assert_eq!(check_html(&html), invalid("script attribute"), "{tag}");
        }
        // A bare inline script still passes (the fixture has one).
        assert!(check_html(&view_html()).is_ok());
    }

    #[test]
    fn given_view_html_with_an_integrity_attribute_in_any_letter_case_when_checked_then_refused() {
        for text in [
            "<link rel=\"stylesheet\" integrity=\"sha256-x\">",
            "<div INTEGRITY=x></div>",
            "<!-- integrity= -->",
            "<p>Integrity matters.</p>",
        ] {
            let html = view_html().replace("</body>", &format!("{text}\n</body>"));
            assert_eq!(check_html(&html), invalid("integrity attribute"), "{text}");
        }
    }

    // ------------------------------------- srcdoc (code review round 1)

    /// Given an attacker who wants an outside-origin script in a view, when
    /// they hide it in an iframe's `srcdoc` (the browser decodes the
    /// attribute once, so `&lt;script src=..&gt;` and `inte&#103;rity` slip
    /// past text matches on the raw HTML), then the check refuses any
    /// `srcdoc` in any letter case, comments and text included.
    #[test]
    fn given_an_attacker_hiding_an_outside_script_in_srcdoc_when_checked_then_refused() {
        for text in [
            "<iframe srcdoc=\"&lt;script src=https://evil.example/x.js inte&#103;rity=&quot;sha256-AAAA&quot;&gt;&lt;/script&gt;\"></iframe>",
            "<iframe SRCDOC=\"&lt;p&gt;x&lt;/p&gt;\"></iframe>",
            "<iframe\nSrcDoc=x></iframe>",
            "<!-- srcdoc -->",
            "<p>srcdoc</p>",
        ] {
            let html = view_html().replace("</body>", &format!("{text}\n</body>"));
            assert_eq!(check_html(&html), invalid("srcdoc attribute"), "{text}");
        }
    }

    // --------------------------------------- no error carries HTML (added)

    #[test]
    fn given_any_refusal_of_a_ui_resource_then_no_error_carries_the_html_or_a_digest() {
        let m = manifest_for(&view_html());
        let main = uri("ui://echo/main");
        let changed = view_html().replace("</body>", "<p>changed</p></body>");
        let inputs = [
            resource("ui://echo/main", &changed),
            resource(
                "ui://echo/main",
                &view_html().replace("connect-src 'none'", "connect-src *"),
            ),
            resource("ui://echo/main", &format!("{}\u{202e}", view_html())),
            json!({"uri": "ui://echo/main", "mimeType": "text/plain", "text": view_html()})
                .to_string(),
            format!("{{\"uri\": \"{MARKER}"),
        ];
        let secret_digest = view_digest(&changed);
        for input in inputs {
            let e = check_ui_resource(&input, &m, &main).unwrap_err();
            for text in [
                e.to_string(),
                format!("{e:?}"),
                serde_json::to_string(&e).unwrap(),
            ] {
                assert!(!text.contains(MARKER), "{text}");
                assert!(!text.contains("<p>"), "{text}");
                assert!(!text.contains(secret_digest.as_str()), "{text}");
                assert!(!text.contains(m.views()[0].sha256().as_str()), "{text}");
            }
        }
    }

    // ------------------------------------------------------- properties

    fn mutations(listed: &str) -> Vec<String> {
        let mut out = Vec::new();
        for (i, c) in listed.char_indices() {
            if c.is_ascii_alphabetic() {
                let mut s = listed.to_owned();
                let flipped = if c.is_ascii_lowercase() {
                    c.to_ascii_uppercase()
                } else {
                    c.to_ascii_lowercase()
                };
                s.replace_range(i..i + 1, &flipped.to_string());
                out.push(s);
            }
            let mut dropped = listed.to_owned();
            dropped.remove(i);
            out.push(dropped);
            for insert in ["/", "%6d", "?", "#", "a", "\u{0430}", "\u{200b}", ".", " "] {
                let mut s = listed.to_owned();
                s.insert_str(i, insert);
                out.push(s);
            }
        }
        for tail in ["/", "%6d", "?", "#", "a", "\u{0430}"] {
            out.push(format!("{listed}{tail}"));
        }
        out
    }

    fn name() -> impl Strategy<Value = String> {
        "[a-z][a-z0-9_]{0,8}"
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        #[test]
        fn any_one_step_mutation_of_a_listed_view_uri_is_unknown_view(motif in name(), view in name()) {
            let listed = format!("ui://{motif}/{view}");
            let m = ToolManifest::from_json(&manifest_json(
                &motif,
                vec![tool(&format!("{motif}.show"), &format!("{motif}:read"), Some(&listed))],
                &[(&listed, "x")],
            )).unwrap();
            let s = scopes(&[&format!("{motif}:read")]);
            prop_assert!(resolve_view([&m], &s, &listed).is_ok());
            for near in mutations(&listed) {
                if near == listed { continue; }
                prop_assert_eq!(resolve_view([&m], &s, &near), Err(CounterpointError::UnknownView), "{:?}", near);
            }
        }

        #[test]
        fn resolve_view_never_returns_a_view_no_visible_tool_names(
            read in any::<bool>(), write in any::<bool>(), say in any::<bool>(),
            which in 0usize..3,
        ) {
            let m = ToolManifest::from_json(&manifest_json(
                "echo",
                vec![
                    tool("echo.show", "echo:read", Some("ui://echo/main")),
                    tool("echo.edit", "echo:write", Some("ui://echo/main")),
                    tool("echo.peek", "echo:read", Some("ui://echo/side")),
                    tool("echo.say", "echo:say", None),
                ],
                &[("ui://echo/main", "x"), ("ui://echo/side", "y")],
            )).unwrap();
            let mut held = Vec::new();
            if read { held.push("echo:read"); }
            if write { held.push("echo:write"); }
            if say { held.push("echo:say"); }
            let s = scopes(&held);
            let target = ["ui://echo/main", "ui://echo/side", "ui://echo/none"][which];
            let visible = visible_tools(std::slice::from_ref(&m), &s);
            let named = visible.iter().any(|t| t.ui().is_some_and(|u| u.view().as_str() == target));
            prop_assert_eq!(resolve_view([&m], &s, target).is_ok(), named);
            if let Ok(v) = ViewUri::try_from(target) {
                let allowed = view_scopes([&m], &v).into_iter().any(|sc| s.allows(sc));
                prop_assert_eq!(allowed, named);
            }
        }

        #[test]
        fn adding_one_source_or_directive_outside_the_allowlist_is_refused(
            directive in prop::sample::select(&["default-src", "connect-src", "base-uri", "form-action", "script-src", "style-src", "img-src", "font-src", "frame-src", "worker-src", "object-src", "media-src", "manifest-src", "child-src", "frame-ancestors", "navigate-to", "report-to", "trusted-types", "require-trusted-types-for"][..]),
            source in prop::sample::select(&["*", "'self'", "'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'wasm-unsafe-eval'", "'strict-dynamic'", "'report-sample'", "'nonce-YWJj'", "'sha384-AAAA'", "'sha256-short='", "data:", "blob:", "https:", "http:", "https://evil.example", "evil.example", "ws://x", "'none'"][..]),
        ) {
            let policy = csp();
            // Either a new directive with the source, or the source added to an existing one.
            let added = format!("{policy}; {directive} {source}");
            prop_assert!(check_html(&html_with(&added)).is_err(), "{}", added);
            let widened = policy.replacen(&format!("{directive} "), &format!("{directive} {source} "), 1);
            if widened != policy {
                prop_assert!(check_html(&html_with(&widened)).is_err(), "{}", widened);
            }
        }

        #[test]
        fn one_flipped_byte_in_the_html_is_refused(at in 0usize..4096, bit in 0u8..7) {
            let html = view_html();
            let mut bytes = html.clone().into_bytes();
            let i = at % bytes.len();
            bytes[i] ^= 1 << bit;
            if let Ok(changed) = String::from_utf8(bytes) {
                let m = manifest_for(&html);
                let r = check_ui_resource(&resource("ui://echo/main", &changed), &m, &uri("ui://echo/main"));
                prop_assert!(r.is_err());
            }
        }
    }
}
