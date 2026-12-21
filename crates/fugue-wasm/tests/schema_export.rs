//! The JSON Schemas of the binding's own types: every `*Wire` input, the
//! binding's error, and the outputs `fugue-core` has no schema file for.
//! Committed under `crates/fugue-wasm/schema/` for the TypeScript generator
//! (`edge/packages/fugue/scripts/gen.mjs`), checked byte for byte like the
//! core's. Output schemas come from the core's own `JsonSchema` derives. To
//! refresh:
//!
//! ```text
//! FUGUE_WRITE_SCHEMA=1 cargo test -p fugue-wasm --test schema_export
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is
//! set.

#[cfg(test)]
mod schema_export {
    use std::fs;
    use std::path::Path;

    use fugue_core::{
        Change, ChoiceId, FeedEntry, FloodStep, IndexEntry, LimitAnswer, Reaction, Retention,
        SearchSync, Tallies, UnpublishedEntry, Vote,
    };
    use fugue_wasm::{
        AcceptedResponse, AnswersWire, AppendWire, BindingError, CallSender, CallWire,
        CheckedDraft, CountsWire, CursorKeysWire, FactsWire, FeaturedRowsWire, FloodStateWire,
        GateAnswer, IndexKeyWire, IndexKeysStatus, IndexedNoteWire, Limits, ListedPage, LoggedWire,
        MyResponseWire, NextIndexStatus, NextPageIndexStatus, NoteStateWire, PageQueryWire,
        PageWire, RetentionFactsWire, SearchHitWire, SenderWire, SplitIndex, StoredPostWire,
        TailWire, TallyCountsWire, TextMarkdown,
    };
    use schemars::{JsonSchema, schema_for};

    fn render<T: JsonSchema>() -> String {
        let mut text = serde_json::to_string_pretty(&schema_for!(T)).unwrap();
        text.push('\n');
        text
    }

    fn rendered() -> Vec<(&'static str, String)> {
        vec![
            (
                "accepted_response.schema.json",
                render::<AcceptedResponse>(),
            ),
            ("answers_wire.schema.json", render::<AnswersWire>()),
            ("append_items.schema.json", render::<Vec<AppendWire>>()),
            ("binding_error.schema.json", render::<BindingError>()),
            ("call_sender.schema.json", render::<CallSender>()),
            ("call_wire.schema.json", render::<CallWire>()),
            ("checked_draft.schema.json", render::<CheckedDraft>()),
            ("counts_wire.schema.json", render::<CountsWire>()),
            ("post_diff.schema.json", render::<fugue_core::PostDiff>()),
            ("cursor_keys_wire.schema.json", render::<CursorKeysWire>()),
            ("facts_wire.schema.json", render::<FactsWire>()),
            ("feed_entries.schema.json", render::<Vec<FeedEntry>>()),
            (
                "featured_rows_wire.schema.json",
                render::<FeaturedRowsWire>(),
            ),
            ("flood_state_wire.schema.json", render::<FloodStateWire>()),
            ("flood_step.schema.json", render::<FloodStep>()),
            ("gate_answer.schema.json", render::<GateAnswer>()),
            ("index_entry.schema.json", render::<IndexEntry>()),
            ("index_keys.schema.json", render::<Vec<IndexKeyWire>>()),
            ("index_keys_status.schema.json", render::<IndexKeysStatus>()),
            (
                "indexed_notes.schema.json",
                render::<Vec<IndexedNoteWire>>(),
            ),
            ("next_index_status.schema.json", render::<NextIndexStatus>()),
            (
                "next_page_index_status.schema.json",
                render::<NextPageIndexStatus>(),
            ),
            ("page_diff.schema.json", render::<fugue_core::PageDiff>()),
            ("listed_page.schema.json", render::<Option<ListedPage>>()),
            ("note_states.schema.json", render::<Vec<NoteStateWire>>()),
            ("search_hits.schema.json", render::<Vec<SearchHitWire>>()),
            ("search_sync.schema.json", render::<SearchSync>()),
            ("split_index.schema.json", render::<SplitIndex>()),
            ("stored_posts.schema.json", render::<Vec<StoredPostWire>>()),
            ("limit_answer.schema.json", render::<LimitAnswer>()),
            ("limits.schema.json", render::<Limits>()),
            ("logged_pairs.schema.json", render::<Vec<LoggedWire>>()),
            (
                "my_response_rows.schema.json",
                render::<Vec<MyResponseWire>>(),
            ),
            ("page_query.schema.json", render::<PageQueryWire>()),
            ("page_wire.schema.json", render::<PageWire>()),
            ("poll_tallies.schema.json", render::<Tallies<ChoiceId>>()),
            ("reaction_change.schema.json", render::<Change<Reaction>>()),
            (
                "reaction_tallies.schema.json",
                render::<Tallies<Reaction>>(),
            ),
            ("retention.schema.json", render::<Retention>()),
            (
                "retention_facts_wire.schema.json",
                render::<RetentionFactsWire>(),
            ),
            ("sender_wire.schema.json", render::<SenderWire>()),
            ("tail_wire.schema.json", render::<TailWire>()),
            ("tally_counts_wire.schema.json", render::<TallyCountsWire>()),
            ("text_markdowns.schema.json", render::<Vec<TextMarkdown>>()),
            (
                "unpublished_entry.schema.json",
                render::<UnpublishedEntry>(),
            ),
            ("vote_change.schema.json", render::<Change<Vote>>()),
        ]
    }

    #[test]
    fn the_committed_schema_files_match_what_the_types_export() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("schema");
        let files = rendered();
        let write = std::env::var("FUGUE_WRITE_SCHEMA").is_ok_and(|v| !v.is_empty());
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
    fn the_binding_error_crosses_as_a_tagged_value() {
        let e = BindingError::TooLarge {
            path: "logged".to_owned(),
        };
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            serde_json::json!({"type": "TooLarge", "detail": {"path": "logged"}})
        );
        assert_eq!(
            serde_json::to_value(BindingError::QueryMismatch).unwrap(),
            serde_json::json!({"type": "QueryMismatch"})
        );
    }
}
