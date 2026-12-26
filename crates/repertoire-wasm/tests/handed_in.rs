//! REP-0004 PR 1 (D-465) through the binding: who made a Proposal comes only
//! from the Worker's own values, and what the Worker keeps and lists.

#[cfg(test)]
mod handed_in {
    use repertoire_core::limits::MAX_AGENT_TEXTS;
    use repertoire_wasm::{
        approval, approval_form, check_config, close_to_agents, decline, my_proposal, propose,
        publish,
    };
    use serde_json::{Value, json};

    const CONFIG: &str = include_str!("../../repertoire-core/tests/fixtures/config.synthetic.json");
    const IN_USE: &str = r#"{"themes":[],"labels":[],"sites":[]}"#;
    const LABELS: &str = r#"{"used":[],"public":[],"used_sites":[],"public_sites":[]}"#;
    const REFERENCE: &str = "P-000000007z";

    fn context(made_by: &str) -> String {
        json!({
            "tool_names": ["repertoire.propose"],
            "client_id": "c_9",
            "random": "00000000000000ff",
            "today": "2026-12-26",
            "environment": "local",
            "made_by": made_by
        })
        .to_string()
    }

    fn sample() -> Value {
        json!({
            "title": "Measure the gate before cutting it",
            "what_happened": "The gate was slow, and we cut steps without a baseline.",
            "what_we_learned": "Record a baseline first.",
            "applies_when": "when a check is about to be removed",
            "themes": ["ci"],
            "basis": "measured",
            "evidence": [],
            "source_label": "Example project",
            "happened": "2026-09"
        })
    }

    fn proposed(v: &Value, made_by: &str) -> Value {
        parse(&propose(
            CONFIG,
            &v.to_string(),
            "[]",
            IN_USE,
            &context(made_by),
        ))
    }

    fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    fn stored() -> String {
        proposed(&sample(), "import")["value"]["stored"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    fn rule(answer: &Value) -> (&str, &str) {
        let detail = &answer["error"]["detail"];
        (
            detail["argument"].as_str().unwrap(),
            detail["problems"][0]["rule"].as_str().unwrap(),
        )
    }

    fn form(origin: &str) -> Value {
        parse(&approval_form(
            CONFIG,
            &json!([stored()]).to_string(),
            "[]",
            IN_USE,
            IN_USE,
            origin,
            "local",
        ))
    }

    #[test]
    fn an_agents_proposal_answers_with_its_keys_and_an_import_never_says_private_term() {
        let answer = proposed(&sample(), "propose");
        assert_eq!(
            answer["value"]["title_key"],
            "measurethegatebeforecuttingit"
        );
        assert_eq!(answer["value"]["learned_key"], "recordabaselinefirst");
        assert_eq!(answer["value"]["private_term"], false);
        let mut v = sample();
        v["title"] = json!("Project Placeholder is slow");
        assert_eq!(proposed(&v, "propose")["value"]["private_term"], true);
        let import = proposed(&v, "import");
        assert_eq!(rule(&import), ("proposal", "private_term"));
    }

    /// The faults only the binding finds come before a private term too.
    #[test]
    fn a_label_or_site_the_binding_refuses_is_told_the_same_with_a_private_term() {
        for (field, wrong) in [
            ("source_label", json!("Under_score")),
            ("source_label", json!("example  project")),
            ("evidence", json!([{"link": "https://build.lan/a"}])),
        ] {
            let mut plain = sample();
            plain[field] = wrong;
            let mut private = plain.clone();
            private["title"] = json!("Project Placeholder is slow");
            let told = proposed(&plain, "propose");
            assert_eq!(told["ok"], false, "{plain}");
            assert_eq!(proposed(&private, "propose"), told);
        }
    }

    #[test]
    fn security_an_agents_proposal_gets_no_form_and_is_not_published() {
        let refused = form(r#"{"made_by":"propose","agents":[]}"#);
        assert_eq!(rule(&refused), ("proposals", "handed_in_by_agent"));
        let stored = stored();
        for audience in ["owner", "public"] {
            let seen = parse(&approval(CONFIG, &stored, audience, "[]", LABELS, "local"));
            let confirmed = json!({"hash": seen["value"]["hash"], "security": true, "source": true, "sites": []});
            let publish = |made_by| {
                parse(&publish(
                    CONFIG,
                    &stored,
                    audience,
                    &confirmed.to_string(),
                    "[]",
                    LABELS,
                    &context(made_by),
                ))
            };
            assert_eq!(rule(&publish("propose")), ("stored", "handed_in_by_agent"));
            assert_eq!(publish("import")["ok"], true);
        }
    }

    #[test]
    fn security_an_unknown_or_missing_word_for_who_made_it_is_refused() {
        let wire = |argument: &str| json!({"ok": false, "error": {"type": "InvalidWire", "detail": {"argument": argument}}});
        for word in ["", "Import", "owner"] {
            assert_eq!(proposed(&sample(), word), wire("context"));
            let origin = json!({"made_by": word, "agents": []}).to_string();
            assert_eq!(form(&origin), wire("origin"));
        }
        for origin in [
            r#"{"agents":[]}"#,
            r#"["import",[]]"#,
            r#"{"made_by":"import"}"#,
        ] {
            assert_eq!(form(origin), wire("origin"));
        }
        let mut none = parse(&context("import"));
        none.as_object_mut().unwrap().remove("made_by");
        let answer = propose(
            CONFIG,
            &sample().to_string(),
            "[]",
            IN_USE,
            &none.to_string(),
        );
        assert_eq!(parse(&answer), wire("context"));
    }

    #[test]
    fn the_agents_list_shows_a_label_only_when_the_caller_may_already_see_it() {
        let mut v = sample();
        v["source_label"] = json!("Harbour map");
        let row = proposed(&v, "propose")["value"]["stored"]
            .as_str()
            .unwrap()
            .to_owned();
        let list = |used: &str| parse(&my_proposal(CONFIG, &row, used, "local"));
        let hidden = list(IN_USE);
        assert_eq!(
            hidden["value"],
            json!({"reference": REFERENCE, "proposed": "2026-12-26", "source": {"source": "new"}})
        );
        let seen = list(r#"{"themes":[],"labels":["Harbour map"],"sites":[]}"#);
        assert_eq!(
            seen["value"]["source"],
            json!({"source": "known", "label": "Harbour map"})
        );
    }

    #[test]
    fn turned_down_as_not_shareable_leaves_no_text_and_can_still_be_listed() {
        let stored = stored();
        let done = parse(&decline(&stored, "not_shareable", "local"));
        let left = done["value"]["emptied"].as_str().unwrap();
        assert_eq!(
            left,
            format!(r#"{{"reference":"{REFERENCE}","proposed":"2026-12-26"}}"#)
        );
        let listed = parse(&my_proposal(CONFIG, left, IN_USE, "local"));
        assert_eq!(
            listed["value"],
            json!({"reference": REFERENCE, "proposed": "2026-12-26", "source": {"source": "deleted"}})
        );
        for reason in ["not_a_lesson", "duplicate", "wrong", "not_now"] {
            let done = parse(&decline(&stored, reason, "local"));
            assert_eq!(done["value"].get("emptied"), None, "{reason}");
        }
    }

    fn agents(n: usize) -> Value {
        let s = sample();
        (0..n)
            .map(|i| {
                json!([
                    repertoire_core::ProposalRef::from_random(i as u64).to_string(),
                    s["title"],
                    s["what_we_learned"],
                    s["applies_when"]
                ])
            })
            .collect()
    }

    #[test]
    fn two_hundred_agents_proposals_fit_in_one_call_and_one_more_is_too_large() {
        let import = json!([stored()]).to_string();
        let most = parse(&close_to_agents(
            &import,
            &agents(MAX_AGENT_TEXTS).to_string(),
            "local",
        ));
        assert_eq!(most["value"]["close"][0].as_array().unwrap().len(), 3);
        let origin = json!({"made_by": "import", "agents": agents(MAX_AGENT_TEXTS)});
        assert_eq!(form(&origin.to_string())["ok"], true);
        let over = agents(MAX_AGENT_TEXTS + 1).to_string();
        assert_eq!(
            parse(&close_to_agents(&import, &over, "local"))["error"],
            json!({"type": "TooLarge", "detail": {"argument": "agents"}})
        );
    }

    /// The longest texts, every character escaped as long as JSON allows.
    #[test]
    fn two_hundred_of_the_longest_agents_proposals_are_within_the_cap() {
        let long = |n: usize| format!("\"{}\"", r"\ud83d\ude00".repeat(n));
        let one = format!(
            r#"["P-0000000001", {}, {}, {}]"#,
            long(100),
            long(800),
            long(300)
        );
        let list = format!("[{}]", vec![one; MAX_AGENT_TEXTS].join(", "));
        assert_eq!(
            parse(&close_to_agents("[]", &list, "local"))["value"],
            json!({"close": []})
        );
        let origin = format!(r#"{{"made_by": "import", "agents": {list}}}"#);
        assert_eq!(form(&origin)["ok"], true);
    }

    #[test]
    fn a_text_the_core_couldnt_have_written_is_named_by_its_place_alone() {
        let mut list = agents(2);
        list[1][1] = json!("zq\u{0}zq");
        let answer = close_to_agents("[]", &list.to_string(), "local");
        assert_eq!(
            parse(&answer)["error"],
            json!({"type": "StoredInvalid", "detail": {"argument": "agents", "index": 1}})
        );
        assert!(!answer.contains("zq"));
    }

    #[test]
    fn the_checked_config_carries_the_agents_caps_and_a_bad_one_is_named_without_its_number() {
        let with = |open: u64| {
            let mut v = parse(CONFIG);
            v["agent_caps"] = json!({"proposals_per_day": 7, "open_proposals": open, "tries_per_day": 7, "private_refusals_per_day": 7});
            check_config(&v.to_string(), "local")
        };
        assert_eq!(parse(&with(9))["value"]["agent_caps"]["open_proposals"], 9);
        let bad = with(98765);
        assert_eq!(rule(&parse(&bad)), ("config", "out_of_range"));
        assert!(!bad.contains("98765"));
    }
}
