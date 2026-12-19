//! The shared parity fixture (REP-0002, started in PR 2a):
//! `tests/fixtures/repertoire_parity.json` holds each case's entry point,
//! its arguments and the envelope text the binding answers. Every argument
//! is a JSON string holding the exact text, so a duplicate key or `-0`
//! survives the file's own parsing. An argument may instead be
//! `{"over_cap": "<entry>.<argument>", "prefix": "<text>"}`: the prefix
//! padded with spaces to one byte over that argument's cap in `limits()`,
//! so no limit number is in the file. `@polyphony/repertoire`'s parity test
//! (PR 4a) reads the same file in place and requires the same text.
//!
//! To refresh, review and commit:
//!
//! ```text
//! REPERTOIRE_WRITE_FIXTURES=1 cargo test -p repertoire-wasm --test parity
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is
//! set. Synthetic data only: the core's sample config (D-104).

#[cfg(test)]
mod parity {
    use std::path::PathBuf;

    use repertoire_wasm::{check_config, limits, oversized, themes};
    use serde_json::{Value, json};

    const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

    fn deployed_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v.as_object_mut().unwrap().remove("synthetic");
        v.to_string()
    }

    fn bad_config() -> String {
        let mut v: Value = serde_json::from_str(CONFIG).unwrap();
        v["themes"] = json!(["Not-A-Theme"]);
        v["shelf_expiry_days"] = json!(-1);
        v.to_string()
    }

    enum Arg {
        Text(String),
        OverCap(&'static str, String),
    }

    fn t(s: impl Into<String>) -> Arg {
        Arg::Text(s.into())
    }

    /// Every case, in order.
    fn cases() -> Vec<(&'static str, &'static str, Vec<Arg>)> {
        let duplicate = CONFIG.replacen("{", r#"{"themes": ["ci"],"#, 1);
        vec![
            ("limits", "limits", vec![]),
            (
                "a synthetic config, locally",
                "check_config",
                vec![t(CONFIG), t("local")],
            ),
            (
                "a synthetic config on staging",
                "check_config",
                vec![t(CONFIG), t("staging")],
            ),
            (
                "a synthetic config in production",
                "check_config",
                vec![t(CONFIG), t("production")],
            ),
            (
                "a deployed config in production",
                "check_config",
                vec![t(deployed_config()), t("production")],
            ),
            (
                "an invalid config",
                "check_config",
                vec![t(bad_config()), t("staging")],
            ),
            (
                "a duplicate key",
                "check_config",
                vec![t(duplicate), t("staging")],
            ),
            ("not JSON", "check_config", vec![t("{"), t("local")]),
            (
                "an unknown environment",
                "check_config",
                vec![t(CONFIG), t("Production")],
            ),
            (
                "a quoted environment",
                "check_config",
                vec![t(CONFIG), t("\"staging\"")],
            ),
            (
                "a config over its cap",
                "check_config",
                vec![
                    Arg::OverCap("check_config.config", CONFIG.to_owned()),
                    t("local"),
                ],
            ),
            (
                "an environment over its cap",
                "check_config",
                vec![
                    t(CONFIG),
                    Arg::OverCap("check_config.environment", "production".to_owned()),
                ],
            ),
            (
                "the Theme vocabulary",
                "themes",
                vec![t(CONFIG), t("local")],
            ),
            (
                "the Theme vocabulary in production",
                "themes",
                vec![t(deployed_config()), t("production")],
            ),
            (
                "the Themes of a synthetic config in production",
                "themes",
                vec![t(CONFIG), t("production")],
            ),
            (
                "the Themes of an invalid config",
                "themes",
                vec![t(bad_config()), t("staging")],
            ),
            (
                "the Themes of a config over its cap",
                "themes",
                vec![Arg::OverCap("themes.config", String::new()), t("local")],
            ),
            (
                "the Themes for an environment over its cap",
                "themes",
                vec![t(CONFIG), Arg::OverCap("themes.environment", String::new())],
            ),
            (
                "oversized config",
                "oversized",
                vec![t("check_config"), t("config")],
            ),
            (
                "oversized environment",
                "oversized",
                vec![t("themes"), t("environment")],
            ),
            (
                "oversized for an unknown argument",
                "oversized",
                vec![t("themes"), t("draft")],
            ),
            (
                "oversized for its own argument",
                "oversized",
                vec![t("oversized"), t("entry")],
            ),
        ]
    }

    fn resolve(arg: &Value) -> Value {
        if arg.get("over_cap").is_none() {
            return arg.clone();
        }
        let (entry, argument) = arg["over_cap"].as_str().unwrap().split_once('.').unwrap();
        let caps: Value = serde_json::from_str(&limits()).unwrap();
        let cap = usize::try_from(caps["bytes"][entry][argument].as_u64().unwrap()).unwrap();
        let mut text = arg["prefix"].as_str().unwrap().to_owned();
        assert!(text.len() <= cap, "the prefix is over the cap already");
        text.push_str(&" ".repeat(cap + 1 - text.len()));
        json!(text)
    }

    fn s(v: &Value) -> &str {
        v.as_str().unwrap()
    }

    /// Calls the export named `entry` with `a`.
    fn call(entry: &str, a: &[Value]) -> String {
        match (entry, a) {
            ("check_config", [c, e]) => check_config(s(c), s(e)),
            ("themes", [c, e]) => themes(s(c), s(e)),
            ("limits", []) => limits(),
            ("oversized", [e, arg]) => oversized(s(e), s(arg)),
            _ => panic!("no export {entry} with {} arguments", a.len()),
        }
    }

    fn path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/repertoire_parity.json")
    }

    fn rendered() -> String {
        let cases: Vec<Value> = cases()
            .into_iter()
            .map(|(name, entry, args)| {
                let args: Vec<Value> = args
                    .into_iter()
                    .map(|a| match a {
                        Arg::Text(s) => json!(s),
                        Arg::OverCap(at, prefix) => json!({"over_cap": at, "prefix": prefix}),
                    })
                    .collect();
                let resolved: Vec<Value> = args.iter().map(resolve).collect();
                json!({"name": name, "entry": entry, "args": args, "envelope": call(entry, &resolved)})
            })
            .collect();
        let mut text =
            serde_json::to_string_pretty(&json!({"count": cases.len(), "cases": cases})).unwrap();
        text.push('\n');
        text
    }

    #[test]
    fn the_committed_fixture_is_what_the_binding_answers_today() {
        let text = rendered();
        let committed = std::fs::read_to_string(path()).unwrap_or_default();
        if committed == text {
            return;
        }
        let write = std::env::var("REPERTOIRE_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            std::fs::write(path(), &text).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!("repertoire_parity.json differs from what the binding answers");
    }

    /// What `@polyphony/repertoire`'s parity test does, from the committed
    /// file alone: every case's envelope, byte for byte, and the same count.
    /// An over-cap case answers what `oversized` answers.
    #[test]
    fn given_the_committed_fixture_when_each_case_runs_then_its_envelope_is_the_same_text() {
        let file: Value = serde_json::from_str(&std::fs::read_to_string(path()).unwrap()).unwrap();
        let cases = file["cases"].as_array().unwrap();
        let count = usize::try_from(file["count"].as_u64().unwrap()).unwrap();
        assert!(count > 0);
        assert_eq!(cases.len(), count);
        let mut ran = 0;
        for case in cases {
            let entry = case["entry"].as_str().unwrap();
            let raw = case["args"].as_array().unwrap();
            let args: Vec<Value> = raw.iter().map(resolve).collect();
            let envelope = case["envelope"].as_str().unwrap();
            assert_eq!(call(entry, &args), envelope, "{}", case["name"]);
            for (arg, over) in raw
                .iter()
                .filter_map(|a| a["over_cap"].as_str().map(|o| (a, o)))
            {
                let (e, a) = over.split_once('.').unwrap();
                assert_eq!(e, entry, "{arg}");
                assert_eq!(oversized(e, a), envelope, "{}", case["name"]);
            }
            ran += 1;
        }
        assert_eq!(ran, count);
    }

    /// No envelope in the fixture carries a private term from the config:
    /// only `check_config`'s own answer, the config the Worker gave, may.
    #[test]
    fn no_envelope_but_the_checked_config_carries_a_private_term() {
        let file: Value = serde_json::from_str(&std::fs::read_to_string(path()).unwrap()).unwrap();
        for case in file["cases"].as_array().unwrap() {
            let envelope = s(&case["envelope"]);
            let checked = case["entry"] == "check_config"
                && serde_json::from_str::<Value>(envelope).unwrap()["ok"] == true;
            if !checked {
                assert!(
                    !envelope.contains("Project Placeholder"),
                    "{}",
                    case["name"]
                );
            }
        }
    }

    /// Every export in `exports.txt` has at least one case.
    #[test]
    fn every_export_has_a_case() {
        let listed = include_str!("../exports.txt");
        let names: Vec<&str> = cases().iter().map(|(_, e, _)| *e).collect();
        for line in listed
            .lines()
            .filter(|l| !l.starts_with('#') && !l.trim().is_empty())
        {
            let entry = line.split(':').next().unwrap();
            assert!(names.contains(&entry), "no parity case for {entry}");
        }
    }
}
