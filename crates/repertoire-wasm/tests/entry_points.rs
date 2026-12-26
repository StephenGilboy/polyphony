//! repertoire-wasm's first entry points as behaviour (REP-0002 PR 2a): the
//! core's checked config and the known Themes come back as envelope
//! values, a synthetic config is refused in production (D-349), every
//! string has a cap that matches the core's own refusal, errors name
//! nothing from the input, and no text makes an export panic. The config is
//! the core's synthetic sample (D-104).

#[cfg(test)]
mod support {

    /// Nothing in use, as an `InUseWire`.
    #[allow(dead_code)]
    pub const IN_USE: &str = r#"{"themes":[],"labels":[],"sites":[]}"#;

    /// Nothing in use, as a `LabelsWire`.
    #[allow(dead_code)]
    pub const LABELS: &str = r#"{"used":[],"public":[],"used_sites":[],"public_sites":[]}"#;

    /// A `ConfirmedWire`: the hash the Owner saw and the security tick.
    #[allow(dead_code)]
    pub fn confirmed(hash: &str, security: bool) -> String {
        serde_json::json!({"hash": hash, "security": security, "source": false, "sites": []})
            .to_string()
    }
    pub use repertoire_core::{RepertoireError, Rule};
    pub use serde_json::{Value, json};

    pub const CONFIG: &str =
        include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");

    pub fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    pub fn value(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], true, "{envelope}");
        v["value"].clone()
    }

    pub fn error(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], false, "{envelope}");
        v["error"].clone()
    }

    pub fn refused(argument: &str, problems: &[RepertoireError]) -> Value {
        json!({"type": "Refused", "detail": {"argument": argument, "problems": problems}})
    }

    /// The sample config without its `synthetic` marker, as an Owner's
    /// deployed config would be.
    pub fn deployed_config() -> String {
        let mut v = parse(CONFIG);
        v.as_object_mut().unwrap().remove("synthetic");
        v.to_string()
    }

    /// The core's own checked config, as JSON.
    pub fn core_config(text: &str) -> Value {
        serde_json::to_value(repertoire_core::check_config(text.as_bytes()).unwrap()).unwrap()
    }

    /// The core's own problems with a config.
    pub fn core_problems(text: &str) -> Vec<RepertoireError> {
        repertoire_core::check_config(text.as_bytes()).unwrap_err()
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;
    use repertoire_wasm::{check_config, themes};

    #[test]
    fn given_the_owners_config_when_checked_locally_or_on_staging_then_the_cores_config_comes_back()
    {
        for env in ["local", "staging"] {
            assert_eq!(
                value(&check_config(CONFIG, env)),
                core_config(CONFIG),
                "{env}"
            );
        }
        let deployed = deployed_config();
        for env in ["local", "staging", "production"] {
            assert_eq!(
                value(&check_config(&deployed, env)),
                core_config(&deployed),
                "{env}"
            );
        }
    }

    #[test]
    fn given_an_invalid_config_when_checked_then_the_cores_problems_come_back_naming_the_argument()
    {
        let mut v = parse(CONFIG);
        v["source_labels"] = json!(["# not a label"]);
        v["evidence_hosts"] = json!(["not a host"]);
        let bad = v.to_string();
        let problems = core_problems(&bad);
        assert!(problems.len() >= 2, "{problems:?}");
        assert_eq!(
            error(&check_config(&bad, "staging")),
            refused("config", &problems)
        );
        assert_eq!(
            error(&themes(&bad, "[]", "staging")),
            refused("config", &problems)
        );
    }

    #[test]
    fn given_a_synthetic_config_when_used_in_production_then_refused_as_synthetic_in_deployed() {
        let synthetic = refused(
            "config",
            &[RepertoireError {
                path: "$".to_owned(),
                rule: Rule::SyntheticInDeployed,
            }],
        );
        assert_eq!(error(&check_config(CONFIG, "production")), synthetic);
        assert_eq!(error(&themes(CONFIG, "[]", "production")), synthetic);
    }

    #[test]
    fn given_the_owners_config_when_themes_are_asked_then_the_vocabulary_comes_back_in_its_order() {
        assert_eq!(
            value(&themes(CONFIG, "[]", "local")),
            json!(["ci", "merging", "security-checks", "testing"])
        );
        assert_eq!(
            value(&themes(CONFIG, "[]", "local")),
            core_config(CONFIG)["themes"]
        );
        assert_eq!(
            value(&themes(&deployed_config(), "[]", "production")),
            core_config(CONFIG)["themes"]
        );
    }

    /// REP-0014: the Themes on published Lessons, as the Worker counted
    /// them, come first; the config's follow, each once.
    #[test]
    fn given_themes_in_use_when_themes_are_asked_then_they_come_first_and_the_configs_follow() {
        assert_eq!(
            value(&themes(CONFIG, r#"["testing","flaky-checks"]"#, "local")),
            json!([
                "testing",
                "flaky-checks",
                "ci",
                "merging",
                "security-checks"
            ])
        );
    }

    #[test]
    fn given_an_environment_that_isnt_exactly_one_of_the_three_words_then_invalid_environment() {
        for bad in [
            "",
            "Production",
            "prod",
            "\"production\"",
            " production",
            "production\n",
            "dev",
        ] {
            for out in [check_config(CONFIG, bad), themes(CONFIG, "[]", bad)] {
                assert_eq!(
                    error(&out),
                    json!({"type": "InvalidEnvironment"}),
                    "{bad:?}"
                );
            }
        }
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use proptest::prelude::*;
    use repertoire_core::limits::{MAX_CONFIG_BYTES, MAX_USED_THEMES};
    use repertoire_wasm::{
        add_sketch, approval, approval_form, audience_change, check_config, close_to_agents,
        decline, duplicate_words, framed_proposal, lessons, limits, lookup, my_proposal, oversized,
        proposal_summary, proposal_view, propose, publish, rewiden, sketch_expired, sketches,
        themes, withdraw,
    };

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    fn padded(text: &str, len: usize) -> String {
        format!("{text}{}", " ".repeat(len - text.len()))
    }

    /// At its cap a config is read by the core; one byte over, the answer
    /// is the core's own `too_large` for that argument, and the same answer
    /// `oversized` gives TypeScript without the input.
    #[test]
    fn given_a_config_at_and_one_byte_over_its_cap_then_read_and_refused_with_the_cores_answer() {
        for entry in ["check_config", "themes"] {
            let n = cap(entry, "config");
            assert_eq!(n, MAX_CONFIG_BYTES);
            let at = padded(CONFIG, n);
            assert_eq!(parse(&check_config(&at, "local"))["ok"], true);
            assert_eq!(parse(&themes(&at, "[]", "local"))["ok"], true);
            let over = padded(CONFIG, n + 1);
            let answer = refused("config", &core_problems(&over));
            assert_eq!(
                answer,
                refused(
                    "config",
                    &[RepertoireError {
                        path: "$".to_owned(),
                        rule: Rule::TooLarge
                    }]
                )
            );
            let out = if entry == "themes" {
                themes(&over, "[]", "local")
            } else {
                check_config(&over, "local")
            };
            assert_eq!(error(&out), answer, "{entry}");
            assert_eq!(error(&oversized(entry, "config")), answer, "{entry}");
        }
    }

    /// The environment's cap is its longest word; past it, the answer is
    /// `InvalidEnvironment`, the same as any other wrong word. The config
    /// is held to its cap first, in argument order.
    #[test]
    fn given_an_environment_over_its_cap_then_invalid_environment_after_the_config_cap() {
        for entry in ["check_config", "themes"] {
            let n = cap(entry, "environment");
            assert_eq!(n, "production".len());
            let long = "production".repeat(2);
            let out = if entry == "themes" {
                themes(CONFIG, "[]", &long)
            } else {
                check_config(CONFIG, &long)
            };
            assert_eq!(error(&out), json!({"type": "InvalidEnvironment"}));
            assert_eq!(
                error(&oversized(entry, "environment")),
                json!({"type": "InvalidEnvironment"})
            );
            let over = padded(CONFIG, cap(entry, "config") + 1);
            assert_eq!(
                error(&check_config(&over, &long))["detail"]["problems"][0]["rule"],
                "too_large"
            );
        }
    }

    /// A refused config names paths and rules only: no private term, Theme
    /// or label it held comes back.
    #[test]
    fn given_a_refused_config_then_the_error_holds_nothing_from_it() {
        let marker = "Zq Marker Seven";
        let mut v = parse(CONFIG);
        v["private_terms"] = json!([marker, ""]);
        v["themes"] = json!(["Zq-Marker-Theme"]);
        v["source_labels"] = json!([marker.repeat(10)]);
        v["unknown_zq_marker_key"] = json!(marker);
        let bad = v.to_string();
        for out in [check_config(&bad, "local"), themes(&bad, "[]", "local")] {
            let e = error(&out);
            assert_eq!(e["type"], "Refused");
            let lower = out.to_lowercase();
            assert!(!lower.contains("zq"), "{out}");
            assert!(!lower.contains("marker"), "{out}");
        }
    }

    /// The checked config is the Worker's own and goes back to it whole; a
    /// log line is the Worker's business. But the private terms never come
    /// back from `themes`.
    #[test]
    fn given_a_config_with_private_terms_when_themes_are_asked_then_no_private_term_comes_back() {
        let out = themes(CONFIG, "[]", "local");
        assert!(!out.contains("Project Placeholder"), "{out}");
        assert!(!out.contains("Example project"), "{out}");
    }

    /// The Themes in use are stored rows: one the core couldn't have
    /// written is a tampered row, named by its place and never shown.
    #[test]
    fn given_a_theme_in_use_the_core_would_not_write_then_stored_invalid_with_nothing_from_it() {
        for bad in ["Zq Marker", "", "-zq", "zq_marker", &"z".repeat(41)] {
            let out = themes(CONFIG, &json!(["ci", bad]).to_string(), "local");
            assert_eq!(
                error(&out),
                json!({"type": "StoredInvalid", "detail": {"argument": "used", "index": 1}}),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn given_used_themes_that_are_no_list_of_text_then_invalid_wire() {
        for bad in ["", "{}", "null", "[1]", r#""ci""#, "[[]]"] {
            assert_eq!(
                error(&themes(CONFIG, bad, "local")),
                json!({"type": "InvalidWire", "detail": {"argument": "used"}}),
                "{bad}"
            );
        }
    }

    /// The most Themes one call takes fit under the argument's cap at
    /// their longest; one more is `TooLarge`, as a list over its cap is.
    #[test]
    fn given_the_most_themes_in_use_and_one_more_then_read_and_too_large() {
        let longest = |n: usize| -> Vec<String> { (0..n).map(|i| format!("{i:0>40}")).collect() };
        let at = json!(longest(MAX_USED_THEMES)).to_string();
        assert!(at.len() <= cap("themes", "used"));
        let listed = value(&themes(CONFIG, &at, "local"));
        assert_eq!(listed.as_array().unwrap().len(), MAX_USED_THEMES + 4);
        let too_large = json!({"type": "TooLarge", "detail": {"argument": "used"}});
        let short: Vec<String> = (0..=MAX_USED_THEMES).map(|i| i.to_string()).collect();
        let over = padded("[]", cap("themes", "used") + 1);
        for list in [json!(short).to_string(), over] {
            assert_eq!(error(&themes(CONFIG, &list, "local")), too_large);
        }
        assert_eq!(error(&oversized("themes", "used")), too_large);
    }

    #[test]
    fn given_an_unknown_entry_or_argument_then_oversized_answers_unknown_entry() {
        for (e, a) in [
            ("check_config", "draft"),
            ("", ""),
            ("limits", "x"),
            ("themes", "themes"),
            ("oversized", "entry"),
        ] {
            assert_eq!(
                error(&oversized(e, a)),
                json!({"type": "UnknownEntry"}),
                "{e}.{a}"
            );
        }
        let long = "x".repeat(cap("oversized", "entry") + 1);
        assert_eq!(
            error(&oversized(&long, "config")),
            json!({"type": "UnknownEntry"})
        );
        assert_eq!(
            error(&oversized("themes", &long)),
            json!({"type": "UnknownEntry"})
        );
    }

    /// The committed export list equals the `#[wasm_bindgen]` items in the
    /// source (so nothing else, no test hook and no trap, is exported), and
    /// every string argument of every export has a cap in `limits()`.
    #[test]
    fn exports_txt_lists_every_export_and_every_string_argument_has_a_cap() {
        let committed =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/exports.txt")).unwrap();
        let committed: Vec<&str> = committed
            .lines()
            .filter(|l| !l.trim().is_empty() && !l.starts_with('#'))
            .collect();
        let found = exported_from_source();
        let lines: Vec<String> = found
            .iter()
            .map(|(e, a)| format!("{e}: {}", a.join(" ")).trim_end().to_owned())
            .collect();
        assert_eq!(
            lines, committed,
            "exports.txt must list every export and its string arguments"
        );
        let caps = parse(&limits());
        let mut counted = 0;
        for (entry, args) in &found {
            for a in args {
                assert!(
                    caps["bytes"][entry][a].is_u64(),
                    "{entry}.{a} has no cap in limits()"
                );
                counted += 1;
            }
        }
        let listed: usize = caps["bytes"]
            .as_object()
            .unwrap()
            .values()
            .map(|m| m.as_object().unwrap().len())
            .sum();
        assert_eq!(
            listed, counted,
            "limits() lists a cap for an argument that isn't exported"
        );
    }

    fn exported_from_source() -> Vec<(String, Vec<String>)> {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = Vec::new();
        for f in std::fs::read_dir(dir).unwrap() {
            let path = f.unwrap().path();
            // Flat on purpose: a module folder would need walking here.
            assert!(path.is_file(), "{} is a folder under src/", path.display());
            let text = std::fs::read_to_string(path).unwrap();
            let mut pending = false;
            // A signature rustfmt wraps is joined back into one line.
            let mut joined: Vec<String> = Vec::new();
            for line in text.lines().map(str::trim) {
                match joined.last_mut() {
                    Some(last) if last.starts_with("pub fn ") && !last.ends_with('{') => {
                        if !last.ends_with('(') {
                            last.push(' ');
                        }
                        last.push_str(line);
                    }
                    _ => joined.push(line.to_owned()),
                }
            }
            for line in joined.iter().map(|l| l.replace(", )", ")")) {
                let line = line.as_str();
                if line.starts_with("#[wasm_bindgen") {
                    pending = true;
                } else if pending && line.starts_with("pub fn ") {
                    let name = &line["pub fn ".len()..line.find('(').unwrap()];
                    let params = &line[line.find('(').unwrap() + 1..line.rfind(')').unwrap()];
                    let strings = params
                        .split(',')
                        .map(str::trim)
                        .filter(|p| p.ends_with("&str") || p.ends_with("String"))
                        .map(|p| p.split(':').next().unwrap().trim().to_owned())
                        .collect();
                    assert!(!params.contains("self"), "{name}: no handles");
                    out.push((name.to_owned(), strings));
                    pending = false;
                } else if pending && !line.starts_with("///") && !line.starts_with("#[") {
                    panic!("#[wasm_bindgen] on something other than a pub fn: {line}");
                }
            }
        }
        out.sort();
        out
    }

    const SKETCH: &str = r#"{"shelf":"gate-work","title":"Gate timings","text":"Notes."}"#;
    const HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";
    const WIDENING: &str =
        r#"{"hash":"0000000000000000000000000000000000000000000000000000000000000000","sites":[]}"#;
    /// The Owner's own import, with no agent's Proposal beside it, as an
    /// `OriginWire`.
    const IMPORTED: &str = r#"{"made_by":"import","agents":[]}"#;

    const CONTEXT: &str = r#"{"tool_names":[],"client_id":"c_9","random":"00000000000000ff","today":"2026-12-21","environment":"local","made_by":"import"}"#;

    fn envelope(text: &str) -> bool {
        serde_json::from_str::<Value>(text).is_ok_and(|v| v["ok"].is_boolean())
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        /// Any text in any argument of any export: an envelope, never a panic.
        #[test]
        fn any_text_into_any_export_gives_an_envelope(s in any::<String>()) {
            for out in [
                check_config(&s, "local"), check_config(CONFIG, &s),
                themes(&s, "[]", "staging"), themes(CONFIG, &s, "local"),
                themes(CONFIG, "[]", &s),
                oversized(&s, "config"), oversized("themes", &s),
                lessons(&s, "[]", "[]", "2026-12-21", "local"),
                lessons(r#"{"chat":{}}"#, &s, "[]", "2026-12-21", "local"),
                lessons(r#"{"chat":{}}"#, "[]", &s, "2026-12-21", "local"),
                lessons(r#"{"chat":{}}"#, "[]", "[]", &s, "local"),
                lessons(r#"{"chat":{}}"#, "[]", "[]", "2026-12-21", &s),
                lookup(&s, "L-0000000001", "[]", "local"),
                lookup(r#"{"owner":{}}"#, &s, "[]", "local"),
                lookup(r#"{"owner":{}}"#, "L-0000000001", &s, "local"),
                lookup(r#"{"owner":{}}"#, "L-0000000001", "[]", &s),
                add_sketch(&s, SKETCH, CONTEXT),
                add_sketch(CONFIG, &s, CONTEXT),
                add_sketch(CONFIG, SKETCH, &s),
                sketches(&s, "local"),
                sketches("[]", &s),
                propose(&s, "{}", "[]", IN_USE, CONTEXT),
                propose(CONFIG, &s, "[]", IN_USE, CONTEXT),
                propose(CONFIG, "{}", &s, IN_USE, CONTEXT),
                propose(CONFIG, "{}", "[]", &s, CONTEXT),
                propose(CONFIG, "{}", "[]", IN_USE, &s),
                my_proposal(&s, "{}", IN_USE, "local"),
                my_proposal(CONFIG, &s, IN_USE, "local"),
                my_proposal(CONFIG, "{}", &s, "local"),
                my_proposal(CONFIG, "{}", IN_USE, &s),
                close_to_agents(&s, "[]", "local"),
                close_to_agents("[]", &s, "local"),
                close_to_agents("[]", "[]", &s),
                proposal_summary(&s, "{}", "[]", "[]", IN_USE, "[]", "local"),
                proposal_summary(CONFIG, &s, "[]", "[]", IN_USE, "[]", "local"),
                proposal_summary(CONFIG, "{}", &s, "[]", IN_USE, "[]", "local"),
                proposal_summary(CONFIG, "{}", "[]", &s, IN_USE, "[]", "local"),
                proposal_summary(CONFIG, "{}", "[]", "[]", IN_USE, "[]", &s),
                duplicate_words(&s, "local"),
                duplicate_words("{}", &s),
                framed_proposal(&s, "{}", "[]", IN_USE, "local"),
                framed_proposal(CONFIG, &s, "[]", IN_USE, "local"),
                framed_proposal(CONFIG, "{}", &s, IN_USE, "local"),
                framed_proposal(CONFIG, "{}", "[]", IN_USE, &s),
                decline(&s, "wrong", "local"),
                decline("{}", &s, "local"),
                decline("{}", "wrong", &s),
                approval_form(&s, "[]", "[]", IN_USE, IN_USE, IMPORTED, "local"),
                approval_form(CONFIG, &s, "[]", IN_USE, IN_USE, IMPORTED, "local"),
                approval_form(CONFIG, "[]", &s, IN_USE, IN_USE, IMPORTED, "local"),
                approval_form(CONFIG, "[]", "[]", IN_USE, IN_USE, IMPORTED, &s),
                audience_change(CONFIG, &s, "public", IN_USE, "local"),
                audience_change(CONFIG, "{}", &s, IN_USE, "local"),
                audience_change(CONFIG, "{}", "public", IN_USE, &s),
                rewiden(&s, "{}", "public", WIDENING, IN_USE, "local"),
                rewiden(CONFIG, &s, "public", WIDENING, IN_USE, "local"),
                rewiden(CONFIG, "{}", &s, WIDENING, IN_USE, "local"),
                rewiden(CONFIG, "{}", "public", &s, IN_USE, "local"),
                rewiden(CONFIG, "{}", "public", WIDENING, &s, "local"),
                rewiden(CONFIG, "{}", "public", WIDENING, IN_USE, &s),
                proposal_summary(CONFIG, "{}", "[]", "[]", &s, "[]", "local"),
                proposal_summary(CONFIG, "{}", "[]", "[]", IN_USE, &s, "local"),
                framed_proposal(CONFIG, "{}", "[]", &s, "local"),
                approval_form(CONFIG, "[]", "[]", &s, IN_USE, IMPORTED, "local"),
                approval_form(CONFIG, "[]", "[]", IN_USE, IN_USE, &s, "local"),
                approval_form(CONFIG, "[]", "[]", IN_USE, &s, IMPORTED, "local"),
                audience_change(&s, "{}", "public", IN_USE, "local"),
                audience_change(CONFIG, "{}", "public", &s, "local"),
                proposal_view(&s, "local"),
                proposal_view("{}", &s),
                approval(&s, "{}", "public", "[]", LABELS, "local"),
                approval(CONFIG, &s, "public", "[]", LABELS, "local"),
                approval(CONFIG, "{}", &s, "[]", LABELS, "local"),
                approval(CONFIG, "{}", "public", &s, LABELS, "local"),
                approval(CONFIG, "{}", "public", "[]", LABELS, &s),
                publish(&s, "{}", "public", &confirmed(HASH, true), "[]", LABELS, CONTEXT),
                publish(CONFIG, &s, "public", &confirmed(HASH, true), "[]", LABELS, CONTEXT),
                publish(CONFIG, "{}", &s, &confirmed(HASH, true), "[]", LABELS, CONTEXT),
                publish(CONFIG, "{}", "public", &s, "[]", LABELS, CONTEXT),
                publish(CONFIG, "{}", "public", &confirmed(HASH, true), &s, LABELS, CONTEXT),
                publish(CONFIG, "{}", "public", &confirmed(HASH, true), "[]", &s, CONTEXT),
                publish(CONFIG, "{}", "public", &confirmed(HASH, true), "[]", LABELS, &s),
                withdraw(&s, "privacy", "2026-12-21", "local"),
                withdraw("{}", &s, "2026-12-21", "local"),
                withdraw("{}", "privacy", &s, "local"),
                withdraw("{}", "privacy", "2026-12-21", &s),
                sketch_expired(&s, "2026-12-21"),
                sketch_expired("2026-12-21", &s),
            ] {
                prop_assert!(envelope(&out), "{}", out);
            }
        }
    }

    // -- Supply chain.

    fn tree(invert: &str) -> String {
        let out = std::process::Command::new(env!("CARGO"))
            .args([
                "tree",
                "--offline",
                "--locked",
                "-p",
                "repertoire-wasm",
                "-e",
                "features,normal",
                "-i",
                invert,
            ])
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap()
    }

    #[test]
    fn the_wasm_crate_never_turns_on_serde_jsons_raw_value_or_counterpoints_edge_feature() {
        let serde = tree("serde_json");
        assert!(
            serde.contains("serde_json") && !serde.contains("raw_value"),
            "{serde}"
        );
        let cp = tree("counterpoint");
        assert!(
            cp.contains("counterpoint") && !cp.contains("\"edge\""),
            "{cp}"
        );
    }
}
