//! antiphon-wasm's triage and notification half (ANT-0002 PR 2). Triage
//! decides once and answers the Stored triage record; every later export
//! reads that record back, bound to its Stored Message. No model text
//! reaches the record or the answer, and the caps hold whatever the model
//! says.

#[cfg(test)]
mod support {
    pub use antiphon_core::{
        Confirmation, MessageRef, Sender, Triage, check_message, read_stored_message,
        read_stored_triage, store_message,
    };
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    pub const VOCABULARY: &str =
        include_str!("../../../development/samples/antiphon-vocabulary.json");
    pub const MARKER: &str = "zq-marker-7731";
    pub const REFERENCE: &str = "AN-0000000000000";
    pub const POLICY: &str = r#"{"first_time_cap":"normal"}"#;
    pub const NOTIFY: &str =
        r#"{"flood_on":20,"flood_off":5,"urgent_daily_cap":3,"digest_minute":480}"#;
    pub const NOW: f64 = 29_000_000.0;
    pub const TODAY: u64 = 20_138;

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

    pub fn vocabulary() -> antiphon_core::Vocabulary {
        antiphon_core::check_vocabulary(VOCABULARY).unwrap()
    }

    pub fn verified_sender() -> Sender {
        Sender::Verified(SubjectId::try_from(format!("{}w", "a".repeat(42)).as_str()).unwrap())
    }

    pub fn chat_sender() -> Sender {
        Sender::Chat(
            antiphon_core::ChatSession::try_from(format!("{}A", "c".repeat(42)).as_str()).unwrap(),
        )
    }

    pub fn stored(sender: &Sender, event: &str) -> String {
        let m = check_message(
            &vocabulary(),
            &json!({"category": "speaking", "request": "A talk, please.", "name": "Ada Example",
                    "event": event, "date": "2027-02-01", "format": "in_person"})
            .to_string(),
        )
        .unwrap();
        String::from_utf8(store_message(sender, Confirmation::Unconfirmed, &m)).unwrap()
    }

    pub fn output(priority: &str, spam: bool) -> String {
        let o = json!({"category": "speaking", "tags": [], "priority": priority, "spam": spam,
                       "summary": "A request for a talk"});
        json!({"output": o.to_string()}).to_string()
    }

    pub fn facts(standing: Option<&str>) -> String {
        match standing {
            Some(s) => json!({"standing": s, "today": TODAY}).to_string(),
            None => json!({"today": TODAY}).to_string(),
        }
    }

    pub fn state(flood: bool, already: Value, urgent_sent_today: u32) -> String {
        json!({"flood": {"on": flood, "alert_sent": flood}, "already": already,
               "urgent_sent_today": urgent_sent_today})
        .to_string()
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;
    use antiphon_wasm::{
        check_notify_config, check_policy_config, flood_step, notify, owner_email, triage,
        triage_schema,
    };

    #[test]
    fn given_a_vocabulary_when_the_triage_schema_is_asked_for_then_it_is_closed_over_its_ids() {
        let schema = value(&triage_schema(VOCABULARY));
        assert_eq!(schema["additionalProperties"], false);
        let vocab = vocabulary();
        let cats: Vec<&str> = vocab.categories().iter().map(|c| c.id().as_str()).collect();
        assert_eq!(schema["properties"]["category"]["enum"], json!(cats));
        assert_eq!(
            schema["properties"]["tags"]["items"]["enum"],
            json!(["redistribution"])
        );
        assert_eq!(
            schema["properties"]["tags"]["maxItems"],
            antiphon_core::limits::MAX_SUGGESTED_TAGS
        );
        assert_eq!(
            schema["properties"]["priority"]["enum"],
            json!(["low", "normal", "high", "urgent"])
        );
        assert_eq!(
            schema["properties"]["summary"]["maxLength"],
            antiphon_core::limits::MAX_SUMMARY_CHARS
        );
        let no_tags = r#"{"categories":[{"id":"question","label":"A question","default_suggestion":"low","closing":"Thanks.","form":[],"hints":[]}],"tags":[]}"#;
        let schema = value(&triage_schema(no_tags));
        assert_eq!(schema["properties"]["tags"]["items"]["enum"], json!([]));
        let empty = json!({"category": "question", "tags": [], "priority": "low", "spam": false, "summary": "Hi"});
        let v = antiphon_core::check_vocabulary(no_tags).unwrap();
        assert!(matches!(
            antiphon_core::check_suggestion(&v, &empty.to_string()),
            Triage::Suggested { .. }
        ));
    }

    #[test]
    fn given_a_model_output_when_triaged_then_the_record_reads_back_and_its_decision_is_the_answer()
    {
        let s = stored(&verified_sender(), "Sorting night");
        let got = value(&triage(
            VOCABULARY,
            &s,
            &output("urgent", false),
            &facts(Some("known")),
            POLICY,
        ));
        assert_eq!(got["decision"]["priority"], "urgent");
        let sm = read_stored_message(s.as_bytes()).unwrap();
        let record =
            read_stored_triage(got["stored_triage"].as_str().unwrap().as_bytes(), &sm).unwrap();
        assert_eq!(
            serde_json::to_value(record.decision()).unwrap(),
            got["decision"]
        );
        assert_eq!(
            serde_json::to_value(record.triage()).unwrap(),
            got["triage"]
        );
    }

    #[test]
    fn given_any_model_answer_then_a_chat_sender_is_normal_at_most_and_a_first_time_sender_too() {
        let chat = stored(&chat_sender(), "Sorting night");
        let verified = stored(&verified_sender(), "Sorting night");
        for p in ["urgent", "high"] {
            let got = value(&triage(
                VOCABULARY,
                &chat,
                &output(p, false),
                &facts(None),
                POLICY,
            ));
            assert_eq!(got["decision"]["priority"], "normal");
            let got = value(&triage(
                VOCABULARY,
                &verified,
                &output(p, false),
                &facts(Some("first_time")),
                POLICY,
            ));
            assert_eq!(got["decision"]["priority"], "normal");
        }
        let got = value(&triage(
            VOCABULARY,
            &verified,
            &output("urgent", true),
            &facts(Some("known")),
            POLICY,
        ));
        assert_eq!(got["decision"]["priority"], "spam");
    }

    #[test]
    fn given_triage_not_run_then_the_message_is_normal_and_untriaged() {
        let s = stored(&verified_sender(), "Sorting night");
        let got = value(&triage(
            VOCABULARY,
            &s,
            r#"{"not_run":true}"#,
            &facts(Some("known")),
            POLICY,
        ));
        assert_eq!(got["decision"]["priority"], "normal");
        assert_eq!(
            got["triage"],
            json!({"state": "untriaged", "why": "not_run", "problems": []})
        );
    }

    #[test]
    fn given_a_stored_record_when_notified_then_the_plan_follows_its_priority_and_flood_mode() {
        let s = stored(&verified_sender(), "Sorting night");
        let high = value(&triage(
            VOCABULARY,
            &s,
            &output("high", false),
            &facts(Some("known")),
            POLICY,
        ));
        let t = high["stored_triage"].as_str().unwrap();
        let got = value(&notify(
            VOCABULARY,
            &s,
            t,
            REFERENCE,
            &state(false, Value::Null, 0),
            NOTIFY,
            NOW,
        ));
        assert_eq!(got["plan"]["kind"], json!({"kind": "immediate"}));
        assert!(
            got["email"]["subject"]
                .as_str()
                .unwrap()
                .starts_with("New High Message")
        );
        let flood = value(&notify(
            VOCABULARY,
            &s,
            t,
            REFERENCE,
            &state(true, Value::Null, 0),
            NOTIFY,
            NOW,
        ));
        assert_eq!(flood["plan"]["reason"], "flood_mode");
        assert_eq!(flood["plan"]["kind"]["kind"], "digest");
        assert!(flood.get("email").is_none());
        let again = value(&notify(
            VOCABULARY,
            &s,
            t,
            REFERENCE,
            &state(false, json!({"kind": "immediate"}), 0),
            NOTIFY,
            NOW,
        ));
        assert_eq!(again["plan"]["kind"], json!({"kind": "nothing"}));
    }

    #[test]
    fn given_a_stored_record_when_the_owner_email_is_rendered_then_it_is_the_cores() {
        let s = stored(&verified_sender(), "Sorting night");
        let got = value(&triage(
            VOCABULARY,
            &s,
            &output("high", false),
            &facts(Some("known")),
            POLICY,
        ));
        let t = got["stored_triage"].as_str().unwrap();
        let sm = read_stored_message(s.as_bytes()).unwrap();
        let record = read_stored_triage(t.as_bytes(), &sm).unwrap();
        let v = vocabulary();
        let reference = MessageRef::try_from(REFERENCE).unwrap();
        let core = antiphon_core::render_owner_email(&antiphon_core::EmailInput {
            vocabulary: &v,
            message: sm.message(),
            reference: &reference,
            decision: record.decision(),
            triage: record.triage(),
            confirmation: sm.confirmation(),
        });
        assert_eq!(
            value(&owner_email(VOCABULARY, &s, t, REFERENCE)),
            serde_json::to_value(core).unwrap()
        );
    }

    #[test]
    fn given_arrivals_when_flood_steps_then_the_cores_step_comes_back() {
        let off = json!({"on": false, "alert_sent": false}).to_string();
        let got = value(&flood_step(&off, 21.0, NOTIFY));
        assert_eq!(got["state"]["on"], true);
        assert!(got.get("alert").is_some());
        assert_eq!(value(&flood_step(&off, 20.0, NOTIFY))["state"]["on"], false);
    }

    #[test]
    fn given_configs_when_checked_then_the_cores_answers_come_back() {
        assert_eq!(
            value(&check_policy_config(POLICY)),
            json!({"first_time_cap": "normal"})
        );
        let core = antiphon_core::check_notify_config(NOTIFY).unwrap();
        assert_eq!(
            value(&check_notify_config(NOTIFY)),
            serde_json::to_value(core).unwrap()
        );
        let bad = r#"{"flood_on":1,"flood_off":5,"urgent_daily_cap":3,"digest_minute":480}"#;
        let core = antiphon_core::check_notify_config(bad).unwrap_err();
        assert_eq!(
            error(&check_notify_config(bad)),
            json!({"type": "Refused", "detail": {"argument": "notify", "problems": core}})
        );
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use antiphon_wasm::{
        flood_step, limits, notify, oversized, owner_email, triage, triage_schema,
    };
    use proptest::prelude::*;

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    /// Off-schema and oversized model output, each carrying a marker, leave
    /// no trace of it in the answer or the stored record.
    #[test]
    fn given_hostile_model_output_then_none_of_it_is_stored_or_answered() {
        let s = stored(&verified_sender(), "Sorting night");
        let off = json!({"category": MARKER, "tags": [MARKER], "priority": MARKER, "spam": false, "summary": MARKER});
        let huge = json!({"category": "speaking", "tags": [], "priority": "high", "spam": false,
                          "summary": MARKER.repeat(antiphon_core::limits::MAX_SUGGESTION_BYTES / MARKER.len() + 1)});
        let wrapped = |o: &Value| json!({"output": o.to_string()}).to_string();
        for model in [
            wrapped(&off),
            wrapped(&huge),
            json!({"output": MARKER}).to_string(),
        ] {
            let out = triage(VOCABULARY, &s, &model, &facts(Some("known")), POLICY);
            let got = value(&out);
            assert!(!out.contains(MARKER), "{out}");
            assert_eq!(got["triage"]["state"], "untriaged");
            assert_eq!(got["decision"]["priority"], "normal");
        }
    }

    /// The security line "a model output over its cap ... is Untriaged at
    /// Normal and the output is never copied into WASM": the Worker sends
    /// `{"too_large": true}` for an output over `limits().model_output`.
    #[test]
    fn given_an_output_over_its_cap_when_the_worker_says_too_large_then_untriaged_at_normal() {
        let s = stored(&verified_sender(), "Sorting night");
        let got = value(&triage(
            VOCABULARY,
            &s,
            r#"{"too_large":true}"#,
            &facts(Some("known")),
            POLICY,
        ));
        let untriaged = json!({"state": "untriaged", "why": "schema_miss", "problems": []});
        assert_eq!(got["triage"], untriaged);
        assert_eq!(got["decision"]["priority"], "normal");
        let m = read_stored_message(s.as_bytes()).unwrap();
        let record =
            read_stored_triage(got["stored_triage"].as_str().unwrap().as_bytes(), &m).unwrap();
        assert_eq!(serde_json::to_value(record.triage()).unwrap(), untriaged);
    }

    /// The raw output's cap is the core's, and an output at that cap fits
    /// the model wire however JSON escapes it (six bytes for a control
    /// character), so only a too-long output is ever left out.
    #[test]
    fn the_model_output_cap_is_the_cores_and_an_at_cap_output_fits_the_wire_escaped() {
        let max = antiphon_core::limits::MAX_SUGGESTION_BYTES;
        assert_eq!(parse(&antiphon_wasm::limits())["model_output"], json!(max));
        let worst = json!({"output": "\u{1}".repeat(max)}).to_string();
        assert!(worst.len() <= cap("triage", "model"), "{}", worst.len());
        // And no more room than that: past an escaped at-cap output, the
        // wire would copy in outputs the Worker should send as too_large.
        assert!(cap("triage", "model") < r#"{"output":""}"#.len() + 7 * max);
        let s = stored(&verified_sender(), "Sorting night");
        let got = value(&triage(
            VOCABULARY,
            &s,
            &worst,
            &facts(Some("known")),
            POLICY,
        ));
        assert_eq!(got["decision"]["priority"], "normal");
    }

    #[test]
    fn given_a_model_wire_in_any_other_form_then_invalid_wire_naming_nothing() {
        let s = stored(&verified_sender(), "Sorting night");
        for bad in [
            "{}".to_owned(),
            r#"{"not_run":false}"#.to_owned(),
            json!({"output": 1}).to_string(),
            json!({"output": "x", "not_run": true}).to_string(),
            format!(r#"{{"output":"{MARKER}","output":"x"}}"#),
            json!({"output": "x", "extra": MARKER}).to_string(),
            r#"{"too_large":false}"#.to_owned(),
            json!({"output": "x", "too_large": true}).to_string(),
            json!({"not_run": true, "too_large": true}).to_string(),
        ] {
            let out = triage(VOCABULARY, &s, &bad, &facts(Some("known")), POLICY);
            assert_eq!(
                error(&out),
                json!({"type": "InvalidWire", "detail": {"argument": "model"}}),
                "{bad}"
            );
            assert!(!out.contains(MARKER));
        }
    }

    /// Facts come from the stored sender: a standing for a chat sender, or
    /// none for a verified one, is refused, and today must be a whole day.
    #[test]
    fn given_facts_that_dont_fit_the_stored_sender_then_invalid_standing() {
        let chat = stored(&chat_sender(), "Sorting night");
        let verified = stored(&verified_sender(), "Sorting night");
        assert_eq!(
            error(&triage(
                VOCABULARY,
                &chat,
                &output("high", false),
                &facts(Some("known")),
                POLICY
            )),
            json!({"type": "InvalidStanding"})
        );
        assert_eq!(
            error(&triage(
                VOCABULARY,
                &verified,
                &output("high", false),
                &facts(None),
                POLICY
            )),
            json!({"type": "InvalidStanding"})
        );
        for bad in [
            json!({"standing": "boss", "today": TODAY}),
            json!({"standing": "known"}),
            json!({"standing": "known", "today": 1.5}),
            json!({"standing": "known", "today": -1}),
            json!({"standing": "known", "today": TODAY, "x": 1}),
        ] {
            assert_eq!(
                error(&triage(
                    VOCABULARY,
                    &verified,
                    &output("high", false),
                    &bad.to_string(),
                    POLICY
                )),
                json!({"type": "InvalidWire", "detail": {"argument": "facts"}}),
                "{bad}"
            );
        }
    }

    #[test]
    fn given_a_record_for_another_message_or_hand_edited_then_stored_invalid() {
        let a = stored(&verified_sender(), "Sorting night");
        let b = stored(&verified_sender(), "Another night");
        let got = value(&triage(
            VOCABULARY,
            &a,
            &output("low", false),
            &facts(Some("known")),
            POLICY,
        ));
        let t = got["stored_triage"].as_str().unwrap();
        let mut e = parse(t);
        e["decision"]["priority"] = json!("urgent");
        let edited = e.to_string();
        assert_ne!(edited, t);
        let invalid = json!({"type": "StoredInvalid", "detail": {"argument": "triage"}});
        for (out, what) in [
            (
                notify(
                    VOCABULARY,
                    &b,
                    t,
                    REFERENCE,
                    &state(false, Value::Null, 0),
                    NOTIFY,
                    NOW,
                ),
                "other message",
            ),
            (owner_email(VOCABULARY, &b, t, REFERENCE), "other message"),
            (
                notify(
                    VOCABULARY,
                    &a,
                    &edited,
                    REFERENCE,
                    &state(false, Value::Null, 0),
                    NOTIFY,
                    NOW,
                ),
                "edited",
            ),
        ] {
            assert_eq!(error(&out), invalid, "{what}");
        }
    }

    #[test]
    fn given_a_notify_state_or_flood_state_in_any_other_form_then_invalid_wire() {
        let a = stored(&verified_sender(), "Sorting night");
        let got = value(&triage(
            VOCABULARY,
            &a,
            &output("low", false),
            &facts(Some("known")),
            POLICY,
        ));
        let t = got["stored_triage"].as_str().unwrap();
        for bad in [
            "{}".to_owned(),
            json!({"flood": {"on": true}, "already": null, "urgent_sent_today": 0}).to_string(),
            json!({"flood": {"on": true, "alert_sent": true}, "already": {"kind": "later"}, "urgent_sent_today": 0}).to_string(),
            json!({"flood": {"on": true, "alert_sent": true}, "already": null, "urgent_sent_today": -1}).to_string(),
        ] {
            assert_eq!(
                error(&notify(VOCABULARY, &a, t, REFERENCE, &bad, NOTIFY, NOW)),
                json!({"type": "InvalidWire", "detail": {"argument": "state"}}),
                "{bad}"
            );
        }
        assert_eq!(
            error(&flood_step(r#"{"on":true}"#, 1.0, NOTIFY)),
            json!({"type": "InvalidWire", "detail": {"argument": "state"}})
        );
        assert_eq!(
            error(&flood_step(r#"{"on":true,"alert_sent":true}"#, 1.5, NOTIFY)),
            json!({"type": "InvalidNumber", "detail": {"argument": "arrivals"}})
        );
    }

    #[test]
    fn given_each_new_argument_one_byte_over_its_cap_then_oversized_gives_the_same_answer() {
        let s = stored(&verified_sender(), "Sorting night");
        let pad = |t: &str, n: usize| format!("{t}{}", " ".repeat(n - t.len()));
        let model = output("high", false);
        for (entry, argument, over) in [
            (
                "triage",
                "model",
                triage(
                    VOCABULARY,
                    &s,
                    &pad(&model, cap("triage", "model") + 1),
                    &facts(Some("known")),
                    POLICY,
                ),
            ),
            (
                "triage",
                "facts",
                triage(
                    VOCABULARY,
                    &s,
                    &model,
                    &pad(&facts(Some("known")), cap("triage", "facts") + 1),
                    POLICY,
                ),
            ),
            (
                "triage",
                "policy",
                triage(
                    VOCABULARY,
                    &s,
                    &model,
                    &facts(Some("known")),
                    &pad(POLICY, cap("triage", "policy") + 1),
                ),
            ),
            (
                "triage",
                "stored",
                triage(
                    VOCABULARY,
                    &pad(&s, cap("triage", "stored") + 1),
                    &model,
                    &facts(Some("known")),
                    POLICY,
                ),
            ),
            (
                "triage_schema",
                "vocabulary",
                triage_schema(&pad(VOCABULARY, cap("triage_schema", "vocabulary") + 1)),
            ),
        ] {
            assert_eq!(over, oversized(entry, argument), "{entry}.{argument}");
        }
    }

    fn envelope(text: &str) -> bool {
        serde_json::from_str::<Value>(text).is_ok_and(|v| v["ok"].is_boolean())
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        /// Every value the triage schema allows is a Suggested triage.
        #[test]
        fn every_suggestion_the_schema_allows_is_suggested(
            category in prop::sample::select(vec!["commercial_licence", "collaboration", "speaking", "question"]),
            tagged in any::<bool>(),
            priority in prop::sample::select(vec!["low", "normal", "high", "urgent"]),
            spam in any::<bool>(),
            summary in "[a-zA-Z0-9 .,\u{e9}\u{1F600}]{1,280}",
        ) {
            let s = stored(&verified_sender(), "Sorting night");
            let tags: Vec<&str> = if tagged { vec!["redistribution"] } else { vec![] };
            let o = json!({"category": category, "tags": tags, "priority": priority, "spam": spam, "summary": summary});
            let got = value(&triage(VOCABULARY, &s, &json!({"output": o.to_string()}).to_string(), &facts(Some("known")), POLICY));
            prop_assert_eq!(&got["triage"]["state"], "suggested");
        }

        /// Any text in any argument, any number: an envelope, never a panic.
        #[test]
        fn any_text_or_number_gives_an_envelope(x in any::<String>(), n in any::<f64>()) {
            let s = stored(&verified_sender(), "Sorting night");
            let m = output("high", false);
            let f = facts(Some("known"));
            let st = state(false, Value::Null, 0);
            for out in [
                triage_schema(&x),
                triage(&x, &s, &m, &f, POLICY), triage(VOCABULARY, &x, &m, &f, POLICY),
                triage(VOCABULARY, &s, &x, &f, POLICY), triage(VOCABULARY, &s, &m, &x, POLICY),
                triage(VOCABULARY, &s, &m, &f, &x),
                notify(VOCABULARY, &s, &x, REFERENCE, &st, NOTIFY, n), notify(VOCABULARY, &s, &x, &x, &x, &x, NOW),
                owner_email(&x, &s, &x, &x), flood_step(&x, n, &x),
            ] {
                prop_assert!(envelope(&out), "{}", out);
            }
        }
    }
}
