//! The JSON Schemas of the wire types, committed under
//! `crates/counterpoint/schema/` for the TypeScript side (CTR-0003).
//!
//! By default the test compares: every rendered schema must equal its
//! committed file byte for byte, no file may be missing, and no other file may
//! be in the directory. To refresh the files after changing a type, run
//!
//! ```text
//! COUNTERPOINT_WRITE_SCHEMA=1 cargo test -p counterpoint --test schema_export
//! ```
//!
//! which writes them and still fails if it changed anything, so the change is
//! reviewed and committed; it is refused when `CI` is set. No mode passes
//! while the committed files differ from the types.

// Everything sits in a cfg(test) module so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod schema_export {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::{
        AccessIdentity, Answers, BackupDecision, BackupFound, CallFailure, CodeDecision,
        ConfirmationKind, ConfirmationPage, ConfirmationStep, ConfirmationWanted, CouldCall,
        CounterpointError, ElicitResponse, ForgetAllowed, HealthEvent, HealthPolicy,
        HeldRequestState, InboxTry, InputRequired, IsolateBreakers, Lifetimes, LinkState,
        LockdownRequest, LockdownState, LockdownSwitch, LockdownVerdict, MotifHealth, MotifStatus,
        OwnerAttempt, OwnerCodeKind, OwnerCodeUse, OwnerPageCallFacts, OwnerProof, OwnerTotpSource,
        PageBlocks, PagePlan, PanelAnswerCheck, PanelOutcome, PanelOutcomeInput, PanelPolicyFields,
        ProbeAnswer, Registry, Release, RequestBegan, RetentionRecord, RetryInput, Scope,
        ScopeClaims, ScopeRequest, ScopeSet, SnapshotUse, SubjectKind, SubjectRetention,
        ToolManifest, ToolName, ToolResult, UiResource, ViewerTier,
    };
    use schemars::{JsonSchema, schema_for};

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_SCHEMA=1 cargo test -p counterpoint --test schema_export";

    fn render<T: JsonSchema>() -> String {
        let mut json = serde_json::to_string_pretty(&schema_for!(T)).unwrap();
        json.push('\n');
        json
    }

    /// Every exported schema: its file name and its text.
    fn rendered() -> Vec<(&'static str, String)> {
        vec![
            ("access_identity.schema.json", render::<AccessIdentity>()),
            (
                "counterpoint_error.schema.json",
                render::<CounterpointError>(),
            ),
            (
                "confirmation_kind.schema.json",
                render::<ConfirmationKind>(),
            ),
            (
                "confirmation_page.schema.json",
                render::<ConfirmationPage>(),
            ),
            (
                "confirmation_step.schema.json",
                render::<ConfirmationStep>(),
            ),
            (
                "confirmation_wanted.schema.json",
                render::<ConfirmationWanted>(),
            ),
            ("could_call.schema.json", render::<CouldCall>()),
            ("elicit_answers.schema.json", render::<Answers>()),
            ("elicit_response.schema.json", render::<ElicitResponse>()),
            ("elicit_retry_input.schema.json", render::<RetryInput>()),
            ("forget_allowed.schema.json", render::<ForgetAllowed>()),
            (
                "held_request_state.schema.json",
                render::<HeldRequestState>(),
            ),
            ("inbox_try.schema.json", render::<InboxTry>()),
            ("input_required.schema.json", render::<InputRequired>()),
            ("lifetimes.schema.json", render::<Lifetimes>()),
            ("link_state.schema.json", render::<LinkState>()),
            ("lockdown_request.schema.json", render::<LockdownRequest>()),
            ("lockdown_state.schema.json", render::<LockdownState>()),
            ("lockdown_switch.schema.json", render::<LockdownSwitch>()),
            ("lockdown_verdict.schema.json", render::<LockdownVerdict>()),
            ("motif_health.schema.json", render::<MotifHealth>()),
            (
                "motif_health_breakers.schema.json",
                render::<IsolateBreakers>(),
            ),
            (
                "motif_health_call_failure.schema.json",
                render::<CallFailure>(),
            ),
            ("motif_health_event.schema.json", render::<HealthEvent>()),
            ("motif_health_policy.schema.json", render::<HealthPolicy>()),
            (
                "motif_health_probe_answer.schema.json",
                render::<ProbeAnswer>(),
            ),
            ("motif_health_registry.schema.json", render::<Registry>()),
            (
                "motif_health_snapshot_use.schema.json",
                render::<SnapshotUse>(),
            ),
            (
                "motif_health_status.schema.json",
                render::<Vec<MotifStatus>>(),
            ),
            ("owner_attempt.schema.json", render::<OwnerAttempt>()),
            ("panel_answer.schema.json", render::<PanelAnswerCheck>()),
            ("panel_outcome.schema.json", render::<PanelOutcome>()),
            (
                "panel_outcome_input.schema.json",
                render::<PanelOutcomeInput>(),
            ),
            ("panel_page_blocks.schema.json", render::<PageBlocks>()),
            ("panel_page_plan.schema.json", render::<PagePlan>()),
            ("panel_policy.schema.json", render::<PanelPolicyFields>()),
            ("panel_viewer_tier.schema.json", render::<ViewerTier>()),
            (
                "owner_backup_decision.schema.json",
                render::<BackupDecision>(),
            ),
            ("owner_backup_found.schema.json", render::<BackupFound>()),
            (
                "owner_page_call_facts.schema.json",
                render::<OwnerPageCallFacts>(),
            ),
            ("owner_totp_source.schema.json", render::<OwnerTotpSource>()),
            ("owner_code_use.schema.json", render::<OwnerCodeUse>()),
            ("owner_proof.schema.json", render::<OwnerProof>()),
            ("request_began.schema.json", render::<RequestBegan>()),
            ("owner_code_kind.schema.json", render::<OwnerCodeKind>()),
            ("owner_code_decision.schema.json", render::<CodeDecision>()),
            ("release.schema.json", render::<Release>()),
            ("retention_record.schema.json", render::<RetentionRecord>()),
            ("scope.schema.json", render::<Scope>()),
            ("scope_claims.schema.json", render::<ScopeClaims>()),
            ("scope_request.schema.json", render::<ScopeRequest>()),
            ("scope_set.schema.json", render::<ScopeSet>()),
            ("subject_kind.schema.json", render::<SubjectKind>()),
            (
                "subject_retention.schema.json",
                render::<SubjectRetention>(),
            ),
            ("tool_manifest.schema.json", render::<ToolManifest>()),
            ("tool_name.schema.json", render::<ToolName>()),
            ("tool_result.schema.json", render::<ToolResult>()),
            ("ui_resource.schema.json", render::<UiResource>()),
        ]
    }

    /// What a passing run did.
    #[derive(Debug, PartialEq, Eq)]
    struct Outcome {
        checked: usize,
    }

    /// Compares (or, with `write`, writes) the rendered schemas against `dir`.
    /// Fails on any difference in either mode; write mode is refused when `ci`.
    fn export(dir: &Path, write: bool, ci: bool) -> Result<Outcome, String> {
        if write && ci {
            return Err("schema write mode is refused in CI".to_owned());
        }
        let files = rendered();
        let mut problems = Vec::new();
        let mut rewrote = 0;
        for (name, text) in &files {
            let path = dir.join(name);
            let committed = fs::read(&path).ok();
            if committed.as_deref() == Some(text.as_bytes()) {
                continue;
            }
            if write {
                fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                fs::write(&path, text).map_err(|e| e.to_string())?;
                rewrote += 1;
            } else if committed.is_none() {
                problems.push(format!("{name} is missing"));
            } else {
                problems.push(format!("{name} differs from what the types export"));
            }
        }
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries
                .map(|e| e.map(|e| e.file_name()))
                .collect::<Result<Vec<_>, _>>(),
            Err(_) => Ok(Vec::new()),
        }
        .map_err(|e| e.to_string())?;
        for entry in entries {
            let entry = entry.to_string_lossy();
            if !files.iter().any(|(name, _)| *name == entry) {
                problems.push(format!(
                    "{entry} is not an exported schema; remove it by hand"
                ));
            }
        }
        if rewrote > 0 {
            problems.push(format!(
                "rewrote {rewrote} schema files; review and commit them"
            ));
        }
        if problems.is_empty() {
            Ok(Outcome {
                checked: files.len(),
            })
        } else {
            Err(format!(
                "{}\nin {}; to refresh: {REFRESH}",
                problems.join("\n"),
                dir.display()
            ))
        }
    }

    #[test]
    fn the_committed_schema_files_match_what_the_types_export() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("schema");
        let write = std::env::var("COUNTERPOINT_WRITE_SCHEMA").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let outcome = export(&dir, write, ci);
        assert_eq!(
            outcome,
            Ok(Outcome { checked: 58 }),
            "{}",
            outcome.as_ref().err().map_or("", String::as_str)
        );
    }

    /// A fresh directory for one test, under the system temp directory.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(test: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("counterpoint-schema-{test}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        /// A directory holding exactly the current schemas.
        fn filled(test: &str) -> Self {
            let scratch = Self::new(test);
            for (name, text) in rendered() {
                fs::write(scratch.0.join(name), text).unwrap();
            }
            scratch
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn given_matching_files_when_compared_then_it_passes() {
        let s = Scratch::filled("matching");
        assert_eq!(export(&s.0, false, false), Ok(Outcome { checked: 58 }));
        assert_eq!(export(&s.0, false, true), Ok(Outcome { checked: 58 }));
    }

    #[test]
    fn given_a_changed_file_when_compared_then_it_fails_and_names_the_refresh_command() {
        let s = Scratch::filled("changed");
        let path = s.0.join("scope.schema.json");
        let mut text = fs::read_to_string(&path).unwrap();
        text.pop(); // only the trailing newline
        fs::write(&path, &text).unwrap();
        let error = export(&s.0, false, false).unwrap_err();
        assert!(error.contains("scope.schema.json differs"), "{error}");
        assert!(error.contains(REFRESH), "{error}");
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            text,
            "compare mode wrote"
        );
    }

    #[test]
    fn given_a_missing_file_when_compared_then_it_fails() {
        let s = Scratch::filled("missing");
        fs::remove_file(s.0.join("tool_result.schema.json")).unwrap();
        let error = export(&s.0, false, false).unwrap_err();
        assert!(
            error.contains("tool_result.schema.json is missing"),
            "{error}"
        );
    }

    #[test]
    fn given_an_extra_file_when_compared_or_written_then_it_fails_and_the_file_is_kept() {
        let s = Scratch::filled("extra");
        let extra = s.0.join("old.schema.json");
        fs::write(&extra, "{}\n").unwrap();
        for write in [false, true] {
            let error = export(&s.0, write, false).unwrap_err();
            assert!(
                error.contains("old.schema.json is not an exported schema"),
                "{error}"
            );
            assert!(extra.exists());
        }
    }

    #[test]
    fn given_write_mode_in_ci_when_run_then_it_fails_and_writes_nothing() {
        let s = Scratch::new("ci");
        let error = export(&s.0, true, true).unwrap_err();
        assert!(error.contains("refused in CI"), "{error}");
        assert_eq!(fs::read_dir(&s.0).unwrap().count(), 0);
    }

    #[test]
    fn given_write_mode_with_changes_when_run_then_it_writes_and_fails_and_passes_once_nothing_changes()
     {
        let s = Scratch::new("write");
        let error = export(&s.0, true, false).unwrap_err();
        assert!(
            error.contains("rewrote 58 schema files; review and commit them"),
            "{error}"
        );
        fs::write(s.0.join("scope.schema.json"), "{}\n").unwrap();
        let error = export(&s.0, true, false).unwrap_err();
        assert!(error.contains("rewrote 1 schema files"), "{error}");
        assert_eq!(export(&s.0, true, false), Ok(Outcome { checked: 58 }));
        assert_eq!(export(&s.0, false, false), Ok(Outcome { checked: 58 }));
    }

    /// CTR-0003: errors travel to TypeScript adjacently tagged, so the
    /// generated union discriminates on `type` and carries only what the
    /// error already holds (CTR-0002 vetted it for logs).
    #[test]
    fn given_errors_when_serialized_then_they_are_tagged_by_variant_with_their_detail() {
        use counterpoint::{KeyId, MotifId};
        use serde_json::json;
        let cases = [
            (
                CounterpointError::BadSignature,
                json!({"type": "BadSignature"}),
            ),
            (
                CounterpointError::UnknownKey(KeyId::try_from("k1").unwrap()),
                json!({"type": "UnknownKey", "detail": "k1"}),
            ),
            (
                CounterpointError::MalformedClaims("unknown type tag"),
                json!({"type": "MalformedClaims", "detail": "unknown type tag"}),
            ),
            (
                CounterpointError::WrongAudience {
                    expected: MotifId::try_from("echo").unwrap(),
                    got: MotifId::try_from("tonic").unwrap(),
                },
                json!({"type": "WrongAudience", "detail": {"expected": "echo", "got": "tonic"}}),
            ),
            (
                CounterpointError::ClaimsTooLarge { len: 5000 },
                json!({"type": "ClaimsTooLarge", "detail": {"len": 5000}}),
            ),
        ];
        for (error, want) in cases {
            assert_eq!(serde_json::to_value(&error).unwrap(), want);
        }
        let malformed = ToolManifest::from_json("{").unwrap_err();
        assert_eq!(
            serde_json::to_value(&malformed).unwrap(),
            json!({"type": "MalformedManifest", "detail": {"line": 1, "column": 1, "category": "Eof"}})
        );
    }
}
