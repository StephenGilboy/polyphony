//! CTR-0009 parity fixtures: the cases of `checkPageBlocks` (PR 1),
//! `planPage` and `copyKey` (PR 2), `checkPanelAnswer` and `panelOutcome`
//! (PR 3), each with the answer native
//! Counterpoint gives, as the JSON envelope the WASM wrapper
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

    use counterpoint::{
        CONTRACT_VERSION, CounterpointError, HealthEvent, HealthPolicy, HealthPolicyFields,
        ManifestDigest, MotifId, OwnerAction, OwnerVia, PageBlocks, PanelAnswerCheck,
        PanelBlockRefusal, PanelOutcomeInput, PanelPolicy, PanelPolicyFields, PanelVocabulary,
        ProbeOutcome, Registry, ToolManifest, ToolResult, UnixSeconds, Viewer, ViewerTier,
        check_page_blocks, check_panel_answer, copy_key_of, plan_page, plan_page_source,
    };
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
            json!({"place": "path", "blocks": [own, panel("fugue.page", json!({"slot": "home"}))]}),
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

    /// A tier name as the wrapper reads it.
    fn tier(name: &str) -> Result<ViewerTier, CounterpointError> {
        match name {
            "public" => Ok(ViewerTier::Public),
            "owner" => Ok(ViewerTier::Owner),
            _ => Err(CounterpointError::InvalidViewerTier),
        }
    }

    /// What the wrapper's `plan_page` answers, in its order: the Viewer
    /// (public only), the Blocks, the live list, the registry, the plan.
    fn plan(tier_name: &str, blocks: &str, live: &[&str], registry: &Value) -> Value {
        envelope((|| {
            let viewer = match tier(tier_name)? {
                ViewerTier::Public => Viewer::public(),
                ViewerTier::Owner => return Err(CounterpointError::InvalidViewerTier),
            };
            let page = PageBlocks::from_json(blocks)?;
            let live = live
                .iter()
                .map(|m| MotifId::try_from(*m))
                .collect::<Result<Vec<_>, _>>()?;
            let r: Registry = serde_json::from_value(registry.clone())
                .map_err(|_| CounterpointError::MalformedHealthValue("registry"))?;
            plan_page(&page, &viewer, &live, &r)
        })())
    }

    /// A registry with `online` Online and `disabled` Disabled.
    fn registry(online: &[&str], disabled: &[&str]) -> Value {
        let p = HealthPolicy::new(HealthPolicyFields {
            open_after_failures: 1,
            close_after_successes: 1,
            probe_timeout_ms: 5_000,
            slow_probe_ms: 2_000,
            isolate_open_after: 3,
            isolate_cool_down_secs: 30,
            snapshot_fresh_secs: 10,
            snapshot_max_age_secs: 60,
        })
        .unwrap();
        let now = UnixSeconds::try_from(1_800_000_000).unwrap();
        let mut r = Registry::new();
        for m in online {
            let id = MotifId::try_from(*m).unwrap();
            let manifest = ToolManifest::from_json(&format!(
                r#"{{"motif":"{m}","contract":"{CONTRACT_VERSION}","tools":[]}}"#
            ))
            .unwrap();
            let e = HealthEvent::Probe(ProbeOutcome::Accepted {
                digest: ManifestDigest::of(&manifest),
                latency_ms: 3,
            });
            r = r.apply(&id, &e, now, &p).unwrap().0;
            r = r.apply(&id, &e, now, &p).unwrap().0;
        }
        for m in disabled {
            let id = MotifId::try_from(*m).unwrap();
            let e = HealthEvent::Owner {
                action: OwnerAction::Disable,
                via: OwnerVia::Tool,
            };
            r = r.apply(&id, &e, now, &p).unwrap().0;
        }
        serde_json::to_value(&r).unwrap()
    }

    fn plan_cases() -> Vec<Value> {
        let own = json!({"type": "own"});
        let full = registry(&["fugue", "tonic"], &[]);
        let home = json!({"place": "home", "blocks": [
            own, panel("site.mcp_url", json!({})), panel("tonic.profile", json!({})),
            panel("fugue.latest", json!({})), panel("Tonic.profile", json!({})), panel("site.chat", json!({}))
        ]})
        .to_string();
        let post = json!({"place": "path", "blocks": [panel("fugue.read", json!({"slug": "hello-world"})), own]}).to_string();
        let only_read = json!({"place": "path", "blocks": [panel("fugue.read", json!({"slug": "hello-world"}))]}).to_string();
        let empty_home =
            json!({"place": "home", "blocks": [panel("fugue.latest", json!({}))]}).to_string();
        let too_many = json!({"place": "home", "blocks": vec![own; 201]}).to_string();
        let cases: Vec<(&str, String, Vec<&str>, Value)> = vec![
            ("public", home.clone(), vec!["fugue", "tonic"], full.clone()),
            ("public", home.clone(), vec!["tonic"], full.clone()),
            (
                "public",
                home.clone(),
                vec!["fugue", "tonic"],
                registry(&["tonic"], &["fugue"]),
            ),
            (
                "public",
                post.clone(),
                vec!["fugue"],
                registry(&["tonic"], &[]),
            ),
            ("public", only_read.clone(), vec![], full.clone()),
            ("public", only_read.clone(), vec!["fugue"], full.clone()),
            (
                "public",
                empty_home.clone(),
                vec![],
                json!({"version": 0, "motifs": {}, "history": []}),
            ),
            ("owner", home.clone(), vec!["fugue"], full.clone()),
            ("Public", home.clone(), vec!["fugue"], full.clone()),
            ("public", home.clone(), vec!["Fugue"], full.clone()),
            (
                "public",
                home.clone(),
                vec!["fugue"],
                json!({"version": -1}),
            ),
            ("public", too_many, vec![], full.clone()),
            ("public", "{".to_owned(), vec![], full),
        ];
        cases
            .into_iter()
            .map(|(t, b, l, r)| json!({"tier": t, "blocks": b, "live": l, "registry": r, "out": plan(t, &b, &l, &r)}))
            .collect()
    }

    /// What the wrapper's `plan_page_source` answers, in its order: the
    /// Viewer (public only), the live list, the registry, the plan.
    fn source_cases() -> Vec<Value> {
        let full = registry(&["fugue", "tonic"], &[]);
        let about = r#"{"slug":"about"}"#;
        let cases: Vec<(&str, &str, &str, Vec<&str>, Value)> = vec![
            ("public", "fugue.page", about, vec!["fugue"], full.clone()),
            (
                "public",
                "fugue.page",
                r#"{ "slot": "home" }"#,
                vec!["fugue"],
                registry(&[], &["fugue"]),
            ),
            ("public", "fugue.page", about, vec!["tonic"], full.clone()),
            (
                "public",
                "fugue.page",
                about,
                vec!["fugue"],
                registry(&["tonic"], &[]),
            ),
            (
                "public",
                "fugue.page",
                r#"{"slug":"About"}"#,
                vec!["fugue"],
                full.clone(),
            ),
            (
                "public",
                "fugue.page",
                r#"{"slug":"a","slug":"b"}"#,
                vec!["fugue"],
                full.clone(),
            ),
            ("public", "fugue.page", "{", vec!["fugue"], full.clone()),
            ("public", "fugue.read", about, vec!["fugue"], full.clone()),
            ("public", "site.chat", "{}", vec!["fugue"], full.clone()),
            ("owner", "fugue.page", about, vec!["fugue"], full.clone()),
            ("public", "fugue.page", about, vec!["Fugue"], full),
            (
                "public",
                "fugue.page",
                about,
                vec!["fugue"],
                json!({"version": -1}),
            ),
        ];
        cases
            .into_iter()
            .map(|(t, k, a, l, r)| {
                let out = envelope((|| {
                    let viewer = match tier(t)? {
                        ViewerTier::Public => Viewer::public(),
                        ViewerTier::Owner => return Err(CounterpointError::InvalidViewerTier),
                    };
                    let live = l
                        .iter()
                        .map(|m| MotifId::try_from(*m))
                        .collect::<Result<Vec<_>, _>>()?;
                    let held: Registry = serde_json::from_value(r.clone())
                        .map_err(|_| CounterpointError::MalformedHealthValue("registry"))?;
                    Ok(plan_page_source(k, a, &viewer, &live, &held))
                })());
                json!({"tier": t, "kind": k, "args": a, "live": l, "registry": r, "out": out})
            })
            .collect()
    }

    fn copy_cases() -> Vec<Value> {
        let cases = [
            ("fugue.read", r#"{"slug":"hello"}"#, "public"),
            ("fugue.read", r#"{ "slug" : "hello" }"#, "public"),
            ("fugue.read", r#"{"slug":"hello-2"}"#, "public"),
            ("fugue.latest", "{}", "public"),
            ("tonic.profile", "{}", "public"),
            ("fugue.read", r#"{"slug":"hello"}"#, "owner"),
            ("site.chat", "{}", "public"),
            ("fugue.read", r#"{"slug":"hello"}"#, "nobody"),
            ("Fugue.read", r#"{"slug":"hello"}"#, "public"),
            ("fugue.read", "{}", "public"),
            ("fugue.read", r#"{"slug":"Hello"}"#, "public"),
            ("fugue.read", r#"{"slug":"a","slug":"b"}"#, "public"),
            ("fugue.latest", r#"{"tool":"fugue.write"}"#, "public"),
            ("fugue.read", "[]", "public"),
        ];
        cases
            .into_iter()
            .map(|(k, a, t)| {
                let out = envelope(tier(t).and_then(|t| copy_key_of(k, a, t)));
                json!({"kind": k, "args": a, "tier": t, "out": out})
            })
            .collect()
    }

    /// What the wrapper's `check_panel_answer` answers: the kind, then the
    /// Tool result, then the check.
    fn answer(kind: &str, result: &str) -> Value {
        envelope((|| {
            let k =
                PanelVocabulary::shipped()?
                    .kind(kind)
                    .ok_or(CounterpointError::InvalidPanel {
                        why: PanelBlockRefusal::UnknownKind,
                    })?;
            let r: ToolResult = serde_json::from_str(result)
                .map_err(|_| CounterpointError::MalformedPanelValue("tool result"))?;
            Ok(PanelAnswerCheck::from(check_panel_answer(k, &r)))
        })())
    }

    fn ok_text(text: &Value) -> String {
        json!({"kind": "ok", "content": [{"type": "text", "text": text.to_string()}]}).to_string()
    }

    fn framed(body: Value) -> Value {
        json!({"body": body, "licence": {"name": "n"}, "about": "a", "source": "https://example.com"})
    }

    fn input_required(title: &str) -> String {
        json!({"kind": "input_required", "request_state": "s", "requests": {"confirm": {
            "message": "Confirm?", "fields": {"ok": {"type": "boolean", "title": title}}
        }}})
        .to_string()
    }

    fn answer_cases() -> Vec<Value> {
        let post = framed(
            json!({"slug": "hello-world", "title": "Hello", "blocks": [], "how_to_answer": "h"}),
        );
        let not_found = framed(json!({"message": "Nothing is published here."}));
        let latest = |n: usize| framed(json!({"items": (0..n).collect::<Vec<_>>(), "cursor": "c"}));
        let profile = json!({"about": "a", "as_of": "2026-12-01", "profile": {}, "source": "s", "version": "v"});
        let mut extra = profile.clone();
        extra["tool"] = json!("tonic.write");
        let cases: Vec<(&str, String)> = vec![
            ("fugue.read", ok_text(&post)),
            ("fugue.read", ok_text(&not_found)),
            ("fugue.read", ok_text(&framed(json!({"slug": "x"})))),
            ("fugue.latest", ok_text(&latest(3))),
            ("fugue.latest", ok_text(&latest(100))),
            ("fugue.latest", ok_text(&latest(101))),
            ("fugue.latest", ok_text(&framed(json!({"cursor": "c"})))),
            ("tonic.profile", ok_text(&profile)),
            ("tonic.profile", ok_text(&extra)),
            ("tonic.profile", ok_text(&json!({"about": "a"}))),
            ("tonic.profile", ok_text(&json!([]))),
            ("tonic.profile", json!({"kind": "ok", "content": [{"type": "text", "text": "{"}]}).to_string()),
            ("tonic.profile", json!({"kind": "ok", "content": [{"type": "text", "text": r#"{"about":"a","about":"b"}"#}]}).to_string()),
            ("tonic.profile", json!({"kind": "ok", "content": [{"type": "text", "text": format!("{{\"profile\":{}{}}}", "[".repeat(40), "]".repeat(40))}]}).to_string()),
            ("tonic.profile", json!({"kind": "ok", "content": []}).to_string()),
            ("tonic.profile", json!({"kind": "err", "code": "internal", "message": "refused"}).to_string()),
            ("site.chat", ok_text(&profile)),
            ("Tonic.profile", ok_text(&profile)),
            ("tonic.profile", "{".to_owned()),
            // CTR-0010: a form is refused as input_required; a form that
            // fails the form rules isn't a Tool result (MalformedPanelValue).
            // Both are failed reads, never a withdrawal.
            ("fugue.read", input_required("Publish")),
            ("fugue.read", input_required("see https://x.example")),
        ];
        cases
            .into_iter()
            .map(|(k, r)| json!({"kind": k, "result": r, "out": answer(k, &r)}))
            .collect()
    }

    /// What the wrapper's `panel_outcome` answers.
    fn outcome(input: &Value, policy: &Value) -> Value {
        envelope((|| {
            let i: PanelOutcomeInput = serde_json::from_value(input.clone())
                .map_err(|_| CounterpointError::MalformedPanelValue("panel outcome input"))?;
            let f: PanelPolicyFields = serde_json::from_value(policy.clone())
                .map_err(|_| CounterpointError::MalformedPanelValue("panel policy"))?;
            Ok(i.outcome(&PanelPolicy::new(f)?))
        })())
    }

    fn outcome_cases() -> Vec<Value> {
        let policy = json!({"copy_fresh_secs": 60, "copy_stale_secs": 3600});
        let input =
            |read: Value, made: Option<u64>, state: &str, lockdown: bool, tier: &str, on: &str| {
                json!({"read": read, "copy": made.map(|m| json!({"made_at": m, "now": 10_000})),
                   "state": state, "lockdown": lockdown, "tier": tier, "on": on})
            };
        let failed = json!({"type": "failed"});
        let cases = vec![
            (
                input(
                    json!({"type": "answered", "items": 2}),
                    None,
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    json!({"type": "answered", "items": 0}),
                    None,
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    json!({"type": "answered", "items": 0}),
                    None,
                    "Online",
                    false,
                    "public",
                    "own",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(9_990),
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(9_000),
                    "Offline",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(1_000),
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(10_001),
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(9_990),
                    "Online",
                    false,
                    "owner",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    json!({"type": "not_read"}),
                    Some(9_990),
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    json!({"type": "refused"}),
                    Some(9_990),
                    "Online",
                    false,
                    "public",
                    "own",
                ),
                policy.clone(),
            ),
            (
                input(
                    json!({"type": "opaque"}),
                    Some(9_990),
                    "Online",
                    false,
                    "public",
                    "own",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(9_990),
                    "Disabled",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(
                    failed.clone(),
                    Some(9_990),
                    "Online",
                    true,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(failed.clone(), None, "Online", false, "public", "composed"),
                json!({"copy_fresh_secs": 0, "copy_stale_secs": 10}),
            ),
            (
                input(failed.clone(), None, "Online", false, "public", "composed"),
                json!({"copy_fresh_secs": 10}),
            ),
            (
                input(
                    json!({"type": "answered"}),
                    None,
                    "Online",
                    false,
                    "public",
                    "composed",
                ),
                policy.clone(),
            ),
            (
                input(failed, None, "Online", false, "everyone", "composed"),
                policy,
            ),
        ];
        cases
            .into_iter()
            .map(|(i, p)| json!({"input": i, "policy": p, "out": outcome(&i, &p)}))
            .collect()
    }

    fn fixtures() -> String {
        let v = json!({
            "check_page_blocks": check_cases(),
            "check_panel_answer": answer_cases(),
            "panel_outcome": outcome_cases(),
            "copy_key": copy_cases(),
            "plan_page": plan_cases(),
            "plan_page_source": source_cases(),
        });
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
    fn the_plan_and_copy_cases_cover_each_answer() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        let plans = v["plan_page"].as_array().unwrap();
        for t in ["page", "not_found", "spine_only"] {
            assert!(
                plans.iter().any(|c| c["out"]["value"]["type"] == json!(t)),
                "{t}"
            );
        }
        for t in [
            "InvalidViewerTier",
            "InvalidName",
            "MalformedHealthValue",
            "TooManyPageBlocks",
            "MalformedPageBlocks",
        ] {
            assert!(
                plans.iter().any(|c| c["out"]["error"]["type"] == json!(t)),
                "{t}"
            );
        }
        let sources = v["plan_page_source"].as_array().unwrap();
        assert!(sources.iter().any(|c| c["out"]["value"].is_object()));
        assert!(
            sources
                .iter()
                .any(|c| c["out"] == json!({"ok": true, "value": null}))
        );
        let keys = v["copy_key"].as_array().unwrap();
        assert!(keys.iter().any(|c| c["out"]["value"].is_string()));
        assert!(
            keys.iter()
                .any(|c| c["out"] == json!({"ok": true, "value": null}))
        );
        for t in ["InvalidPanel", "InvalidViewerTier"] {
            assert!(
                keys.iter().any(|c| c["out"]["error"]["type"] == json!(t)),
                "{t}"
            );
        }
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

    #[test]
    fn the_answer_and_outcome_cases_cover_each_answer() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        let answers = v["check_panel_answer"].as_array().unwrap();
        assert!(
            answers
                .iter()
                .any(|c| c["out"]["value"]["accepted"].is_object())
        );
        for code in [
            "reads_nothing",
            "err_result",
            "not_one_text",
            "too_deep",
            "not_json",
            "repeated_key",
            "not_object",
            "unknown_member",
            "missing_member",
            "not_found",
            "body_shape",
            "items_not_array",
            "too_many_items",
            "input_required",
        ] {
            assert!(
                answers
                    .iter()
                    .any(|c| c["out"]["value"]["refused"] == json!(code)),
                "{code}"
            );
        }
        for t in ["InvalidPanel", "MalformedPanelValue"] {
            assert!(
                answers
                    .iter()
                    .any(|c| c["out"]["error"]["type"] == json!(t)),
                "{t}"
            );
        }
        let outcomes = v["panel_outcome"].as_array().unwrap();
        for t in ["fresh", "stale", "note", "empty", "withdrawn", "dropped"] {
            assert!(
                outcomes
                    .iter()
                    .any(|c| c["out"]["value"]["type"] == json!(t)),
                "{t}"
            );
        }
        for t in ["InvalidPanelPolicy", "MalformedPanelValue"] {
            assert!(
                outcomes
                    .iter()
                    .any(|c| c["out"]["error"]["type"] == json!(t)),
                "{t}"
            );
        }
    }
}
