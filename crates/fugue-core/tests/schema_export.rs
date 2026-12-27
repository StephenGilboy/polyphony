//! The JSON Schemas of the wire types, committed under
//! `crates/fugue-core/schema/` for the TypeScript side (FUG-0002).
//!
//! By default the test compares: every rendered schema must equal its
//! committed file byte for byte, no file may be missing, and no other file may
//! be in the directory. To refresh the files after changing a type, run
//!
//! ```text
//! FUGUE_WRITE_SCHEMA=1 cargo test -p fugue-core --test schema_export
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

    use fugue_core::{
        Acknowledgement, Decision, FeaturedList, FugueConfig, FugueError, LatestPage, MyResponses,
        NotFound, Note, PageIndex, PollCounts, Post, PostIndex, PublicAnswer, PublicNote,
        PublicPage, PublicPost, ReactionCounts, Response, SearchPage, SitePage, SorterSchema,
        Withdrawn,
    };
    use schemars::{JsonSchema, schema_for};

    const REFRESH: &str = "FUGUE_WRITE_SCHEMA=1 cargo test -p fugue-core --test schema_export";

    fn render<T: JsonSchema>() -> String {
        let mut json = serde_json::to_string_pretty(&schema_for!(T)).unwrap();
        json.push('\n');
        json
    }

    /// Every exported schema: its file name and its text.
    fn rendered() -> Vec<(&'static str, String)> {
        vec![
            (
                "acknowledgement.schema.json",
                render::<PublicAnswer<Acknowledgement>>(),
            ),
            ("decision.schema.json", render::<Decision>()),
            (
                "featured.schema.json",
                render::<PublicAnswer<FeaturedList>>(),
            ),
            ("fugue_config.schema.json", render::<FugueConfig>()),
            ("fugue_error.schema.json", render::<FugueError>()),
            (
                "my_responses.schema.json",
                render::<PublicAnswer<MyResponses>>(),
            ),
            ("not_found.schema.json", render::<PublicAnswer<NotFound>>()),
            ("note.schema.json", render::<Note>()),
            ("post.schema.json", render::<Post>()),
            ("site_page.schema.json", render::<SitePage>()),
            (
                "poll_counts.schema.json",
                render::<PublicAnswer<PollCounts>>(),
            ),
            (
                "reaction_counts.schema.json",
                render::<PublicAnswer<ReactionCounts>>(),
            ),
            ("latest.schema.json", render::<PublicAnswer<LatestPage>>()),
            ("page_index.schema.json", render::<PageIndex>()),
            ("post_index.schema.json", render::<PostIndex>()),
            (
                "public_note.schema.json",
                render::<PublicAnswer<PublicNote>>(),
            ),
            (
                "public_page.schema.json",
                render::<PublicAnswer<PublicPage>>(),
            ),
            (
                "public_post.schema.json",
                render::<PublicAnswer<PublicPost>>(),
            ),
            ("response.schema.json", render::<Response>()),
            ("search.schema.json", render::<PublicAnswer<SearchPage>>()),
            ("sorter_output.schema.json", render::<SorterSchema>()),
            ("withdrawn.schema.json", render::<PublicAnswer<Withdrawn>>()),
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
        let write = std::env::var("FUGUE_WRITE_SCHEMA").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let outcome = export(&dir, write, ci);
        assert_eq!(
            outcome,
            Ok(Outcome { checked: 22 }),
            "{}",
            outcome.as_ref().err().map_or("", String::as_str)
        );
    }

    /// A fresh directory for one test, under the system temp directory.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(test: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("fugue-schema-{test}-{}", std::process::id()));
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
        assert_eq!(export(&s.0, false, false), Ok(Outcome { checked: 22 }));
        assert_eq!(export(&s.0, false, true), Ok(Outcome { checked: 22 }));
    }

    #[test]
    fn given_a_changed_file_when_compared_then_it_fails_and_names_the_refresh_command() {
        let s = Scratch::filled("changed");
        let path = s.0.join("post.schema.json");
        let mut text = fs::read_to_string(&path).unwrap();
        text.pop(); // only the trailing newline
        fs::write(&path, &text).unwrap();
        let error = export(&s.0, false, false).unwrap_err();
        assert!(error.contains("post.schema.json differs"), "{error}");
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
        fs::remove_file(s.0.join("fugue_error.schema.json")).unwrap();
        let error = export(&s.0, false, false).unwrap_err();
        assert!(
            error.contains("fugue_error.schema.json is missing"),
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
            error.contains("rewrote 22 schema files; review and commit them"),
            "{error}"
        );
        fs::write(s.0.join("post.schema.json"), "{}\n").unwrap();
        let error = export(&s.0, true, false).unwrap_err();
        assert!(error.contains("rewrote 1 schema files"), "{error}");
        assert_eq!(export(&s.0, true, false), Ok(Outcome { checked: 22 }));
        assert_eq!(export(&s.0, false, false), Ok(Outcome { checked: 22 }));
    }
}
