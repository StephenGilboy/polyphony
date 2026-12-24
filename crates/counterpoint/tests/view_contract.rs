//! Behaviour of Motif views in the contract (CTR-0008, D-62, D-63): the `ui`
//! reference and Visibility on a Tool spec, the views a Tool manifest lists
//! with their View digests, the View URI, the UI resource check, who may read
//! a view, Tool annotations and the Contract version. One or more tests per
//! acceptance line; the security lines are in `view_security.rs`.

#[cfg(test)]
mod view_contract {
    use std::collections::BTreeSet;

    use counterpoint::{
        BoundMotifs, CONTRACT_VERSION, ContractVersion, CounterpointError, MAX_UI_RESOURCE_BYTES,
        ManifestDigest, MotifId, Scope, ScopeSet, Sha256Digest, ToolAnnotations, ToolManifest,
        ToolName, ToolSpec, ToolUi, UI_RESOURCE_MIME_TYPE, ViewSpec, ViewUri, Visibility,
        check_ui_resource, resolve_view, view_digest, view_scopes, visible_tools,
    };
    use serde_json::{Value, json};

    // ------------------------------------------------------------ helpers

    const SCRIPT_HASH: &str = "'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='";
    const STYLE_HASH: &str = "'sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='";

    fn csp() -> String {
        format!(
            "default-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; script-src {SCRIPT_HASH}; style-src {STYLE_HASH}"
        )
    }

    /// A view that meets every rule: the fixed prologue, then a hashed
    /// inline style and script.
    fn view_html() -> String {
        format!(
            "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"{}\">\n<title>Echo</title>\n<style>body{{margin:0}}</style>\n</head>\n<body>\n<p>Hello.</p>\n<script>document.body.dataset.ready = \"1\";</script>\n</body>\n</html>\n",
            csp()
        )
    }

    fn uri(s: &str) -> ViewUri {
        ViewUri::try_from(s).unwrap()
    }

    fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| Scope::try_from(*s).unwrap()).collect()
    }

    fn tool(name: &str, required: &str) -> Value {
        json!({"name": name, "description": "A tool.", "input_schema": {"type": "object"}, "required_scope": required})
    }

    fn tool_ui(name: &str, required: &str, ui: Value) -> Value {
        let mut t = tool(name, required);
        t["ui"] = ui;
        t
    }

    fn manifest_value(motif: &str, contract: &str, tools: Vec<Value>, views: Vec<Value>) -> Value {
        let mut m = json!({"motif": motif, "contract": contract, "tools": tools});
        if !views.is_empty() {
            m["views"] = Value::Array(views);
        }
        m
    }

    fn manifest(
        motif: &str,
        tools: Vec<Value>,
        views: Vec<Value>,
    ) -> Result<ToolManifest, CounterpointError> {
        let text = manifest_value(motif, &CONTRACT_VERSION.to_string(), tools, views).to_string();
        let from_json = ToolManifest::from_json(&text);
        let from_serde = serde_json::from_str::<ToolManifest>(&text).map_err(|e| e.to_string());
        match (&from_json, &from_serde) {
            (Ok(a), Ok(b)) => assert_eq!(a, b),
            // A shape error is serde's own message; every rule's refusal
            // starts with the same variant's text.
            (Err(CounterpointError::MalformedManifest { .. }), Err(_)) => {}
            (Err(e), Err(s)) => assert!(s.starts_with(&e.to_string()), "{s} vs {e}"),
            _ => panic!("from_json and serde disagree: {from_json:?} vs {from_serde:?}"),
        }
        from_json
    }

    fn view(uri: &str, html: &str) -> Value {
        json!({"uri": uri, "sha256": view_digest(html).as_str()})
    }

    /// Echo with one view, `ui://echo/main`, named by `echo.show` (needs
    /// `echo:read`) and `echo.edit` (needs `echo:write`), and a plain Tool.
    fn echo() -> ToolManifest {
        manifest(
            "echo",
            vec![
                tool_ui("echo.show", "echo:read", json!({"view": "ui://echo/main"})),
                tool_ui(
                    "echo.edit",
                    "echo:write",
                    json!({"view": "ui://echo/main", "visibility": "app"}),
                ),
                tool("echo.say", "echo:say"),
            ],
            vec![view("ui://echo/main", &view_html())],
        )
        .unwrap()
    }

    fn resource(uri: &str, text: &str) -> String {
        json!({"uri": uri, "mimeType": "text/html;profile=mcp-app", "text": text}).to_string()
    }

    // ------------------------------------------ the ui reference and Visibility

    #[test]
    fn given_a_tool_spec_with_a_ui_reference_and_no_visibility_when_read_then_visibility_is_both() {
        let m = echo();
        let ui = m.tools()[0].ui().unwrap();
        assert_eq!(ui.view(), &uri("ui://echo/main"));
        assert_eq!(ui.visibility(), Visibility::ModelAndApp);
        assert_eq!(m.tools()[1].ui().unwrap().visibility(), Visibility::App);
        assert_eq!(m.tools()[2].ui(), None);
    }

    #[test]
    fn given_each_visibility_on_the_wire_when_read_then_it_is_model_app_or_both() {
        for (wire, expected) in [
            ("model", Visibility::Model),
            ("app", Visibility::App),
            ("both", Visibility::ModelAndApp),
        ] {
            let m = manifest(
                "echo",
                vec![tool_ui(
                    "echo.show",
                    "echo:read",
                    json!({"view": "ui://echo/main", "visibility": wire}),
                )],
                vec![view("ui://echo/main", "x")],
            )
            .unwrap();
            assert_eq!(m.tools()[0].ui().unwrap().visibility(), expected);
            let back = serde_json::to_value(&m).unwrap();
            assert_eq!(
                back["tools"][0]["ui"],
                json!({"view": "ui://echo/main", "visibility": wire})
            );
        }
        for wire in ["Model", "APP", "", "none", "model app"] {
            assert!(
                matches!(
                    manifest(
                        "echo",
                        vec![tool_ui(
                            "echo.show",
                            "echo:read",
                            json!({"view": "ui://echo/main", "visibility": wire})
                        )],
                        vec![view("ui://echo/main", "x")],
                    ),
                    Err(CounterpointError::MalformedManifest { .. })
                ),
                "{wire}"
            );
        }
    }

    #[test]
    fn given_a_tool_spec_built_in_code_when_a_ui_reference_is_added_then_it_is_kept() {
        let spec = ToolSpec::new(
            ToolName::try_from("echo.show").unwrap(),
            "Show.".to_owned(),
            json!({"type": "object"}),
            Scope::try_from("echo:read").unwrap(),
        )
        .unwrap()
        .with_ui(ToolUi::new(uri("ui://echo/main"), Visibility::App));
        let m = ToolManifest::with_views(
            MotifId::try_from("echo").unwrap(),
            CONTRACT_VERSION,
            vec![spec],
            vec![ViewSpec::new(uri("ui://echo/main"), view_digest("x"))],
        )
        .unwrap();
        assert_eq!(m.tools()[0].ui().unwrap().visibility(), Visibility::App);
        assert_eq!(m.views()[0].sha256(), &view_digest("x"));
    }

    #[test]
    fn given_tools_whose_visibility_differs_when_listed_routed_or_given_claims_then_nothing_changes()
     {
        let with = |visibility: &str| {
            manifest(
                "echo",
                vec![
                    tool_ui(
                        "echo.show",
                        "echo:read",
                        json!({"view": "ui://echo/main", "visibility": visibility}),
                    ),
                    tool("echo.say", "echo:say"),
                ],
                vec![view("ui://echo/main", "x")],
            )
            .unwrap()
        };
        let names = |m: &ToolManifest, s: &ScopeSet| -> Vec<String> {
            visible_tools(std::slice::from_ref(m), s)
                .iter()
                .map(|t| t.name().to_string())
                .collect()
        };
        for s in [
            scopes(&[]),
            scopes(&["echo:read"]),
            scopes(&["echo:say"]),
            scopes(&["echo:read", "echo:say"]),
        ] {
            let base = names(&with("both"), &s);
            assert_eq!(names(&with("model"), &s), base);
            assert_eq!(names(&with("app"), &s), base);
        }
        for visibility in ["model", "app", "both"] {
            let mut bound = BoundMotifs::new();
            bound
                .accept_manifest(MotifId::try_from("echo").unwrap(), with(visibility))
                .unwrap();
            let show = ToolName::try_from("echo.show").unwrap();
            let (motif, spec) = bound.route(&show).unwrap();
            assert_eq!(motif.as_str(), "echo");
            assert_eq!(spec.required_scope().as_str(), "echo:read");
        }
    }

    // ------------------------------------------------- views in a manifest

    #[test]
    fn given_a_manifest_with_views_when_accepted_then_each_view_keeps_its_uri_and_sha256() {
        let m = echo();
        assert_eq!(m.views().len(), 1);
        assert_eq!(m.views()[0].uri(), &uri("ui://echo/main"));
        assert_eq!(m.views()[0].sha256(), &view_digest(&view_html()));
    }

    #[test]
    fn given_a_ui_reference_to_a_view_the_manifest_does_not_list_when_accepted_then_unknown_view_reference()
     {
        let r = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/other"}),
            )],
            vec![view("ui://echo/main", "x")],
        );
        assert_eq!(
            r,
            Err(CounterpointError::UnknownViewReference {
                tool: ToolName::try_from("echo.show").unwrap(),
                view: uri("ui://echo/other"),
            })
        );
        let none_listed = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/main"}),
            )],
            vec![],
        );
        assert!(matches!(
            none_listed,
            Err(CounterpointError::UnknownViewReference { .. })
        ));
    }

    #[test]
    fn given_a_view_listed_twice_when_accepted_then_duplicate_view() {
        let r = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/main"}),
            )],
            vec![view("ui://echo/main", "x"), view("ui://echo/main", "y")],
        );
        assert_eq!(
            r,
            Err(CounterpointError::DuplicateView(uri("ui://echo/main")))
        );
    }

    #[test]
    fn given_a_view_no_tool_names_when_accepted_then_unreferenced_view() {
        let r = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/main"}),
            )],
            vec![view("ui://echo/main", "x"), view("ui://echo/spare", "y")],
        );
        assert_eq!(
            r,
            Err(CounterpointError::UnreferencedView(uri("ui://echo/spare")))
        );
    }

    #[test]
    fn given_a_manifest_breaking_several_view_rules_when_accepted_then_the_first_in_order_wins() {
        // Outside the Motif, then a duplicate, then an unknown reference, then
        // an unreferenced view.
        let outside_and_duplicate = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/nope"}),
            )],
            vec![
                view("ui://echo/main", "x"),
                view("ui://echo/main", "x"),
                view("ui://tonic/main", "x"),
            ],
        );
        assert!(matches!(
            outside_and_duplicate,
            Err(CounterpointError::ViewOutsideMotif { .. })
        ));
        let duplicate_and_unknown = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/nope"}),
            )],
            vec![view("ui://echo/main", "x"), view("ui://echo/main", "x")],
        );
        assert!(matches!(
            duplicate_and_unknown,
            Err(CounterpointError::DuplicateView(_))
        ));
        let unknown_and_unreferenced = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/nope"}),
            )],
            vec![view("ui://echo/main", "x")],
        );
        assert!(matches!(
            unknown_and_unreferenced,
            Err(CounterpointError::UnknownViewReference { .. })
        ));
    }

    #[test]
    fn given_a_view_sha256_that_is_not_64_lower_case_hex_when_accepted_then_refused() {
        for sha in [
            "",
            "ABCDEF",
            &"A".repeat(64),
            &"a".repeat(63),
            &"g".repeat(64),
        ] {
            let r = manifest(
                "echo",
                vec![tool_ui(
                    "echo.show",
                    "echo:read",
                    json!({"view": "ui://echo/main"}),
                )],
                vec![json!({"uri": "ui://echo/main", "sha256": sha})],
            );
            assert!(
                matches!(
                    r,
                    Err(CounterpointError::InvalidOpaqueId {
                        kind: "Sha256Digest",
                        ..
                    })
                ),
                "{sha}: {r:?}"
            );
        }
    }

    #[test]
    fn given_a_view_with_an_unknown_field_when_accepted_then_malformed() {
        let r = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/main"}),
            )],
            vec![json!({"uri": "ui://echo/main", "sha256": view_digest("x").as_str(), "csp": {}})],
        );
        assert!(matches!(
            r,
            Err(CounterpointError::MalformedManifest { .. })
        ));
        let r = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/main", "prefersBorder": true}),
            )],
            vec![view("ui://echo/main", "x")],
        );
        assert!(matches!(
            r,
            Err(CounterpointError::MalformedManifest { .. })
        ));
    }

    // ------------------------------------------------------------ View URI

    #[test]
    fn given_a_view_uri_when_parsed_then_it_names_its_motif_and_view() {
        let u = uri("ui://echo/main_2");
        assert_eq!(u.motif().as_str(), "echo");
        assert_eq!(u.view(), "main_2");
        assert_eq!(u.as_str(), "ui://echo/main_2");
        assert_eq!(u.to_string(), "ui://echo/main_2");
        let longest = format!("ui://{}/{}", "a".repeat(32), "b".repeat(32));
        assert_eq!(uri(&longest).view().len(), 32);
    }

    #[test]
    fn given_strings_that_are_not_ui_motif_view_when_parsed_as_a_view_uri_then_invalid_name() {
        for s in [
            "",
            "ui://",
            "ui://echo",
            "ui://echo/",
            "ui:///main",
            "ui://echo/main/",
            "ui://echo/main/more",
            "UI://echo/main",
            "ui:/echo/main",
            "https://echo/main",
            "ui://Echo/main",
            "ui://echo/Main",
            "ui://echo/ma-in",
            "ui://echo/1main",
            "ui://echo/main?x=1",
            "ui://echo/main#top",
            "ui://echo/%6Dain",
            "ui://echo/./main",
            "ui://echo/../main",
            " ui://echo/main",
            "ui://echo/main ",
            "ui://ech\u{043e}/main",
            &format!("ui://echo/{}", "b".repeat(33)),
            &format!("ui://{}/main", "a".repeat(33)),
        ] {
            assert!(
                matches!(
                    ViewUri::try_from(s),
                    Err(CounterpointError::InvalidName {
                        kind: "ViewUri",
                        ..
                    })
                ),
                "{s:?}"
            );
        }
    }

    #[test]
    fn given_a_view_uri_on_the_wire_when_read_then_it_is_a_plain_string() {
        let u: ViewUri = serde_json::from_str(r#""ui://echo/main""#).unwrap();
        assert_eq!(serde_json::to_string(&u).unwrap(), r#""ui://echo/main""#);
        assert!(serde_json::from_str::<ViewUri>(r#""ui://echo/Main""#).is_err());
    }

    // ---------------------------------------------------------- UI resource

    #[test]
    fn given_a_ui_resource_that_meets_every_rule_when_checked_then_it_comes_back_in_the_spec_shape()
    {
        let m = echo();
        let checked = check_ui_resource(
            &resource("ui://echo/main", &view_html()),
            &m,
            &uri("ui://echo/main"),
        )
        .unwrap();
        assert_eq!(checked.uri(), &uri("ui://echo/main"));
        assert_eq!(checked.text(), view_html());
        assert_eq!(checked.prefers_border(), None);
        assert_eq!(
            serde_json::to_value(&checked).unwrap(),
            json!({"uri": "ui://echo/main", "mimeType": UI_RESOURCE_MIME_TYPE, "text": view_html()})
        );
    }

    #[test]
    fn given_a_ui_resource_with_prefers_border_and_empty_csp_lists_when_checked_then_only_prefers_border_is_kept()
     {
        let m = echo();
        let json = json!({
            "uri": "ui://echo/main",
            "mimeType": "text/html;profile=mcp-app",
            "text": view_html(),
            "_meta": {"ui": {
                "prefersBorder": true,
                "csp": {"connectDomains": [], "resourceDomains": [], "frameDomains": [], "baseUriDomains": []},
                "permissions": {}
            }}
        })
        .to_string();
        let checked = check_ui_resource(&json, &m, &uri("ui://echo/main")).unwrap();
        assert_eq!(checked.prefers_border(), Some(true));
        assert_eq!(
            serde_json::to_value(&checked).unwrap(),
            json!({"uri": "ui://echo/main", "mimeType": UI_RESOURCE_MIME_TYPE, "text": view_html(), "_meta": {"ui": {"prefersBorder": true}}})
        );
        for meta in [json!({}), json!({"ui": {}})] {
            let json = json!({"uri": "ui://echo/main", "mimeType": "text/html;profile=mcp-app", "text": view_html(), "_meta": meta}).to_string();
            assert!(
                check_ui_resource(&json, &m, &uri("ui://echo/main")).is_ok(),
                "{json}"
            );
        }
    }

    #[test]
    fn given_a_mime_type_that_is_not_exactly_the_mcp_app_one_when_checked_then_refused() {
        let m = echo();
        assert_eq!(UI_RESOURCE_MIME_TYPE, "text/html;profile=mcp-app");
        for mime in [
            "text/html",
            "text/html; profile=mcp-app",
            "TEXT/HTML;profile=mcp-app",
            "text/html;profile=MCP-APP",
            "text/html;profile=mcp-app;charset=utf-8",
            "text/html;profile=\"mcp-app\"",
            "text/html;profile=mcp-app ",
            "",
        ] {
            let json =
                json!({"uri": "ui://echo/main", "mimeType": mime, "text": view_html()}).to_string();
            assert_eq!(
                check_ui_resource(&json, &m, &uri("ui://echo/main")),
                Err(CounterpointError::InvalidUiResource("mime type")),
                "{mime:?}"
            );
        }
    }

    #[test]
    fn given_html_whose_sha256_differs_from_the_manifests_when_checked_then_view_digest_mismatch() {
        let m = echo();
        let changed = view_html().replace("Hello.", "Hello!");
        assert_eq!(
            check_ui_resource(
                &resource("ui://echo/main", &changed),
                &m,
                &uri("ui://echo/main")
            ),
            Err(CounterpointError::ViewDigestMismatch(uri("ui://echo/main")))
        );
    }

    #[test]
    fn given_a_ui_resource_at_the_size_limit_when_checked_then_it_is_read_and_one_byte_more_is_too_large()
     {
        let base = view_html();
        let shell = resource("ui://echo/main", &base);
        let pad = MAX_UI_RESOURCE_BYTES - shell.len();
        // Padding inside the body changes the digest, so the manifest lists
        // the padded view.
        let html = base.replace(
            "<p>Hello.</p>",
            &format!("<p>Hello.{}</p>", " ".repeat(pad)),
        );
        let m = manifest(
            "echo",
            vec![tool_ui(
                "echo.show",
                "echo:read",
                json!({"view": "ui://echo/main"}),
            )],
            vec![view("ui://echo/main", &html)],
        )
        .unwrap();
        let at_limit = resource("ui://echo/main", &html);
        assert_eq!(at_limit.len(), MAX_UI_RESOURCE_BYTES);
        assert!(check_ui_resource(&at_limit, &m, &uri("ui://echo/main")).is_ok());
        let over = format!("{at_limit} ");
        assert_eq!(
            check_ui_resource(&over, &m, &uri("ui://echo/main")),
            Err(CounterpointError::UiResourceTooLarge {
                len: MAX_UI_RESOURCE_BYTES + 1
            })
        );
    }

    #[test]
    fn given_a_view_digest_when_computed_then_it_is_the_sha256_of_the_html_bytes() {
        assert_eq!(view_digest("abc"), Sha256Digest::of(b"abc"));
        assert_eq!(
            view_digest("abc").as_str(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    // ----------------------------------------------------- reading a view

    #[test]
    fn given_a_view_when_its_scopes_are_asked_then_they_are_the_scopes_of_the_tools_that_name_it() {
        let m = echo();
        let got: BTreeSet<&str> = view_scopes([&m], &uri("ui://echo/main"))
            .into_iter()
            .map(Scope::as_str)
            .collect();
        assert_eq!(got, BTreeSet::from(["echo:read", "echo:write"]));
        assert!(view_scopes([&m], &uri("ui://echo/other")).is_empty());
    }

    #[test]
    fn given_a_scope_set_that_allows_a_tool_naming_the_view_when_it_reads_the_view_then_it_gets_the_view()
     {
        let m = echo();
        for s in [
            scopes(&["echo:read"]),
            scopes(&["echo:write"]),
            scopes(&["echo:read", "echo:write", "echo:say"]),
        ] {
            let v = resolve_view([&m], &s, "ui://echo/main").unwrap();
            assert_eq!(v.uri(), &uri("ui://echo/main"));
        }
        assert_eq!(
            resolve_view([&m], &scopes(&["echo:say"]), "ui://echo/main"),
            Err(CounterpointError::UnknownView)
        );
        assert_eq!(
            resolve_view([&m], &scopes(&[]), "ui://echo/main"),
            Err(CounterpointError::UnknownView)
        );
    }

    #[test]
    fn given_bound_motifs_when_a_view_is_resolved_then_it_works_over_their_manifests() {
        let mut bound = BoundMotifs::new();
        bound
            .accept_manifest(MotifId::try_from("echo").unwrap(), echo())
            .unwrap();
        let v = resolve_view(bound.manifests(), &scopes(&["echo:read"]), "ui://echo/main").unwrap();
        assert_eq!(v.uri().as_str(), "ui://echo/main");
    }

    #[test]
    fn given_a_manifest_with_an_incompatible_contract_version_when_a_view_is_resolved_then_it_is_left_out()
     {
        // 0.2.1 is in the class, but below the floor Cadence binds from
        // (CTR-0011).
        for version in ["0.1.0", "0.2.1"] {
            let old = manifest_value(
                "echo",
                version,
                vec![tool_ui(
                    "echo.show",
                    "echo:read",
                    json!({"view": "ui://echo/main"}),
                )],
                vec![view("ui://echo/main", "x")],
            )
            .to_string();
            let old = ToolManifest::from_json(&old).unwrap();
            assert!(
                view_scopes([&old], &uri("ui://echo/main")).is_empty(),
                "{version}"
            );
            assert_eq!(
                resolve_view([&old], &scopes(&["echo:read"]), "ui://echo/main"),
                Err(CounterpointError::UnknownView),
                "{version}"
            );
            assert!(
                visible_tools(std::slice::from_ref(&old), &scopes(&["echo:read"])).is_empty(),
                "{version}"
            );
        }
    }

    // ---------------------------------------------------- Tool annotations

    #[test]
    fn given_each_mcp_annotation_when_read_then_it_round_trips() {
        let annotations = json!({"readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false});
        let mut t = tool("echo.say", "echo:say");
        t["annotations"] = annotations.clone();
        let m = manifest("echo", vec![t], vec![]).unwrap();
        let a = m.tools()[0].annotations().unwrap();
        assert_eq!(a.read_only_hint(), Some(true));
        assert_eq!(a.destructive_hint(), Some(false));
        assert_eq!(a.idempotent_hint(), Some(true));
        assert_eq!(a.open_world_hint(), Some(false));
        assert_eq!(
            serde_json::to_value(&m).unwrap()["tools"][0]["annotations"],
            annotations
        );
        for one in [
            "readOnlyHint",
            "destructiveHint",
            "idempotentHint",
            "openWorldHint",
        ] {
            let mut t = tool("echo.say", "echo:say");
            t["annotations"] = json!({one: true});
            let m = manifest("echo", vec![t], vec![]).unwrap();
            assert_eq!(
                serde_json::to_value(&m).unwrap()["tools"][0]["annotations"],
                json!({one: true})
            );
        }
        let mut t = tool("echo.say", "echo:say");
        t["annotations"] = json!({});
        assert!(manifest("echo", vec![t], vec![]).is_ok());
    }

    #[test]
    fn given_read_only_and_destructive_both_true_when_read_then_invalid_annotations() {
        let mut t = tool("echo.say", "echo:say");
        t["annotations"] = json!({"readOnlyHint": true, "destructiveHint": true});
        assert!(matches!(
            manifest("echo", vec![t], vec![]),
            Err(CounterpointError::InvalidAnnotations(_))
        ));
        assert!(ToolAnnotations::new(Some(true), Some(true), None, None).is_err());
        assert!(ToolAnnotations::new(Some(true), Some(false), None, None).is_ok());
        assert!(ToolAnnotations::new(Some(false), Some(true), None, None).is_ok());
    }

    #[test]
    fn given_an_annotation_the_contract_does_not_know_when_read_then_malformed() {
        for extra in [
            json!({"title": "Say"}),
            json!({"readOnlyHint": "yes"}),
            json!({"futureHint": true}),
        ] {
            let mut t = tool("echo.say", "echo:say");
            t["annotations"] = extra.clone();
            assert!(
                matches!(
                    manifest("echo", vec![t], vec![]),
                    Err(CounterpointError::MalformedManifest { .. })
                ),
                "{extra}"
            );
        }
    }

    // ---------------------------------------------------- Contract version

    #[test]
    fn given_the_contract_version_then_it_is_in_the_0_2_class() {
        // CTR-0010 made it 0.2.1 (tests/contract.rs pins the exact value);
        // the view fields belong to the whole 0.2 class.
        let ContractVersion { major, minor, .. } = CONTRACT_VERSION;
        assert_eq!((major, minor), (0, 2));
    }

    #[test]
    fn given_a_0_2_0_manifest_without_view_fields_when_read_and_written_then_it_is_byte_identical()
    {
        let text = r#"{"motif":"echo","contract":"0.2.0","tools":[{"name":"echo.say","description":"Say.","input_schema":{"type":"object"},"required_scope":"echo:say"}]}"#;
        let m = ToolManifest::from_json(text).unwrap();
        assert_eq!(serde_json::to_string(&m).unwrap(), text);
        let old = text.replace("0.2.0", "0.1.0");
        let old_m = ToolManifest::from_json(&old).unwrap();
        assert_eq!(serde_json::to_string(&old_m).unwrap(), old);
    }

    #[test]
    fn given_a_0_1_x_manifest_when_bound_then_incompatible_contract() {
        for v in ["0.1.0", "0.1.9"] {
            let text = format!(r#"{{"motif":"echo","contract":"{v}","tools":[]}}"#);
            let mut bound = BoundMotifs::new();
            let r = bound.accept_manifest(
                MotifId::try_from("echo").unwrap(),
                ToolManifest::from_json(&text).unwrap(),
            );
            assert!(
                matches!(r, Err(CounterpointError::IncompatibleContract { .. })),
                "{v}"
            );
        }
    }

    #[test]
    fn given_a_manifest_digest_when_a_views_sha256_changes_then_it_changes_and_without_view_fields_it_is_as_before()
     {
        let a = echo();
        let other = manifest(
            "echo",
            vec![
                tool_ui("echo.show", "echo:read", json!({"view": "ui://echo/main"})),
                tool_ui(
                    "echo.edit",
                    "echo:write",
                    json!({"view": "ui://echo/main", "visibility": "app"}),
                ),
                tool("echo.say", "echo:say"),
            ],
            vec![view("ui://echo/main", "other html")],
        )
        .unwrap();
        assert_ne!(ManifestDigest::of(&a), ManifestDigest::of(&other));
        // A manifest with no view fields digests exactly its 0.1.0-era
        // canonical form: no views, ui or annotations key appears.
        let plain = ToolManifest::from_json(r#"{"motif":"echo","contract":"0.2.0","tools":[{"name":"echo.say","description":"Say.","input_schema":{"type":"object"},"required_scope":"echo:say"}]}"#).unwrap();
        let canonical = r#"{"contract":"0.2.0","motif":"echo","tools":[{"description":"Say.","input_schema":{"type":"object"},"name":"echo.say","required_scope":"echo:say"}]}"#;
        assert_eq!(
            ManifestDigest::of(&plain).digest(),
            &Sha256Digest::of(canonical.as_bytes())
        );
    }

    // ------------------------------------------------- schemas and types

    #[test]
    fn given_the_committed_schemas_then_they_describe_the_view_fields() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("schema");
        let manifest = std::fs::read_to_string(dir.join("tool_manifest.schema.json")).unwrap();
        for word in [
            "\"views\"",
            "\"ui\"",
            "\"annotations\"",
            "\"visibility\"",
            "\"readOnlyHint\"",
            "\"openWorldHint\"",
            "\"sha256\"",
        ] {
            assert!(manifest.contains(word), "{word}");
        }
        let resource: Value = serde_json::from_str(
            &std::fs::read_to_string(dir.join("ui_resource.schema.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(resource["title"], json!("UiResource"));
        assert_eq!(
            resource["properties"]["mimeType"]["const"],
            json!(UI_RESOURCE_MIME_TYPE)
        );
        assert_eq!(resource["additionalProperties"], json!(false));
    }
}
