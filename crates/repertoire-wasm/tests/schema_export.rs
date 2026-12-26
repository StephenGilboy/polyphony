//! The JSON Schemas of the binding's own wire types, committed under
//! `crates/repertoire-wasm/schema/` for `@polyphony/repertoire`'s generated
//! types (REP-0002). The core's own types (the checked config, errors,
//! stored values) are in `crates/repertoire-core/schema/`.
//!
//! By default the test compares: every rendered schema must equal its
//! committed file byte for byte, and no other file may be in the directory.
//! To refresh the files after changing a type, run
//!
//! ```text
//! REPERTOIRE_WASM_WRITE_SCHEMA=1 cargo test -p repertoire-wasm --test schema_export
//! ```
//!
//! which writes them and still fails if it changed anything, so the change
//! is reviewed and committed; it is refused when `CI` is set.

#[cfg(test)]
mod schema_export {
    use std::fs;
    use std::path::Path;

    use repertoire_core::{ApprovalForm, IndexRow, LessonSearch, SearchScope};
    use repertoire_wasm::{
        AddedSketch, Approval, AudienceChangeAnswer, BindingError, CallerWire, CloseToAgents,
        ConfirmedWire, ContextWire, Declined, EnvironmentWire, FramedLookup, FramedProposal,
        InUseWire, LabelsWire, LessonsAnswer, Limits, MyProposal, OriginWire, ProposalSummary,
        Proposed, Published, Rewidened, SearchWordsAnswer, SketchesAnswer, ThemesAnswer,
        ViewerWire, WideningWire, WithdrawnRecord,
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
            ("added_sketch.schema.json", render::<AddedSketch>()),
            ("approval.schema.json", render::<Approval>()),
            ("approval_form.schema.json", render::<ApprovalForm>()),
            (
                "audience_change_answer.schema.json",
                render::<AudienceChangeAnswer>(),
            ),
            ("binding_error.schema.json", render::<BindingError>()),
            ("caller_wire.schema.json", render::<CallerWire>()),
            ("close_to_agents.schema.json", render::<CloseToAgents>()),
            ("confirmed_wire.schema.json", render::<ConfirmedWire>()),
            ("context_wire.schema.json", render::<ContextWire>()),
            ("declined.schema.json", render::<Declined>()),
            ("environment_wire.schema.json", render::<EnvironmentWire>()),
            ("framed_lookup.schema.json", render::<FramedLookup>()),
            ("framed_proposal.schema.json", render::<FramedProposal>()),
            ("in_use_wire.schema.json", render::<InUseWire>()),
            ("index_row.schema.json", render::<IndexRow>()),
            ("labels_wire.schema.json", render::<LabelsWire>()),
            ("lesson_search.schema.json", render::<LessonSearch>()),
            ("lessons_answer.schema.json", render::<LessonsAnswer>()),
            ("limits.schema.json", render::<Limits>()),
            ("my_proposal.schema.json", render::<MyProposal>()),
            ("origin_wire.schema.json", render::<OriginWire>()),
            ("proposal_summary.schema.json", render::<ProposalSummary>()),
            ("proposed.schema.json", render::<Proposed>()),
            ("published.schema.json", render::<Published>()),
            ("rewidened.schema.json", render::<Rewidened>()),
            ("search_scope.schema.json", render::<SearchScope>()),
            (
                "search_words_answer.schema.json",
                render::<SearchWordsAnswer>(),
            ),
            ("sketches_answer.schema.json", render::<SketchesAnswer>()),
            ("themes_answer.schema.json", render::<ThemesAnswer>()),
            ("viewer_wire.schema.json", render::<ViewerWire>()),
            ("widening_wire.schema.json", render::<WideningWire>()),
            ("withdrawn_record.schema.json", render::<WithdrawnRecord>()),
        ];
        let write = std::env::var("REPERTOIRE_WASM_WRITE_SCHEMA").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let mut problems = Vec::new();
        for (name, text) in &files {
            let path = dir.join(name);
            if fs::read_to_string(&path).ok().as_deref() == Some(text.as_str()) {
                continue;
            }
            assert!(!(write && ci), "schema write mode is refused in CI");
            if write {
                fs::create_dir_all(&dir).unwrap();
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
            serde_json::to_value(BindingError::InvalidEnvironment).unwrap(),
            serde_json::json!({"type": "InvalidEnvironment"})
        );
        assert_eq!(
            serde_json::to_value(BindingError::StoredInvalid {
                argument: "records".to_owned(),
                index: None
            })
            .unwrap(),
            serde_json::json!({"type": "StoredInvalid", "detail": {"argument": "records"}})
        );
    }

    /// The environment's schema holds exactly the words the core reads.
    #[test]
    fn the_environment_wire_is_the_three_words_the_core_reads() {
        let schema = serde_json::to_value(schema_for!(EnvironmentWire)).unwrap();
        let words: Vec<String> = schema["oneOf"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["const"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(words, ["local", "staging", "production"]);
        for w in &words {
            assert!(repertoire_core::Environment::parse(w).is_ok(), "{w}");
        }
    }
}
