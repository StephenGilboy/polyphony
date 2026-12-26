//! KIT-0001 parity fixtures: good and bad Release files, each with the answer
//! native Counterpoint gives, as the JSON envelope the WASM wrapper answers
//! with. Committed under
//! `edge/packages/counterpoint/test/fixtures/release_parity.json`; the TS
//! suite runs each through `checkRelease` and requires the same JSON.
//!
//! By default the test compares the built fixtures with the committed file
//! byte for byte. To refresh it, run
//!
//! ```text
//! COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test release_parity
//! ```
//!
//! which writes it and still fails if it changed anything; it is refused when
//! `CI` is set.

#[cfg(test)]
#[path = "common/garden.rs"]
mod garden;

#[cfg(test)]
mod release_parity {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::Release;
    use serde_json::{Value, json};

    use super::garden::{adding, garden, with, without};

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint --test release_parity";

    fn answer(bytes: &[u8]) -> Value {
        match Release::read(bytes) {
            Ok(release) => json!({"ok": true, "value": release}),
            Err(error) => json!({"ok": false, "error": error}),
        }
    }

    /// Files as text, each broken in a way of its own but the first four.
    fn texts() -> Vec<(&'static str, String)> {
        let good = garden().to_string();
        let mut nothing = garden();
        for list in ["storage", "timers", "addresses", "links", "packages"] {
            nothing[list] = json!([]);
        }
        nothing["files"].as_array_mut().unwrap().truncate(1);
        vec![
            ("good", good.clone()),
            (
                "good, laid out",
                serde_json::to_string_pretty(&garden()).unwrap() + "\n",
            ),
            ("good, asking for nothing", nothing.to_string()),
            (
                "good, words outside ASCII",
                with("/name", json!("Jardín \u{1f331}")),
            ),
            ("empty", String::new()),
            ("not an object", "[]".to_owned()),
            ("not JSON", format!("{good},")),
            ("nested too deep", "[".repeat(200)),
            ("a byte order mark", format!("\u{feff}{good}")),
            ("a newer format", with("/format", json!(2))),
            ("an unknown field", adding("", "secrets", json!([]))),
            (
                "a hostile field name",
                adding("", "a\u{202e}\u{0}b", json!(1)),
            ),
            (
                "a repeated field",
                good.replacen("\"format\":1", "\"format\":1,\"kit\":\"9.9.9\"", 1),
            ),
            ("a missing field", without("", "links")),
            ("a built-in name", with("/manifest/motif", json!("tonic"))),
            (
                "another Motif's Tool",
                with("/manifest/tools/0/name", json!("tonic.ask")),
            ),
            (
                "a lone surrogate",
                good.replacen("Garden log", "Garden\\ud800", 1),
            ),
            (
                "a misleading address",
                with("/addresses/0", json!("127.0.0.1/")),
            ),
            (
                "a path outside the release",
                with("/files/1/path", json!("sql/../x.sql")),
            ),
            ("tables with no database", with("/storage", json!([]))),
        ]
    }

    fn fixtures() -> String {
        let mut cases: Vec<Value> = texts()
            .iter()
            .map(|(name, text)| json!({"name": name, "text": text, "out": answer(text.as_bytes())}))
            .collect();
        // Not UTF-8, so given as numbers.
        for (name, bytes) in [
            (
                "a broken character",
                &b"{\"format\":1,\"name\":\"\xff\"}"[..],
            ),
            ("UTF-16", b"{\0}\0\xd8\x00"),
        ] {
            cases.push(json!({"name": name, "bytes": bytes, "out": answer(bytes)}));
        }
        let mut text = serde_json::to_string_pretty(&cases).unwrap();
        text.push('\n');
        text
    }

    fn path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../edge/packages/counterpoint/test/fixtures/release_parity.json")
    }

    #[test]
    fn the_committed_release_parity_fixtures_match_what_counterpoint_answers() {
        let built = fixtures();
        let write = std::env::var("COUNTERPOINT_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let committed = fs::read_to_string(path()).ok();
        if committed.as_deref() == Some(built.as_str()) {
            return;
        }
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            fs::write(path(), &built).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!(
            "{} differs from what Counterpoint answers; to refresh: {REFRESH}",
            path().display()
        );
    }

    #[test]
    fn a_case_is_accepted_exactly_when_its_name_says_good() {
        let cases: Vec<Value> = serde_json::from_str(&fixtures()).unwrap();
        for case in cases {
            let good = case["name"].as_str().unwrap().starts_with("good");
            assert_eq!(case["out"]["ok"], json!(good), "{}", case["name"]);
        }
    }
}
