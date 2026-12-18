//! antiphon-wasm's entry points as behaviour (ANT-0002 PR 1b): the core's
//! own answers come back as envelope values, a send comes back as the
//! Stored Message bytes the core wrote, every string has a cap that matches
//! the core's own refusal, errors name nothing from the input, and no text
//! makes an export panic. The Vocabulary is the neutral sample the repo
//! ships (D-104).

#[cfg(test)]
mod support {
    pub use antiphon_core::{
        Confirmation, ContactError, Rule, Sender, check_message, duplicate_key, read_stored_message,
    };
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    pub const VOCABULARY: &str =
        include_str!("../../../development/samples/antiphon-vocabulary.json");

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

    pub fn refused(argument: &str, problems: &[ContactError]) -> Value {
        json!({"type": "Refused", "detail": {"argument": argument, "problems": problems}})
    }

    pub fn subject_id(c: &str) -> String {
        format!("{}w", c.repeat(42))
    }

    pub fn chat_id(c: &str) -> String {
        format!("{}A", c.repeat(42))
    }

    pub fn verified(c: &str) -> String {
        json!({"verified": subject_id(c)}).to_string()
    }

    pub fn chat(c: &str) -> String {
        json!({"chat": chat_id(c)}).to_string()
    }

    pub fn message() -> String {
        json!({
            "category": "speaking",
            "request": "Would you give a talk at our meetup?",
            "name": "Ada Example",
            "reply_to": "https://example.org/ada",
            "event": "Sorting night",
            "date": "2027-02-01",
            "format": "in_person"
        })
        .to_string()
    }

    pub const REFERENCE: &str = "AN-0000000000000";
}

#[cfg(test)]
mod acceptance {
    use super::support::*;
    use antiphon_wasm::{
        accept_message, acknowledgement, check_vocabulary, intake, public_categories,
    };

    #[test]
    fn given_the_owners_vocabulary_when_checked_then_the_cores_vocabulary_comes_back() {
        let core = antiphon_core::check_vocabulary(VOCABULARY).unwrap();
        assert_eq!(
            value(&check_vocabulary(VOCABULARY)),
            serde_json::to_value(core).unwrap()
        );
    }

    #[test]
    fn given_an_invalid_vocabulary_when_checked_then_the_cores_problems_come_back_naming_the_argument()
     {
        for bad in [
            "{",
            r#"{"categories": [], "tags": [], "x": 1}"#,
            r#"{"categories": 1, "categories": 2}"#,
        ] {
            let core = antiphon_core::check_vocabulary(bad).unwrap_err();
            assert_eq!(
                error(&check_vocabulary(bad)),
                refused("vocabulary", &core),
                "{bad}"
            );
            assert_eq!(
                error(&public_categories(bad)),
                refused("vocabulary", &core),
                "{bad}"
            );
            assert_eq!(
                error(&intake(bad, "{}")),
                refused("vocabulary", &core),
                "{bad}"
            );
            assert_eq!(
                error(&accept_message(bad, &message(), &verified("a"))),
                refused("vocabulary", &core)
            );
        }
    }

    #[test]
    fn given_a_vocabulary_when_a_visitor_asks_then_the_public_categories_are_the_cores() {
        let v = antiphon_core::check_vocabulary(VOCABULARY).unwrap();
        let core = antiphon_core::public_categories(&v);
        assert_eq!(
            value(&public_categories(VOCABULARY)),
            serde_json::to_value(core).unwrap()
        );
    }

    #[test]
    fn given_a_partial_message_when_intake_runs_then_the_cores_step_comes_back() {
        let v = antiphon_core::check_vocabulary(VOCABULARY).unwrap();
        for partial in [
            "{}",
            r#"{"category": "speaking"}"#,
            r#"{"category": "speaking", "request": "Hi"}"#,
        ] {
            let core = antiphon_core::intake(&v, partial).unwrap();
            assert_eq!(
                value(&intake(VOCABULARY, partial)),
                serde_json::to_value(core).unwrap(),
                "{partial}"
            );
        }
        let bad = r#"{"category": "nope"}"#;
        let core = antiphon_core::intake(&v, bad).unwrap_err();
        assert_eq!(error(&intake(VOCABULARY, bad)), refused("partial", &core));
    }

    #[test]
    fn given_a_complete_message_when_sent_then_the_stored_message_and_its_keys_come_back() {
        let v = antiphon_core::check_vocabulary(VOCABULARY).unwrap();
        let m = check_message(&v, &message()).unwrap();
        for (wire, sender) in [
            (
                verified("a"),
                Sender::Verified(SubjectId::try_from(subject_id("a").as_str()).unwrap()),
            ),
            (
                chat("c"),
                Sender::Chat(antiphon_core::ChatSession::try_from(chat_id("c").as_str()).unwrap()),
            ),
        ] {
            let got = value(&accept_message(VOCABULARY, &message(), &wire));
            let stored = read_stored_message(got["stored"].as_str().unwrap().as_bytes()).unwrap();
            assert_eq!(stored.sender(), &sender);
            assert_eq!(stored.confirmation(), Confirmation::Unconfirmed);
            assert!(stored.message() == &m);
            assert_eq!(got["hash"], m.hash().as_str());
            assert_eq!(got["duplicate_key"], duplicate_key(&sender, &m).as_str());
            assert_eq!(got["category"], "speaking");
            assert_eq!(got["form_revision"], m.answers().form_revision().as_str());
        }
    }

    #[test]
    fn given_an_incomplete_message_when_sent_then_the_cores_problems_come_back_and_nothing_is_stored()
     {
        let v = antiphon_core::check_vocabulary(VOCABULARY).unwrap();
        let bad = json!({"category": "speaking", "request": "Hi"}).to_string();
        let core = check_message(&v, &bad).unwrap_err();
        let out = accept_message(VOCABULARY, &bad, &verified("a"));
        assert_eq!(error(&out), refused("message", &core));
        assert!(!out.contains("stored"));
    }

    #[test]
    fn given_a_sent_message_when_acknowledged_then_the_answer_is_the_cores_and_the_same_for_every_sender()
     {
        let v = antiphon_core::check_vocabulary(VOCABULARY).unwrap();
        let category = v.category("speaking").unwrap();
        let reference = antiphon_core::MessageRef::try_from(REFERENCE).unwrap();
        let core = antiphon_core::acknowledgement(category, &reference);
        assert_eq!(
            value(&acknowledgement(VOCABULARY, "speaking", REFERENCE)),
            serde_json::to_value(core).unwrap()
        );
    }

    #[test]
    fn given_an_unknown_category_or_a_bad_reference_when_acknowledged_then_refused() {
        assert_eq!(
            error(&acknowledgement(VOCABULARY, "nope", REFERENCE)),
            json!({"type": "Refused", "detail": {"argument": "category",
                   "problems": [{"path": "$", "rule": "unknown_category"}]}})
        );
        for bad in ["AN-1", "an-0000000000000", "", "AN-0000000000000 "] {
            assert_eq!(
                error(&acknowledgement(VOCABULARY, "speaking", bad)),
                json!({"type": "InvalidReference"}),
                "{bad}"
            );
        }
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use antiphon_core::limits::{MAX_ID_CHARS, MAX_MESSAGE_BYTES, MAX_VOCABULARY_BYTES};
    use antiphon_wasm::{
        accept_message, acknowledgement, check_vocabulary, intake, limits, oversized,
        public_categories,
    };
    use proptest::prelude::*;

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    fn padded(text: &str, len: usize) -> String {
        format!("{text}{}", " ".repeat(len - text.len()))
    }

    /// A sender is exactly one of the two forms, or `InvalidSender`, and the
    /// error holds nothing from it.
    #[test]
    fn given_a_sender_in_any_other_form_when_sent_then_invalid_sender_naming_nothing() {
        let secret = "q".repeat(42);
        for bad in [
            String::new(),
            "{".to_owned(),
            "null".to_owned(),
            json!({}).to_string(),
            json!({"verified": format!("{secret}!")}).to_string(),
            json!({"chat": format!("{secret}!")}).to_string(),
            json!({"subject": subject_id("q")}).to_string(),
            format!(
                r#"{{"verified":"{}","chat":"{}"}}"#,
                subject_id("q"),
                chat_id("q")
            ),
            format!(
                r#"{{"verified":"{}","verified":"{}"}}"#,
                subject_id("q"),
                subject_id("q")
            ),
            json!({"verified": [subject_id("q")]}).to_string(),
            json!(["verified", subject_id("q")]).to_string(),
            json!({"Verified": subject_id("q")}).to_string(),
        ] {
            let out = accept_message(VOCABULARY, &message(), &bad);
            assert_eq!(error(&out), json!({"type": "InvalidSender"}), "{bad}");
            assert!(!out.contains("qqqq"), "{out}");
        }
    }

    /// The sender is checked before the Message, so a bad sender never gets
    /// a Message's problems (which echo samples) back.
    #[test]
    fn given_a_bad_sender_and_a_bad_message_then_only_invalid_sender_comes_back() {
        let out = accept_message(VOCABULARY, r#"{"request": "zq-marker"}"#, "{}");
        assert_eq!(error(&out), json!({"type": "InvalidSender"}));
    }

    #[test]
    fn given_input_at_and_one_byte_over_each_cap_then_read_and_refused_with_the_cores_answer() {
        assert_eq!(cap("check_vocabulary", "vocabulary"), MAX_VOCABULARY_BYTES);
        assert_eq!(cap("accept_message", "message"), MAX_MESSAGE_BYTES);
        assert_eq!(cap("intake", "partial"), MAX_MESSAGE_BYTES);
        assert_eq!(cap("acknowledgement", "category"), MAX_ID_CHARS);
        let over_v = padded(VOCABULARY, MAX_VOCABULARY_BYTES + 1);
        let core = antiphon_core::check_vocabulary(&over_v).unwrap_err();
        assert_eq!(core[0].rule, Rule::TooLarge);
        assert_eq!(
            error(&check_vocabulary(&over_v)),
            refused("vocabulary", &core)
        );
        let at_v = padded(VOCABULARY, MAX_VOCABULARY_BYTES);
        let m = message();
        let s = verified("a");
        for (entry, argument, at, over) in [
            (
                "check_vocabulary",
                "vocabulary",
                check_vocabulary(&at_v),
                check_vocabulary(&over_v),
            ),
            (
                "public_categories",
                "vocabulary",
                public_categories(&at_v),
                public_categories(&over_v),
            ),
            (
                "intake",
                "vocabulary",
                intake(&at_v, "{}"),
                intake(&over_v, "{}"),
            ),
            (
                "intake",
                "partial",
                intake(VOCABULARY, &padded("{}", MAX_MESSAGE_BYTES)),
                intake(VOCABULARY, &padded("{}", MAX_MESSAGE_BYTES + 1)),
            ),
            (
                "accept_message",
                "vocabulary",
                accept_message(&at_v, &m, &s),
                accept_message(&over_v, &m, &s),
            ),
            (
                "accept_message",
                "message",
                accept_message(VOCABULARY, &padded(&m, MAX_MESSAGE_BYTES), &s),
                accept_message(VOCABULARY, &padded(&m, MAX_MESSAGE_BYTES + 1), &s),
            ),
            (
                "accept_message",
                "sender",
                accept_message(VOCABULARY, &m, &padded(&s, cap("accept_message", "sender"))),
                accept_message(
                    VOCABULARY,
                    &m,
                    &padded(&s, cap("accept_message", "sender") + 1),
                ),
            ),
            (
                "acknowledgement",
                "vocabulary",
                acknowledgement(&at_v, "speaking", REFERENCE),
                acknowledgement(&over_v, "speaking", REFERENCE),
            ),
            (
                "acknowledgement",
                "category",
                acknowledgement(VOCABULARY, "speaking", REFERENCE),
                acknowledgement(VOCABULARY, &"a".repeat(MAX_ID_CHARS + 1), REFERENCE),
            ),
            (
                "acknowledgement",
                "reference",
                acknowledgement(VOCABULARY, "speaking", REFERENCE),
                acknowledgement(VOCABULARY, "speaking", &format!("{REFERENCE} ")),
            ),
        ] {
            assert_eq!(
                parse(&at)["ok"],
                true,
                "{entry}.{argument} at its cap: {at}"
            );
            assert_eq!(
                over,
                oversized(entry, argument),
                "{entry}.{argument} over its cap"
            );
        }
        assert_eq!(cap("acknowledgement", "reference"), REFERENCE.len());
        assert_eq!(
            error(&oversized("accept_message", "sender")),
            json!({"type": "InvalidSender"})
        );
        assert_eq!(
            error(&oversized("acknowledgement", "reference")),
            json!({"type": "InvalidReference"})
        );
    }

    #[test]
    fn given_an_unknown_entry_or_argument_then_oversized_answers_unknown_entry() {
        for (e, a) in [
            ("intake", "message"),
            ("", ""),
            ("limits", "x"),
            ("intake", "intake"),
        ] {
            assert_eq!(error(&oversized(e, a)), json!({"type": "UnknownEntry"}));
        }
        let long = "x".repeat(cap("oversized", "entry") + 1);
        assert_eq!(
            error(&oversized(&long, "partial")),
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

    fn envelope(text: &str) -> bool {
        serde_json::from_str::<Value>(text).is_ok_and(|v| v["ok"].is_boolean())
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        /// Any text in any argument of any export: an envelope, never a panic.
        #[test]
        fn any_text_into_any_export_gives_an_envelope(s in any::<String>()) {
            let m = message();
            let v = verified("a");
            for out in [
                check_vocabulary(&s), public_categories(&s),
                intake(&s, "{}"), intake(VOCABULARY, &s),
                accept_message(&s, &m, &v), accept_message(VOCABULARY, &s, &v), accept_message(VOCABULARY, &m, &s),
                acknowledgement(&s, "speaking", REFERENCE), acknowledgement(VOCABULARY, &s, REFERENCE),
                acknowledgement(VOCABULARY, "speaking", &s),
                oversized(&s, "partial"), oversized("intake", &s),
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
                "antiphon-wasm",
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
