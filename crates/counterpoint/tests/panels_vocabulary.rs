//! CTR-0009 PR 1: the Panel vocabulary (acceptance 1, 8, 9's caps; security
//! 5). The shipped list loads and holds D-382's first kinds; every loading
//! rule refuses a fixture that breaks it, so a bad entry in
//! `data/panels.json` fails the build's tests.

#[cfg(test)]
mod panels_vocabulary {
    use counterpoint::{CounterpointError, PanelVocabulary};
    use serde_json::{Value, json};

    fn shipped() -> &'static PanelVocabulary {
        PanelVocabulary::shipped().unwrap()
    }

    /// A valid vocabulary: one site kind, one single-object kind, one list
    /// kind with an argument.
    fn base() -> Value {
        json!({"kinds": [
            {"kind": "site.chat", "motif": "site", "args": {}},
            {"kind": "tonic.profile", "motif": "tonic", "tool": "tonic.profile", "scope": "tonic:read",
             "args": {},
             "answer": {"members": ["about", "profile"], "required": ["profile"]},
             "max_items": 1, "show": 1, "max_bytes": 1000},
            {"kind": "fugue.latest", "motif": "fugue", "tool": "fugue.latest", "scope": "fugue:read",
             "args": {"slug": {"type": "string", "max_chars": 64, "charset": "slug", "required": false},
                      "count": {"type": "integer", "min": 1, "max": 10, "required": true}},
             "answer": {"members": ["body", "source"], "required": ["body"], "items": ["body", "items"]},
             "max_items": 100, "show": 10, "max_bytes": 5000}
        ]})
    }

    fn load(v: &Value) -> Result<PanelVocabulary, CounterpointError> {
        PanelVocabulary::from_json(&v.to_string())
    }

    /// The refusal's reason, for a vocabulary edited by `edit`.
    fn refusal(edit: impl FnOnce(&mut Value)) -> (Option<String>, &'static str) {
        let mut v = base();
        edit(&mut v);
        match load(&v) {
            Err(CounterpointError::InvalidPanelVocabulary { kind, why }) => (kind, why),
            other => panic!("expected InvalidPanelVocabulary, got {other:?}"),
        }
    }

    fn kind_at(v: &mut Value, i: usize) -> &mut Value {
        &mut v["kinds"][i]
    }

    #[test]
    fn the_fixture_base_loads() {
        assert!(load(&base()).is_ok());
    }

    // acceptance 1: the closed list, each kind's Motif, read Tool, argument
    // bounds, item cap and byte cap; the site.* kinds call nothing.
    #[test]
    fn the_panel_vocabulary_is_a_closed_list_of_d382s_first_kinds_and_site_numbers() {
        let names: Vec<&str> = shipped().kinds().map(|k| k.name()).collect();
        assert_eq!(
            names,
            [
                "fugue.latest",
                "fugue.page",
                "fugue.read",
                "site.chat",
                "site.mcp_url",
                "site.numbers",
                "tonic.profile"
            ]
        );
    }

    #[test]
    fn each_motif_kind_names_its_motif_its_one_read_tool_and_its_caps() {
        for (name, motif, scope, max_items, show) in [
            ("tonic.profile", "tonic", "tonic:read", 1, 1),
            ("fugue.latest", "fugue", "fugue:read", 100, 10),
            ("fugue.read", "fugue", "fugue:read", 1, 1),
            ("fugue.page", "fugue", "fugue:read", 1, 1),
        ] {
            let k = shipped().kind(name).unwrap();
            assert_eq!(k.motif().as_str(), motif);
            assert_eq!(k.tool().map(|t| t.as_str()), Some(name));
            assert_eq!(k.scope().map(|s| s.as_str()), Some(scope));
            assert_eq!(k.max_items(), Some(max_items));
            assert_eq!(k.show(), Some(show));
            assert!(k.max_bytes().is_some_and(|b| b > 0));
            assert!(!k.reads_nothing());
        }
    }

    #[test]
    fn each_motif_kind_names_its_answers_shape() {
        let k = shipped().kind("fugue.latest").unwrap();
        assert_eq!(
            k.answer_members().collect::<Vec<_>>(),
            ["about", "body", "licence", "source"]
        );
        assert_eq!(k.required_members().count(), 4);
        assert_eq!(
            k.items_path(),
            Some(&["body".to_owned(), "items".to_owned()][..])
        );
        let p = shipped().kind("tonic.profile").unwrap();
        assert_eq!(
            p.required_members().collect::<Vec<_>>(),
            ["about", "as_of", "profile", "source", "version"]
        );
        assert_eq!(p.items_path(), None);
        assert_eq!(shipped().kind("fugue.read").unwrap().items_path(), None);
    }

    #[test]
    fn given_an_argument_listed_twice_when_built_then_it_is_malformed() {
        let text = base().to_string().replacen(
            r#""count":{"#,
            r#""slug":{"type":"integer","min":0,"max":1,"required":false},"count":{"#,
            1,
        );
        assert!(text.contains(r#""slug":{"type":"integer""#));
        assert_eq!(
            PanelVocabulary::from_json(&text),
            Err(CounterpointError::InvalidPanelVocabulary {
                kind: None,
                why: "malformed vocabulary"
            })
        );
    }

    #[test]
    fn the_site_kinds_call_nothing() {
        for name in ["site.mcp_url", "site.chat", "site.numbers"] {
            let k = shipped().kind(name).unwrap();
            assert_eq!(k.motif().as_str(), "site");
            assert!(k.reads_nothing());
            assert_eq!(k.tool(), None);
            assert_eq!(k.scope(), None);
            assert_eq!(k.max_items(), None);
            assert_eq!(k.show(), None);
            assert_eq!(k.max_bytes(), None);
            assert_eq!(k.arg_names().count(), 0);
        }
    }

    #[test]
    fn the_byte_caps_are_the_numbers_in_the_pr_notes() {
        // Set from each Motif's own limits (PR notes, "Byte caps"); the
        // cross-check against the Motifs' constants is filed in PR 3.
        let cap = |n: &str| shipped().kind(n).unwrap().max_bytes();
        assert_eq!(cap("tonic.profile"), Some(524_288));
        assert_eq!(cap("fugue.latest"), Some(1_048_576));
        assert_eq!(cap("fugue.read"), Some(20_971_520));
        assert_eq!(cap("fugue.page"), Some(20_971_520));
    }

    // FUG-0014 acceptance 9: fugue.page joins the list as the page source,
    // read by slug or by Slot, and answers "nothing here" as fugue.read does.
    #[test]
    fn fugue_page_is_the_page_source_read_by_slug_or_slot() {
        let k = shipped().kind("fugue.page").unwrap();
        assert!(k.is_page_source());
        assert_eq!(k.arg_names().collect::<Vec<_>>(), ["slot", "slug"]);
        assert!(k.check_args(&json!({"slug": "about"})).is_ok());
        assert!(k.check_args(&json!({"slot": "home"})).is_ok());
        assert!(k.check_args(&json!({"slot": "a".repeat(17)})).is_err());
        assert_eq!(k.items_path(), None);
        let read = shipped().kind("fugue.read").unwrap();
        assert_eq!(
            k.answer_members().collect::<Vec<_>>(),
            read.answer_members().collect::<Vec<_>>()
        );
        assert_eq!(k.not_found_at(), read.not_found_at());
        assert_eq!(
            k.not_found_members().collect::<Vec<_>>(),
            read.not_found_members().collect::<Vec<_>>()
        );
        for other in shipped().kinds().filter(|k| k.name() != "fugue.page") {
            assert!(!other.is_page_source(), "{}", other.name());
        }
    }

    #[test]
    fn given_a_site_kind_marked_as_a_page_source_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 0)["source"] = json!(true)),
            (Some("site.chat".to_owned()), "site kind as a page source")
        );
    }

    #[test]
    fn given_a_page_source_that_isnt_a_boolean_when_built_then_it_is_malformed() {
        assert_eq!(
            refusal(|v| kind_at(v, 1)["source"] = json!("yes")),
            (None, "malformed vocabulary")
        );
        let mut v = base();
        kind_at(&mut v, 1)["source"] = json!(false);
        assert!(
            !load(&v)
                .unwrap()
                .kind("tonic.profile")
                .unwrap()
                .is_page_source()
        );
    }

    // acceptance 8: a kind's arguments are exactly its read Tool's
    // arguments, a listed subset with bounds.
    #[test]
    fn fugue_latest_takes_no_argument_and_fugue_read_takes_slug() {
        assert_eq!(
            shipped()
                .kind("fugue.latest")
                .unwrap()
                .arg_names()
                .collect::<Vec<_>>(),
            Vec::<&str>::new()
        );
        assert_eq!(
            shipped()
                .kind("fugue.read")
                .unwrap()
                .arg_names()
                .collect::<Vec<_>>(),
            ["slug"]
        );
        assert_eq!(
            shipped().kind("tonic.profile").unwrap().arg_names().count(),
            0
        );
    }

    // acceptance 9 (the vocabulary half): the answer caps and the show
    // count are separate numbers, and show is within the item cap.
    #[test]
    fn a_kinds_show_count_is_within_its_item_cap() {
        for k in shipped().kinds().filter(|k| !k.reads_nothing()) {
            let (max, show) = (k.max_items().unwrap(), k.show().unwrap());
            assert!(show >= 1 && show <= max, "{}", k.name());
        }
        assert_eq!(
            refusal(|v| kind_at(v, 2)["show"] = json!(0)).1,
            "show is zero"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["show"] = json!(101)).1,
            "show above max_items"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["max_items"] = json!(0)).1,
            "max_items is zero"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["max_bytes"] = json!(0)).1,
            "max_bytes is zero"
        );
    }

    #[test]
    fn a_single_object_kind_holds_one_item() {
        let (kind, why) = refusal(|v| {
            kind_at(v, 1)["max_items"] = json!(2);
            kind_at(v, 1)["show"] = json!(2);
        });
        assert_eq!(kind.as_deref(), Some("tonic.profile"));
        assert_eq!(why, "single-object answer with max_items above 1");
    }

    // security 5: a kind whose read Tool is an Owner or write Tool fails
    // the build.
    #[test]
    fn given_a_write_scope_when_the_vocabulary_is_built_then_it_fails() {
        // fugue:respond and antiphon:send are Public Write Scopes.
        let (kind, why) = refusal(|v| kind_at(v, 2)["scope"] = json!("fugue:respond"));
        assert_eq!(kind.as_deref(), Some("fugue.latest"));
        assert_eq!(why, "scope is not a public read scope");
        assert_eq!(
            refusal(|v| kind_at(v, 2)["scope"] = json!("fugue:write")).1,
            "scope is not a public read scope"
        );
    }

    #[test]
    fn given_a_private_scope_when_the_vocabulary_is_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["scope"] = json!("fugue:read_private")).1,
            "scope is not a public read scope"
        );
    }

    #[test]
    fn given_a_scope_the_policy_doesnt_list_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["scope"] = json!("fugue:read_all")).1,
            "scope is not a public read scope"
        );
    }

    #[test]
    fn given_a_scope_of_another_motif_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["scope"] = json!("tonic:read")).1,
            "scope of another motif"
        );
    }

    #[test]
    fn given_a_tool_that_differs_from_the_kind_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["tool"] = json!("fugue.read")).1,
            "tool differs from kind"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["tool"] = json!("tonic.latest")).1,
            "tool differs from kind"
        );
    }

    #[test]
    fn given_a_motif_that_differs_from_the_kind_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["motif"] = json!("tonic")).1,
            "motif differs from kind"
        );
    }

    #[test]
    fn given_a_site_kind_with_a_tool_or_scope_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 0)["tool"] = json!("site.chat")).1,
            "site kind with a tool"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 0)["scope"] = json!("fugue:read")).1,
            "site kind with a scope"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 0)["max_bytes"] = json!(10)).1,
            "site kind with an answer"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 0)["args"] =
                json!({"x": {"type": "integer", "min": 0, "max": 1, "required": false}}))
            .1,
            "site kind with arguments"
        );
    }

    #[test]
    fn given_a_motif_kind_without_a_tool_scope_or_caps_when_built_then_it_fails() {
        for (field, why) in [
            ("tool", "motif kind without a tool"),
            ("scope", "motif kind without a scope"),
            ("answer", "motif kind without an answer"),
            ("max_items", "motif kind without an answer"),
            ("show", "motif kind without an answer"),
            ("max_bytes", "motif kind without an answer"),
        ] {
            let (_, got) = refusal(|v| {
                kind_at(v, 2).as_object_mut().unwrap().remove(field);
            });
            assert_eq!(got, why, "{field}");
        }
    }

    #[test]
    fn given_a_duplicate_or_malformed_kind_name_when_built_then_it_fails() {
        let (kind, why) = refusal(|v| {
            let copy = kind_at(v, 0).clone();
            v["kinds"].as_array_mut().unwrap().push(copy);
        });
        assert_eq!(
            (kind.as_deref(), why),
            (Some("site.chat"), "duplicate kind")
        );
        for bad in [
            "Tonic.profile",
            "tonic",
            "tonic.pro file",
            "tonic.prоfile",
            "",
        ] {
            let (_, why) = refusal(|v| kind_at(v, 1)["kind"] = json!(bad));
            assert_eq!(why, "kind name is not <motif>.<name>", "{bad:?}");
        }
    }

    #[test]
    fn given_the_reserved_cadence_motif_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| {
                kind_at(v, 1)["kind"] = json!("cadence.motifs");
                kind_at(v, 1)["motif"] = json!("cadence");
                kind_at(v, 1)["tool"] = json!("cadence.motifs");
            })
            .1,
            "reserved motif"
        );
    }

    #[test]
    fn given_an_answer_shape_that_doesnt_hold_together_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["answer"]["required"] = json!(["nope"])).1,
            "required member not listed"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["answer"]["items"] = json!(["source", "items"])).1,
            "items member not required"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["answer"]["items"] = json!([])).1,
            "items path is empty"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["answer"]["members"] = json!([])).1,
            "no answer members"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["answer"]["members"] = json!(["body", "body"])).1,
            "duplicate answer member"
        );
    }

    #[test]
    fn given_argument_bounds_that_admit_nothing_when_built_then_it_fails() {
        assert_eq!(
            refusal(|v| kind_at(v, 2)["args"]["slug"]["max_chars"] = json!(0)).1,
            "argument max_chars is zero"
        );
        assert_eq!(
            refusal(|v| kind_at(v, 2)["args"]["count"]["min"] = json!(11)).1,
            "argument min above max"
        );
        assert_eq!(
            refusal(|v| {
                let spec = kind_at(v, 2)["args"]["slug"].clone();
                kind_at(v, 2)["args"]["Slug"] = spec;
            })
            .1,
            "argument name is not a name"
        );
    }

    #[test]
    fn given_an_unknown_field_or_charset_when_built_then_it_is_malformed() {
        for edit in [
            (|v: &mut Value| kind_at(v, 2)["extra"] = json!(1)) as fn(&mut Value),
            |v| kind_at(v, 2)["args"]["slug"]["charset"] = json!("any"),
            |v| kind_at(v, 2)["args"]["slug"]["type"] = json!("float"),
            |v| kind_at(v, 2)["answer"]["extra"] = json!(1),
            |v| kind_at(v, 2)["args"]["slug"]["extra"] = json!(1),
            |v| kind_at(v, 2)["args"]["slug"]["max_chars"] = json!(-1),
            |v| v["extra"] = json!(1),
        ] {
            let (kind, why) = refusal(edit);
            assert_eq!((kind, why), (None, "malformed vocabulary"));
        }
    }

    #[test]
    fn the_refusal_echoes_a_long_kind_name_cut_to_the_echo_limit() {
        let long = format!("tonic.{}", "a".repeat(200));
        let (kind, _) = refusal(|v| kind_at(v, 1)["kind"] = json!(long));
        assert_eq!(kind.unwrap().chars().count(), counterpoint::MAX_ECHO_CHARS);
    }

    #[test]
    fn site_is_reserved_so_no_motif_can_be_named_site() {
        assert!(matches!(
            counterpoint::motif_for_binding("MOTIF_SITE"),
            Err(CounterpointError::ReservedMotif(m)) if m.as_str() == "site"
        ));
    }
}
