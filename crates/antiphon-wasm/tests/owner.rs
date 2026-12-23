//! ANT-0006 PR 1: the Owner's Corrections and Marks, and what the Owner sees of
//! a Message, through the binding.
//! The core's own answers come back; a stored value that isn't what the core
//! wrote for this Message is refused with nothing from it.

#[cfg(test)]
mod owner {
    use antiphon_wasm::{
        accept_message, correct, in_effect, inbox_entry, limits, marked_sender, oversized,
        owner_view, standing, triage,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const VOCABULARY: &str = include_str!("../../../development/samples/antiphon-vocabulary.json");
    const MARKER: &str = "zq-marker-7731";

    fn result(envelope: &str, key: &str) -> Value {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert!(v.get(key).is_some(), "{envelope}");
        v[key].clone()
    }

    fn value(envelope: &str) -> Value {
        result(envelope, "value")
    }

    fn error(envelope: &str) -> Value {
        result(envelope, "error")
    }

    fn stored(event: &str, sender: &Value) -> String {
        let message = json!({"category": "speaking", "request": "A talk, please.", "name": "Ada Example",
                             "event": event, "date": "2027-02-01", "format": "in_person"});
        let sent = accept_message(VOCABULARY, &message.to_string(), &sender.to_string());
        value(&sent)["stored"].as_str().unwrap().to_owned()
    }

    fn subject() -> String {
        format!("{}w", "a".repeat(42))
    }

    fn mine() -> String {
        stored("Sorting night", &json!({"verified": subject()}))
    }

    fn chat() -> String {
        stored(
            "Sorting night",
            &json!({"chat": format!("{}A", "c".repeat(42))}),
        )
    }

    fn triaged(stored: &str) -> String {
        let answer = triage(
            VOCABULARY,
            stored,
            r#"{"not_run":true}"#,
            r#"{"standing":"known","today":20138}"#,
            r#"{"first_time_cap":"normal"}"#,
        );
        value(&answer)["stored_triage"].as_str().unwrap().to_owned()
    }

    fn corrected(stored: &str, previous: Option<String>, change: &str) -> String {
        value(&correct(VOCABULARY, stored, previous, change))["stored_correction"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    #[test]
    fn given_two_corrections_when_read_with_a_triage_record_then_both_are_in_effect() {
        let s = mine();
        let first = corrected(&s, None, r#"{"priority":"spam"}"#);
        let second = corrected(&s, Some(first), r#"{"category":"question"}"#);
        let now = value(&in_effect(&s, Some(triaged(&s)), Some(second)));
        assert_eq!(now["priority"], json!({"value": "spam", "by": "owner"}));
        assert_eq!(now["category"], json!({"value": "question", "by": "owner"}));
        assert_eq!(now["tags"], json!({"value": [], "by": "triage"}));
    }

    #[test]
    fn given_both_records_then_the_row_and_the_whole_message_show_the_correction() {
        let s = mine();
        let c = corrected(&s, None, r#"{"priority":"low"}"#);
        let row = value(&inbox_entry(&s, Some(triaged(&s)), Some(c.clone())));
        let whole = value(&owner_view(VOCABULARY, &s, Some(triaged(&s)), Some(c)));
        for view in [&row, &whole] {
            assert_eq!(
                view["in_effect"]["priority"],
                json!({"value": "low", "by": "owner"})
            );
        }
        assert!(!row.to_string().contains("A talk, please."));
        assert_eq!(whole["sender_words"]["request"], "A talk, please.");
        assert_eq!(whole["sender_words"]["answers"][0]["label"], "Event name");
    }

    #[test]
    fn given_the_same_change_again_then_the_same_text_comes_back() {
        let s = mine();
        let change = r#"{"priority":"high","tags":[]}"#;
        let once = corrected(&s, None, change);
        assert_eq!(corrected(&s, Some(once.clone()), change), once);
    }

    #[test]
    fn given_neither_record_then_normal_is_in_effect() {
        let now = value(&in_effect(&mine(), None, None));
        assert_eq!(now["priority"], json!({"value": "normal", "by": "default"}));
    }

    #[test]
    fn a_standing_comes_from_the_mark_and_the_handled_messages() {
        assert_eq!(value(&standing("none", true)), "recognised");
        assert_eq!(value(&standing("blocked", true)), "blocked");
        for bad in ["", "Known", MARKER] {
            assert_eq!(
                error(&standing(bad, true)),
                json!({"type": "InvalidWire", "detail": {"argument": "mark"}})
            );
        }
    }

    #[test]
    fn security_given_a_chat_message_then_there_is_no_sender_to_mark() {
        assert_eq!(value(&marked_sender(&mine())), subject());
        assert_eq!(
            error(&marked_sender(&chat())),
            json!({"type": "ChatSender"})
        );
    }

    #[test]
    fn security_given_a_refused_change_then_its_problems_name_the_change() {
        let out = error(&correct(VOCABULARY, &mine(), None, r#"{"tags":["nope"]}"#));
        assert_eq!(out["detail"]["argument"], "change");
        assert_eq!(out["detail"]["problems"][0]["rule"], "unknown_tag");
    }

    #[test]
    fn security_given_a_record_that_is_edited_or_another_messages_then_stored_invalid_with_nothing_from_it()
     {
        let s = mine();
        let other = stored("Another night", &json!({"verified": subject()}));
        let good = corrected(&s, None, r#"{"priority":"low"}"#);
        let edited = good.replace("\"low\"", &format!("\"{MARKER}\""));
        let foreign = corrected(&other, None, r#"{"priority":"low"}"#);
        for bad in [edited, foreign, String::new()] {
            for (argument, out) in [
                (
                    "previous",
                    correct(VOCABULARY, &s, Some(bad.clone()), r#"{"priority":"high"}"#),
                ),
                ("correction", in_effect(&s, None, Some(bad.clone()))),
                ("triage", in_effect(&s, Some(bad.clone()), None)),
                ("stored", in_effect(&bad, None, None)),
                ("correction", inbox_entry(&s, None, Some(bad.clone()))),
                ("triage", inbox_entry(&s, Some(bad.clone()), None)),
                ("stored", inbox_entry(&bad, None, None)),
                (
                    "correction",
                    owner_view(VOCABULARY, &s, None, Some(bad.clone())),
                ),
                (
                    "triage",
                    owner_view(VOCABULARY, &s, Some(bad.clone()), None),
                ),
                ("stored", owner_view(VOCABULARY, &bad, None, None)),
                ("stored", marked_sender(&bad)),
            ] {
                assert_eq!(
                    error(&out),
                    json!({"type": "StoredInvalid", "detail": {"argument": argument}})
                );
            }
        }
        let foreign_triage = in_effect(&s, Some(triaged(&other)), None);
        assert_eq!(error(&foreign_triage)["detail"]["argument"], "triage");
    }

    #[test]
    fn security_given_an_argument_one_byte_over_its_cap_then_oversized_gives_the_same_answer() {
        let s = mine();
        let caps: Value = serde_json::from_str(&limits()).unwrap();
        let over = |entry: &str, argument: &str| {
            let cap = caps["bytes"][entry][argument].as_u64().unwrap();
            " ".repeat(usize::try_from(cap).unwrap() + 1)
        };
        let change = r#"{"priority":"low"}"#;
        for (entry, argument) in [
            ("correct", "vocabulary"),
            ("correct", "stored"),
            ("correct", "previous"),
            ("correct", "change"),
            ("in_effect", "stored"),
            ("in_effect", "triage"),
            ("in_effect", "correction"),
            ("inbox_entry", "stored"),
            ("inbox_entry", "triage"),
            ("inbox_entry", "correction"),
            ("owner_view", "vocabulary"),
            ("owner_view", "stored"),
            ("owner_view", "triage"),
            ("owner_view", "correction"),
            ("standing", "mark"),
            ("marked_sender", "stored"),
        ] {
            let x = over(entry, argument);
            let out = match (entry, argument) {
                ("correct", "vocabulary") => correct(&x, &s, None, change),
                ("correct", "stored") => correct(VOCABULARY, &x, None, change),
                ("correct", "previous") => correct(VOCABULARY, &s, Some(x), change),
                ("correct", _) => correct(VOCABULARY, &s, None, &x),
                ("in_effect", "stored") => in_effect(&x, None, None),
                ("in_effect", "triage") => in_effect(&s, Some(x), None),
                ("in_effect", _) => in_effect(&s, None, Some(x)),
                ("inbox_entry", "stored") => inbox_entry(&x, None, None),
                ("inbox_entry", "triage") => inbox_entry(&s, Some(x), None),
                ("inbox_entry", _) => inbox_entry(&s, None, Some(x)),
                ("owner_view", "vocabulary") => owner_view(&x, &s, None, None),
                ("owner_view", "stored") => owner_view(VOCABULARY, &x, None, None),
                ("owner_view", "triage") => owner_view(VOCABULARY, &s, Some(x), None),
                ("owner_view", _) => owner_view(VOCABULARY, &s, None, Some(x)),
                ("standing", _) => standing(&x, false),
                _ => marked_sender(&x),
            };
            assert_eq!(out, oversized(entry, argument), "{entry}.{argument}");
            if ["previous", "correction", "triage", "stored"].contains(&argument) {
                assert_eq!(
                    error(&out),
                    json!({"type": "StoredInvalid", "detail": {"argument": argument}}),
                    "{entry}.{argument}"
                );
            }
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        #[test]
        fn any_text_into_any_export_gives_an_envelope(x in any::<String>(), b in any::<bool>()) {
            let s = mine();
            for out in [
                correct(&x, &s, None, "{}"), correct(VOCABULARY, &x, None, "{}"),
                correct(VOCABULARY, &s, Some(x.clone()), "{}"), correct(VOCABULARY, &s, None, &x),
                in_effect(&x, None, None), in_effect(&s, Some(x.clone()), None),
                inbox_entry(&x, None, None), inbox_entry(&s, Some(x.clone()), None),
                inbox_entry(&s, None, Some(x.clone())), owner_view(&x, &s, None, None),
                owner_view(VOCABULARY, &x, None, None),
                owner_view(VOCABULARY, &s, Some(x.clone()), None),
                owner_view(VOCABULARY, &s, None, Some(x.clone())),
                in_effect(&s, None, Some(x.clone())), standing(&x, b), marked_sender(&x),
            ] {
                let v: Value = serde_json::from_str(&out).unwrap();
                prop_assert!(v["ok"].is_boolean());
            }
        }
    }
}
