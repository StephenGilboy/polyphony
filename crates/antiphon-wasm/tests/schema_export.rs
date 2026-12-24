//! The JSON Schemas of the binding's own types: its error, the wires the
//! Worker builds (sender, model, facts, flood and notification state),
//! `flood_step`'s answer,
//! `accept_message`'s, `confirm_request`'s and
//! `my_message`'s answers, and `limits()`. Committed under
//! `crates/antiphon-wasm/schema/` for the TypeScript generator (ANT-0002 PR 3),
//! checked byte for byte like the core's. Every other answer's schema is the
//! core's own (`crates/antiphon-core/schema/`). To refresh:
//!
//! ```text
//! ANTIPHON_WASM_WRITE_SCHEMA=1 cargo test -p antiphon-wasm --test schema_export
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is
//! set.

#[cfg(test)]
mod schema_export {
    use std::fs;
    use std::path::Path;

    use antiphon_core::FloodStep;
    use antiphon_wasm::{
        Accepted, BindingError, ConfirmRequest, Corrected, FactsWire, FloodWire, Limits, ModelWire,
        MyMessage, NotifyAnswer, PublicChanges, SenderWire, StateWire, TriageAnswer,
    };
    use schemars::{JsonSchema, schema_for};

    fn render<T: JsonSchema>() -> String {
        let mut text = serde_json::to_string_pretty(&schema_for!(T)).unwrap();
        text.push('\n');
        text
    }

    #[test]
    fn the_committed_schema_files_match_what_the_types_export() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("schema");
        let files = [
            ("binding_error.schema.json", render::<BindingError>()),
            ("accepted.schema.json", render::<Accepted>()),
            ("confirm_request.schema.json", render::<ConfirmRequest>()),
            ("corrected.schema.json", render::<Corrected>()),
            ("limits.schema.json", render::<Limits>()),
            ("my_message.schema.json", render::<MyMessage>()),
            ("notify_answer.schema.json", render::<NotifyAnswer>()),
            ("public_changes.schema.json", render::<PublicChanges>()),
            ("triage_answer.schema.json", render::<TriageAnswer>()),
            ("flood_step.schema.json", render::<FloodStep>()),
            ("sender_wire.schema.json", render::<SenderWire>()),
            ("model_wire.schema.json", render::<ModelWire>()),
            ("facts_wire.schema.json", render::<FactsWire>()),
            ("flood_wire.schema.json", render::<FloodWire>()),
            ("state_wire.schema.json", render::<StateWire>()),
        ];
        let write = std::env::var("ANTIPHON_WASM_WRITE_SCHEMA").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let mut problems = Vec::new();
        for (name, text) in &files {
            let path = dir.join(name);
            if fs::read_to_string(&path).ok().as_deref() == Some(text.as_str()) {
                continue;
            }
            assert!(!(write && ci), "schema write mode is refused in CI");
            if write {
                fs::write(&path, text).unwrap();
                problems.push(format!("rewrote {name}; review and commit it"));
            } else {
                problems.push(format!("{name} differs from what the types export"));
            }
        }
        for entry in fs::read_dir(&dir).unwrap() {
            let entry = entry.unwrap().file_name().to_string_lossy().into_owned();
            if !files.iter().any(|(name, _)| *name == entry) {
                problems.push(format!("{entry} is not an exported schema"));
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    #[test]
    fn the_binding_error_crosses_as_a_tagged_value_naming_no_input() {
        assert_eq!(
            serde_json::to_value(BindingError::InvalidSender).unwrap(),
            serde_json::json!({"type": "InvalidSender"})
        );
    }
}
