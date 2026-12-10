//! arpeggio-wasm's entry points as behaviour (ARP-0002): the Rust core's own
//! answers come back as envelope values, stored Boards fail closed, the chat
//! Subject sees Public views at most, every string has a cap that matches the
//! core's own refusal, and no text makes an export panic. Inputs come from
//! the shared parity fixture, by case name, so both sides use one data set.

#[cfg(test)]
mod acceptance {
    use arpeggio_core::RankingError;
    use arpeggio_wasm::{
        check_board, check_options, check_rubric, explain, may_see, publish_check, rank,
    };
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    pub fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    /// The arguments of the fixture case called `name`, as text.
    pub fn args(name: &str) -> Vec<String> {
        let file = parse(include_str!("fixtures/ranking_parity.json"));
        let case = file["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == name)
            .unwrap_or_else(|| panic!("no fixture case {name}"));
        case["args"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a.as_str().unwrap().to_owned())
            .collect()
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

    fn refused(argument: &str, problems: &[RankingError]) -> Value {
        json!({"type": "Refused", "detail": {"argument": argument, "problems": problems}})
    }

    pub fn owner_id() -> String {
        format!("{}w", "o".repeat(42))
    }

    #[test]
    fn given_a_rubric_and_options_when_ranked_through_the_binding_then_the_ranking_is_the_cores() {
        for case in ["rank laptops", "rank songs"] {
            let a = args(case);
            let (r, _) = arpeggio_core::check_rubric(&a[0]).unwrap();
            let o = arpeggio_core::check_options(&r, &a[1]).unwrap();
            assert_eq!(
                rank(&a[0], &a[1]),
                format!(
                    r#"{{"ok":true,"value":{}}}"#,
                    serde_json::to_string(&arpeggio_core::rank(&r, &o)).unwrap()
                )
            );
        }
        let a = args("explain alpha");
        let (r, _) = arpeggio_core::check_rubric(&a[0]).unwrap();
        let o = arpeggio_core::check_options(&r, &a[1]).unwrap();
        let id = arpeggio_core::OptionId::try_from("alpha").unwrap();
        let core = arpeggio_core::explain(&r, &o, &id).unwrap();
        assert_eq!(
            value(&explain(&a[0], &a[1], &a[2])),
            serde_json::to_value(core).unwrap()
        );
    }

    #[test]
    fn given_a_rubric_when_checked_then_its_canonical_form_and_rubric_version_come_back() {
        let a = args("check_rubric laptops");
        let (_, canonical) = arpeggio_core::check_rubric(&a[0]).unwrap();
        let canonical = String::from_utf8(canonical.into_vec()).unwrap();
        let version = URL_SAFE_NO_PAD.encode(Sha256::digest(canonical.as_bytes()));
        assert_eq!(
            check_rubric(&a[0]),
            format!(
                r#"{{"ok":true,"value":{{"rubric":{canonical},"rubric_version":"{version}"}}}}"#
            )
        );
    }

    #[test]
    fn given_an_invalid_rubric_when_checked_through_the_binding_then_the_cores_problems_come_back_as_a_value()
     {
        for case in [
            "check_rubric several problems",
            "check_rubric duplicate key",
            "check_rubric minus zero",
            "check_rubric exponent",
            "check_rubric reserved key",
            "check_rubric not json",
        ] {
            let a = args(case);
            let core = arpeggio_core::check_rubric(&a[0]).unwrap_err();
            assert!(!core.is_empty());
            assert_eq!(
                error(&check_rubric(&a[0])),
                refused("rubric", &core),
                "{case}"
            );
            assert_eq!(
                error(&rank(&a[0], "[]")),
                refused("rubric", &core),
                "{case}"
            );
        }
        let a = args("check_rubric several problems");
        assert!(arpeggio_core::check_rubric(&a[0]).unwrap_err().len() >= 3);
    }

    #[test]
    fn given_invalid_options_or_an_unknown_option_then_the_argument_is_named() {
        let a = args("check_options unknown criterion");
        let (r, _) = arpeggio_core::check_rubric(&a[0]).unwrap();
        let core = arpeggio_core::check_options(&r, &a[1]).unwrap_err();
        assert_eq!(
            error(&check_options(&a[0], &a[1])),
            refused("options", &core)
        );
        let a = args("explain unknown option");
        let e = error(&explain(&a[0], &a[1], &a[2]));
        assert_eq!(e["detail"]["argument"], "option");
        assert_eq!(e["detail"]["problems"][0]["rule"], "unknown_option");
    }

    #[test]
    fn given_a_stored_board_that_fails_its_check_when_read_then_stored_board_invalid_with_nothing_from_it()
     {
        let a = args("may_see bad stored board");
        let own = owner_id();
        for envelope in [
            may_see(&a[0], &own, "arpeggio:read_private", &own),
            publish_check(&a[0]),
        ] {
            assert_eq!(
                envelope,
                r#"{"ok":false,"error":{"type":"StoredBoardInvalid"}}"#
            );
        }
        // The Owner's own write still gets every problem.
        let e = error(&check_board(&a[0]));
        assert_eq!(e["detail"]["argument"], "board");
        assert!(e["detail"]["problems"].as_array().unwrap().len() >= 2);
    }

    #[test]
    fn given_a_board_that_passes_publish_check_then_the_result_is_the_checked_public_board() {
        let a = args("publish_check public");
        let board = arpeggio_core::check_board(&a[0]).unwrap();
        let view = arpeggio_core::public_view(&board);
        assert_eq!(arpeggio_core::publish_check(&view), Ok(()));
        assert_eq!(
            value(&publish_check(&a[0])),
            serde_json::to_value(view).unwrap()
        );
        let a = args("publish_check phone number");
        let e = error(&publish_check(&a[0]));
        assert_eq!(e["type"], "Refused");
        assert_eq!(e["detail"]["problems"][0]["rule"], "phone_number");
        assert!(e["detail"]["problems"][0].get("sample").is_none());
    }

    #[test]
    fn given_a_chat_caller_when_may_see_runs_then_the_public_view_at_most_and_more_scopes_are_invalid()
     {
        let a = args("may_see chat public");
        assert_eq!(
            value(&may_see(&a[0], &a[1], &a[2], &a[3]))["view"]["view"],
            "public"
        );
        let a = args("may_see chat private");
        assert_eq!(
            value(&may_see(&a[0], &a[1], &a[2], &a[3])),
            json!({"view": null})
        );
        for case in ["may_see chat read_private", "may_see near-miss scope"] {
            let a = args(case);
            assert_eq!(
                may_see(&a[0], &a[1], &a[2], &a[3]),
                r#"{"ok":false,"error":{"type":"InvalidScopes"}}"#
            );
        }
        let a = args("may_see owner private");
        assert_eq!(
            value(&may_see(&a[0], &a[1], &a[2], &a[3]))["view"]["view"],
            "owner"
        );
    }
}

#[cfg(test)]
mod security {
    use super::acceptance::{args, error, owner_id, parse};
    use arpeggio_core::limits::{MAX_BOARD_BYTES, MAX_OPTIONS_BYTES, MAX_RUBRIC_BYTES};
    use arpeggio_wasm::{
        check_board, check_options, check_rubric, explain, limits, may_see, oversized,
        publish_check, rank,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    fn padded(text: &str, len: usize) -> String {
        format!("{text}{}", " ".repeat(len - text.len()))
    }

    #[test]
    fn given_bad_config_or_callers_then_the_error_names_nothing_from_the_input() {
        let a = args("may_see owner private");
        let own = owner_id();
        let secret = format!("{}B", "q".repeat(42));
        for (envelope, kind) in [
            (may_see(&a[0], &own, &a[2], &secret), "InvalidOwner"),
            (may_see(&a[0], &own, &a[2], ""), "InvalidOwner"),
            (may_see(&a[0], &secret, &a[2], &own), "InvalidSubject"),
            (may_see(&a[0], &own, "qqqq qqqq", &own), "InvalidScopes"),
        ] {
            assert_eq!(error(&envelope), json!({"type": kind}));
            assert!(
                !envelope.contains("qqqq") && !envelope.contains(&own),
                "{envelope}"
            );
        }
    }

    /// The core's caps, and the one byte more that the core refuses, are the
    /// binding's: at the cap the input is read, one over it gives exactly
    /// what `oversized` gives and the core's own `too_large`.
    #[test]
    fn given_input_at_and_one_byte_over_each_cap_then_read_and_refused_with_the_cores_answer() {
        let rubric = &args("rank laptops")[0];
        let options = &args("rank laptops")[1];
        let board = &args("publish_check public")[0];
        assert_eq!(cap("check_rubric", "rubric"), MAX_RUBRIC_BYTES);
        assert_eq!(cap("rank", "options"), MAX_OPTIONS_BYTES);
        assert_eq!(cap("check_board", "board"), MAX_BOARD_BYTES);
        let over_rubric = padded(rubric, MAX_RUBRIC_BYTES + 1);
        let core = arpeggio_core::check_rubric(&over_rubric).unwrap_err();
        assert_eq!(core[0].rule, arpeggio_core::Rule::TooLarge);
        assert_eq!(
            error(&check_rubric(&over_rubric)),
            json!({"type": "Refused", "detail": {"argument": "rubric", "problems": core}})
        );
        for (entry, argument, at, over) in [
            (
                "check_rubric",
                "rubric",
                check_rubric(&padded(rubric, MAX_RUBRIC_BYTES)),
                check_rubric(&over_rubric),
            ),
            (
                "rank",
                "rubric",
                rank(&padded(rubric, MAX_RUBRIC_BYTES), options),
                rank(&over_rubric, options),
            ),
            (
                "rank",
                "options",
                rank(rubric, &padded(options, MAX_OPTIONS_BYTES)),
                rank(rubric, &padded(options, MAX_OPTIONS_BYTES + 1)),
            ),
            (
                "check_options",
                "options",
                check_options(rubric, &padded(options, MAX_OPTIONS_BYTES)),
                check_options(rubric, &padded(options, MAX_OPTIONS_BYTES + 1)),
            ),
            (
                "explain",
                "option",
                explain(rubric, options, "alpha"),
                explain(rubric, options, &"a".repeat(cap("explain", "option") + 1)),
            ),
            (
                "check_board",
                "board",
                check_board(&padded(board, MAX_BOARD_BYTES)),
                check_board(&padded(board, MAX_BOARD_BYTES + 1)),
            ),
            (
                "publish_check",
                "board",
                publish_check(&padded(board, MAX_BOARD_BYTES)),
                publish_check(&padded(board, MAX_BOARD_BYTES + 1)),
            ),
        ] {
            assert_eq!(parse(&at)["ok"], true, "{entry}.{argument} at its cap");
            assert_eq!(
                over,
                oversized(entry, argument),
                "{entry}.{argument} over its cap"
            );
        }
        let own = owner_id();
        let a = args("may_see owner private");
        assert_eq!(cap("may_see", "subject"), own.len());
        assert_eq!(cap("may_see", "owner"), own.len());
        let long = format!("{own} ");
        let scopes = "arpeggio:read ".repeat(cap("may_see", "scopes"));
        for (argument, over, kind) in [
            (
                "board",
                may_see(&padded(&a[0], MAX_BOARD_BYTES + 1), &own, &a[2], &own),
                "StoredBoardInvalid",
            ),
            (
                "subject",
                may_see(&a[0], &long, &a[2], &own),
                "InvalidSubject",
            ),
            (
                "scopes",
                may_see(&a[0], &own, &scopes, &own),
                "InvalidScopes",
            ),
            ("owner", may_see(&a[0], &own, &a[2], &long), "InvalidOwner"),
        ] {
            assert_eq!(over, oversized("may_see", argument), "{argument}");
            assert_eq!(error(&over), json!({"type": kind}), "{argument}");
        }
        assert_eq!(
            parse(&may_see(&padded(&a[0], MAX_BOARD_BYTES), &own, &a[2], &own))["ok"],
            true
        );
    }

    #[test]
    fn given_an_unknown_entry_or_argument_then_oversized_answers_unknown_entry() {
        for (e, a) in [
            ("rank", "board"),
            ("", ""),
            ("limits", "x"),
            ("may_see", "may_see"),
        ] {
            assert_eq!(error(&oversized(e, a)), json!({"type": "UnknownEntry"}));
        }
        let long = "x".repeat(cap("oversized", "entry") + 1);
        assert_eq!(
            error(&oversized(&long, "board")),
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
            let text = std::fs::read_to_string(f.unwrap().path()).unwrap();
            let mut pending = false;
            for line in text.lines().map(str::trim) {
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
                    panic!("#[wasm_bindgen] on something other than a one-line pub fn: {line}");
                }
            }
        }
        out.sort();
        out
    }

    fn envelope(text: &str) -> bool {
        serde_json::from_str::<Value>(text).is_ok_and(|v| v["ok"].is_boolean())
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        /// Any text in any argument of any export: an envelope, never a panic.
        #[test]
        fn any_text_into_any_export_gives_an_envelope(s in any::<String>()) {
            let own = owner_id();
            let a = args("may_see owner private");
            let r = &args("rank laptops")[0];
            let o = &args("rank laptops")[1];
            for out in [
                check_rubric(&s), check_board(&s), publish_check(&s),
                check_options(&s, o), check_options(r, &s),
                rank(&s, o), rank(r, &s),
                explain(&s, o, "alpha"), explain(r, &s, "alpha"), explain(r, o, &s),
                may_see(&s, &own, &a[2], &own), may_see(&a[0], &s, &a[2], &own),
                may_see(&a[0], &own, &s, &own), may_see(&a[0], &own, &a[2], &s),
                oversized(&s, "board"), oversized("may_see", &s),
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
                "arpeggio-wasm",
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
