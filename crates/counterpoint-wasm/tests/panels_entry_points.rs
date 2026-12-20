//! CTR-0009 PR 1: `check_page_blocks` across WASM. Any input gives an
//! envelope and nothing panics; the answer is Counterpoint's own.

#[cfg(test)]
mod panels_entry_points {
    use counterpoint_wasm::check_page_blocks;
    use proptest::prelude::*;
    use serde_json::{Value, json};

    fn envelope(answer: &str) -> Value {
        serde_json::from_str(answer).unwrap()
    }

    proptest! {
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
}
