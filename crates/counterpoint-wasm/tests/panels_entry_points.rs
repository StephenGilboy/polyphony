//! CTR-0009: `check_page_blocks` (PR 1), `plan_page` and `copy_key` (PR 2),
//! `check_panel_answer` and `panel_outcome` (PR 3) across WASM. Any input gives an envelope and nothing panics; the answer
//! is Counterpoint's own; a Viewer is named by its tier only.

#[cfg(test)]
mod panels_entry_points {
    use counterpoint_wasm::{
        check_page_blocks, check_panel_answer, copy_key, panel_outcome, plan_page, plan_page_source,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    fn envelope(answer: &str) -> Value {
        serde_json::from_str(answer).unwrap()
    }

    const EMPTY_REGISTRY: &str = r#"{"version":0,"motifs":{},"history":[]}"#;

    proptest! {
        #[test]
        fn check_panel_answer_gives_an_envelope_for_any_input(kind in any::<String>(), result in any::<String>(), text in any::<String>()) {
            prop_assert!(envelope(&check_panel_answer(&kind, &result))["ok"].is_boolean());
            let ok = json!({"kind": "ok", "content": [{"type": "text", "text": text}]}).to_string();
            prop_assert!(envelope(&check_panel_answer("fugue.read", &ok))["ok"].is_boolean());
        }

        #[test]
        fn panel_outcome_gives_an_envelope_for_any_input(input in any::<String>(), policy in any::<String>()) {
            prop_assert!(envelope(&panel_outcome(&input, &policy))["ok"].is_boolean());
        }

        #[test]
        fn plan_page_gives_an_envelope_for_any_input(
            tier in any::<String>(),
            blocks in any::<String>(),
            live in prop::collection::vec(any::<String>(), 0..3),
            registry in any::<String>(),
        ) {
            let v = envelope(&plan_page(&tier, &blocks, live, &registry));
            prop_assert!(v["ok"].is_boolean());
        }

        #[test]
        fn plan_page_source_gives_an_envelope_for_any_input(
            tier in any::<String>(),
            kind in any::<String>(),
            args in any::<String>(),
            live in prop::collection::vec(any::<String>(), 0..3),
            registry in any::<String>(),
        ) {
            let v = envelope(&plan_page_source(&tier, &kind, &args, live, &registry));
            prop_assert!(v["ok"].is_boolean());
        }

        #[test]
        fn copy_key_gives_an_envelope_for_any_input(kind in any::<String>(), args in any::<String>(), tier in any::<String>()) {
            let v = envelope(&copy_key(&kind, &args, &tier));
            prop_assert!(v["ok"].is_boolean());
        }

        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>()) {
            let v = envelope(&check_page_blocks(&s));
            prop_assert!(v["ok"].is_boolean(), "{}", s);
        }

        #[test]
        fn any_panel_block_gives_an_envelope(kind in any::<String>(), slug in any::<String>()) {
            let text = json!({"place": "home", "blocks": [
                {"type": "panel", "kind": kind, "args": {"slug": slug}}
            ]}).to_string();
            let v = envelope(&check_page_blocks(&text));
            prop_assert!(v["ok"].is_boolean());
        }
    }

    #[test]
    fn given_listed_panels_then_the_page_is_accepted() {
        let text = json!({"place": "path", "blocks": [
            {"type": "own"},
            {"type": "panel", "kind": "fugue.read", "args": {"slug": "a-b"}}
        ]})
        .to_string();
        assert_eq!(
            envelope(&check_page_blocks(&text)),
            json!({"ok": true, "value": null})
        );
    }

    #[test]
    fn given_an_unknown_kind_then_the_refusal_names_its_position_only() {
        let text = json!({"place": "home", "blocks": [
            {"type": "own"},
            {"type": "panel", "kind": "fugue.write", "args": {}}
        ]})
        .to_string();
        assert_eq!(
            envelope(&check_page_blocks(&text)),
            json!({"ok": false, "error": {"type": "InvalidPanelBlock", "detail": {"at": 1, "why": "UnknownKind"}}})
        );
    }

    #[test]
    fn given_the_public_tier_then_plan_page_plans_with_the_scope_set_built_in_rust() {
        let text = json!({"place": "home", "blocks": [{"type": "panel", "kind": "site.chat", "args": {}}]}).to_string();
        assert_eq!(
            envelope(&plan_page("public", &text, vec![], EMPTY_REGISTRY)),
            json!({"ok": true, "value": {"type": "page", "items": [
                {"type": "panel", "section": 1, "kind": "site.chat", "args": {}, "read": null}
            ]}})
        );
    }

    #[test]
    fn given_anything_but_the_public_tier_name_then_plan_page_builds_no_viewer() {
        // Security: planPage names a tier only. The Owner's Viewer isn't
        // built from a name, and a Scope list in its place is not a tier.
        let text = json!({"place": "home", "blocks": []}).to_string();
        for tier in [
            "owner",
            "Public",
            "",
            "fugue:read tonic:read",
            r#"["fugue:read"]"#,
        ] {
            assert_eq!(
                envelope(&plan_page(tier, &text, vec![], EMPTY_REGISTRY)),
                json!({"ok": false, "error": {"type": "InvalidViewerTier"}}),
                "{tier}"
            );
        }
    }

    #[test]
    fn given_a_malformed_live_motif_or_registry_then_plan_page_refuses_it() {
        let text = json!({"place": "home", "blocks": []}).to_string();
        let bad_live = envelope(&plan_page(
            "public",
            &text,
            vec!["Fugue".into()],
            EMPTY_REGISTRY,
        ));
        assert_eq!(bad_live["error"]["type"], json!("InvalidName"));
        assert_eq!(
            envelope(&plan_page("public", &text, vec![], "[]")),
            json!({"ok": false, "error": {"type": "MalformedHealthValue", "detail": "registry"}})
        );
    }

    #[test]
    fn given_the_owner_tier_then_copy_key_is_null_and_an_unknown_tier_is_refused() {
        assert_eq!(
            envelope(&copy_key("fugue.read", r#"{"slug":"a"}"#, "owner")),
            json!({"ok": true, "value": null})
        );
        assert_eq!(
            envelope(&copy_key("fugue.read", r#"{"slug":"a"}"#, "tonic:read")),
            json!({"ok": false, "error": {"type": "InvalidViewerTier"}})
        );
        let k = envelope(&copy_key("fugue.read", r#"{"slug":"a"}"#, "public"));
        assert!(k["value"].as_str().unwrap().starts_with("panel-copy:v1:"));
    }

    #[test]
    fn check_panel_answer_answers_accepted_or_refused_and_refuses_an_unlisted_kind() {
        let ok = |text: &str| {
            json!({"kind": "ok", "content": [{"type": "text", "text": text}]}).to_string()
        };
        let profile =
            json!({"about": "a", "as_of": "x", "profile": {}, "source": "s", "version": "v"})
                .to_string();
        assert_eq!(
            envelope(&check_panel_answer("tonic.profile", &ok(&profile))),
            json!({"ok": true, "value": {"accepted": {"value": serde_json::from_str::<Value>(&profile).unwrap(), "items": 1}}})
        );
        assert_eq!(
            envelope(&check_panel_answer("tonic.profile", &ok("[]"))),
            json!({"ok": true, "value": {"refused": "not_object"}})
        );
        assert_eq!(
            envelope(&check_panel_answer("Tonic.profile", &ok(&profile)))["error"],
            json!({"type": "InvalidPanel", "detail": {"why": "UnknownKind"}})
        );
        assert_eq!(
            envelope(&check_panel_answer("tonic.profile", "{"))["error"],
            json!({"type": "MalformedPanelValue", "detail": "tool result"})
        );
    }

    #[test]
    fn panel_outcome_reads_its_input_and_policy() {
        let input = json!({"read": {"type": "failed"}, "copy": {"made_at": 100, "now": 160},
            "state": "Online", "lockdown": false, "tier": "public", "on": "composed"})
        .to_string();
        let policy = json!({"copy_fresh_secs": 10, "copy_stale_secs": 100}).to_string();
        assert_eq!(
            envelope(&panel_outcome(&input, &policy)),
            json!({"ok": true, "value": {"type": "stale", "age_seconds": 60}})
        );
        let inverted = json!({"copy_fresh_secs": 100, "copy_stale_secs": 10}).to_string();
        assert_eq!(
            envelope(&panel_outcome(&input, &inverted))["error"]["type"],
            json!("InvalidPanelPolicy")
        );
        assert_eq!(
            envelope(&panel_outcome("{}", &policy))["error"],
            json!({"type": "MalformedPanelValue", "detail": "panel outcome input"})
        );
    }
}
