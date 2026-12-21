//! CTR-0009 PR 3: checking a Panel's answer (acceptance 6, 9) and the
//! not-found shape (plan, "Changes while building (PR 1)", and the plan's
//! round 4 notes). Each refusal code has a row, the caps are tried at their
//! edges, a `fugue.latest` answer of 100 entries is accepted and cut to
//! `show`, and `fugue.read`'s not-found shape is pinned against the shapes
//! Fugue itself commits (`crates/fugue-core/schema/*.schema.json`, which
//! `fugue-core`'s own schema test keeps in step with its types).

#[cfg(test)]
mod panels_answer {
    use std::collections::BTreeSet;
    use std::fs;
    use std::path::Path;

    use counterpoint::{
        Content, CounterpointError, MAX_PANEL_ANSWER_DEPTH, PanelAnswerRefusal as R, PanelKind,
        PanelVocabulary, ToolErrorCode, ToolResult, check_panel_answer,
    };
    use serde_json::{Value, json};

    fn shipped() -> &'static PanelVocabulary {
        PanelVocabulary::shipped().unwrap()
    }

    fn kind(name: &str) -> &'static PanelKind {
        shipped().kind(name).unwrap()
    }

    fn text(t: impl Into<String>) -> ToolResult {
        ToolResult::Ok {
            content: vec![Content::Text { text: t.into() }],
        }
    }

    fn frame(body: Value) -> Value {
        json!({
            "body": body,
            "licence": {"name": "All rights reserved", "url": "https://example.com/l", "notice": "n", "requests": "r"},
            "about": "About this site.",
            "source": "https://example.com/source"
        })
    }

    fn post() -> Value {
        frame(json!({
            "slug": "hello-world", "title": "Hello", "summary": "s", "tags": [],
            "published": "2026-12-01T00:00:00Z", "updated": "2026-12-01T00:00:00Z",
            "revision": 1, "blocks": [{"type": "text", "text": "Hi"}],
            "how_to_answer": "To answer..."
        }))
    }

    /// Fugue's not-found answer, as `fugue-core`'s `not_found` writes it.
    fn not_found() -> Value {
        frame(json!({"message": "Nothing is published here."}))
    }

    fn latest(n: usize) -> Value {
        let items: Vec<Value> = (0..n)
            .map(|i| json!({"kind": "note", "id": format!("n{i}"), "feed_at": "2026-12-01T00:00:00Z"}))
            .collect();
        frame(json!({"items": items, "cursor": "c"}))
    }

    fn profile() -> Value {
        json!({"about": "a", "as_of": "2026-12-01", "profile": {"name": "x"}, "source": "https://example.com", "version": "v1"})
    }

    fn check(k: &str, v: &Value) -> Result<(Value, u32), R> {
        check_panel_answer(kind(k), &text(v.to_string())).map(|a| (Value::Object(a.value), a.items))
    }

    // acceptance 6: only in its kind's shape, under its caps.
    #[test]
    fn check_panel_answer_accepts_an_answer_in_its_kinds_shape() {
        assert_eq!(check("fugue.read", &post()), Ok((post(), 1)));
        assert_eq!(check("tonic.profile", &profile()), Ok((profile(), 1)));
        assert_eq!(check("fugue.latest", &latest(3)), Ok((latest(3), 3)));
    }

    #[test]
    fn given_an_error_result_when_checked_then_it_is_err_result() {
        for code in [
            ToolErrorCode::InvalidArguments,
            ToolErrorCode::NotFound,
            ToolErrorCode::Unavailable,
            ToolErrorCode::Internal,
        ] {
            let r = ToolResult::Err {
                code,
                message: "refused".into(),
            };
            assert_eq!(
                check_panel_answer(kind("fugue.read"), &r),
                Err(R::ErrResult)
            );
        }
    }

    #[test]
    fn given_no_text_or_two_texts_when_checked_then_it_is_not_one_text() {
        let none = ToolResult::Ok { content: vec![] };
        let two = ToolResult::Ok {
            content: vec![
                Content::Text {
                    text: post().to_string(),
                },
                Content::Text {
                    text: post().to_string(),
                },
            ],
        };
        assert_eq!(
            check_panel_answer(kind("fugue.read"), &none),
            Err(R::NotOneText)
        );
        assert_eq!(
            check_panel_answer(kind("fugue.read"), &two),
            Err(R::NotOneText)
        );
    }

    /// CTR-0010: a Panel never shows a form. For every shipped kind, an
    /// input-required result is refused as InputRequired (a Motif fault the
    /// shell treats as a failed read), checked before anything else.
    #[test]
    fn given_an_input_required_result_when_checked_for_any_kind_then_it_is_input_required() {
        let form = ToolResult::input_required_from_json(
            r#"{"kind":"input_required","requests":{"confirm":{"message":"Confirm?","fields":{"ok":{"type":"boolean","title":"OK","default":false}},"required":["ok"]}},"request_state":"h1"}"#,
        )
        .unwrap();
        let r = ToolResult::InputRequired(form);
        let mut n = 0;
        for k in shipped().kinds() {
            assert_eq!(
                check_panel_answer(k, &r),
                Err(R::InputRequired),
                "{}",
                k.name()
            );
            n += 1;
        }
        assert!(n > 0);
        assert_eq!(
            serde_json::to_value(R::InputRequired).unwrap(),
            json!("input_required")
        );
    }

    #[test]
    fn a_site_kind_reads_nothing_so_it_has_no_answer() {
        assert_eq!(
            check_panel_answer(kind("site.chat"), &text(post().to_string())),
            Err(R::ReadsNothing)
        );
    }

    #[test]
    fn the_byte_cap_holds_at_its_edge() {
        let k = kind("tonic.profile");
        let cap = usize::try_from(k.max_bytes().unwrap()).unwrap();
        let base = profile().to_string();
        // Pad the about member so the whole text is exactly at the cap.
        let pad = cap - base.len();
        let mut at = profile();
        at["about"] = json!(format!("a{}", " ".repeat(pad)));
        let at = at.to_string();
        assert_eq!(at.len(), cap);
        assert!(check_panel_answer(k, &text(at.clone())).is_ok());
        let over = at.replacen(' ', "  ", 1);
        assert_eq!(check_panel_answer(k, &text(over)), Err(R::TooLarge));
    }

    #[test]
    fn the_nesting_cap_holds_at_its_edge() {
        // The root object is level 1, so the profile member nests the rest.
        let deep = |levels: usize| {
            let mut p = profile();
            p["profile"] =
                serde_json::from_str(&format!("{}{}", "[".repeat(levels), "]".repeat(levels)))
                    .unwrap();
            p.to_string()
        };
        let k = kind("tonic.profile");
        assert!(check_panel_answer(k, &text(deep(MAX_PANEL_ANSWER_DEPTH - 1))).is_ok());
        assert_eq!(
            check_panel_answer(k, &text(deep(MAX_PANEL_ANSWER_DEPTH))),
            Err(R::TooDeep)
        );
    }

    #[test]
    fn given_text_that_isnt_one_object_when_checked_then_it_is_refused_by_code() {
        let k = kind("tonic.profile");
        assert_eq!(check_panel_answer(k, &text("{")), Err(R::NotJson));
        assert_eq!(check_panel_answer(k, &text("")), Err(R::NotJson));
        assert_eq!(check_panel_answer(k, &text("[]")), Err(R::NotObject));
        assert_eq!(check_panel_answer(k, &text("\"x\"")), Err(R::NotObject));
        let repeated =
            r#"{"about":"a","about":"b","as_of":"x","profile":{},"source":"s","version":"v"}"#;
        assert_eq!(check_panel_answer(k, &text(repeated)), Err(R::RepeatedKey));
        let nested =
            r#"{"about":"a","as_of":"x","profile":{"n":1,"n":2},"source":"s","version":"v"}"#;
        assert_eq!(check_panel_answer(k, &text(nested)), Err(R::RepeatedKey));
    }

    #[test]
    fn given_an_unlisted_or_missing_member_when_checked_then_it_is_refused() {
        let mut extra = profile();
        extra["tool"] = json!("tonic.write");
        assert_eq!(check("tonic.profile", &extra), Err(R::UnknownMember));
        let mut missing = profile();
        missing.as_object_mut().unwrap().remove("version");
        assert_eq!(check("tonic.profile", &missing), Err(R::MissingMember));
    }

    // fugue.read's not-found answer is an ok result whose top-level members
    // are a Post's (plan, Changes while building, PR 1).
    #[test]
    fn fugues_not_found_answer_is_not_found_and_a_post_is_accepted() {
        assert_eq!(check("fugue.read", &not_found()), Err(R::NotFound));
        assert!(check("fugue.read", &post()).is_ok());
    }

    #[test]
    fn given_a_body_neither_a_post_nor_not_found_when_checked_then_it_is_body_shape() {
        for body in [
            json!("Nothing is published here."),
            json!([]),
            json!({}),
            json!({"message": "x", "extra": 1}),
            json!({"slug": "hello-world", "title": "Hello"}),
        ] {
            assert_eq!(
                check("fugue.read", &frame(body.clone())),
                Err(R::BodyShape),
                "{body}"
            );
        }
        // A body with the Post's members is a Post, even with a message.
        let mut p = post();
        p["body"]["message"] = json!("x");
        assert!(check("fugue.read", &p).is_ok());
    }

    #[test]
    fn the_not_found_shape_is_checked_after_the_top_level_members() {
        let mut nf = not_found();
        nf["extra"] = json!(1);
        assert_eq!(check("fugue.read", &nf), Err(R::UnknownMember));
    }

    // acceptance 9: the caps bound what the Tool may send; show is how many
    // the Panel keeps (plan round 1, finding 2).
    #[test]
    fn a_fugue_latest_answer_of_100_entries_is_accepted_and_cut_to_show() {
        let k = kind("fugue.latest");
        assert_eq!(k.max_items(), Some(100));
        let (value, items) = check("fugue.latest", &latest(100)).unwrap();
        assert_eq!(items, k.show().unwrap());
        assert_eq!(value, latest(usize::try_from(k.show().unwrap()).unwrap()));
        assert_eq!(check("fugue.latest", &latest(101)), Err(R::TooManyItems));
    }

    #[test]
    fn an_empty_list_keeps_no_items() {
        assert_eq!(check("fugue.latest", &latest(0)), Ok((latest(0), 0)));
    }

    #[test]
    fn given_items_that_arent_an_array_when_checked_then_it_is_items_not_array() {
        for body in [
            json!({"cursor": "c"}),
            json!({"items": {}, "cursor": "c"}),
            json!("x"),
        ] {
            assert_eq!(
                check("fugue.latest", &frame(body.clone())),
                Err(R::ItemsNotArray),
                "{body}"
            );
        }
    }

    #[test]
    fn a_refusal_is_a_fixed_code_that_never_carries_the_answer() {
        let secret = "SECRET-TEXT-FROM-A-MOTIF";
        let mut p = profile();
        p[secret] = json!(secret);
        let refused = check("tonic.profile", &p).unwrap_err();
        assert!(!format!("{refused:?}").contains(secret));
        assert!(!serde_json::to_string(&refused).unwrap().contains(secret));
    }

    // The not-found shape lives in the data, and Fugue's committed answer
    // schemas pin it (plan round 4 suggestions).
    fn fugue_schema(name: &str) -> Value {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fugue-core/schema")
            .join(format!("{name}.schema.json"));
        serde_json::from_str(&fs::read_to_string(p).unwrap()).unwrap()
    }

    fn props(v: &Value) -> BTreeSet<String> {
        v["properties"]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect()
    }

    fn strings(v: &Value) -> BTreeSet<String> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_str().unwrap().to_owned())
            .collect()
    }

    #[test]
    fn fugue_reads_not_found_shape_matches_fugues_committed_answers() {
        let k = kind("fugue.read");
        let nf = fugue_schema("not_found");
        let post = fugue_schema("public_post");
        assert_eq!(k.not_found_at(), Some(&["body".to_owned()][..]));
        let members: BTreeSet<String> = k.not_found_members().map(str::to_owned).collect();
        let found: BTreeSet<String> = k.found_members().map(str::to_owned).collect();
        assert_eq!(members, props(&nf["$defs"]["NotFound"]));
        assert_eq!(members, strings(&nf["$defs"]["NotFound"]["required"]));
        let post_body = &post["$defs"]["PublicPost"];
        assert!(found.is_subset(&strings(&post_body["required"])));
        // found is pinned exactly: a member dropped from the data would let a
        // body missing it pass as a Post.
        let exact: BTreeSet<String> = ["blocks", "slug", "title"].map(str::to_owned).into();
        assert_eq!(found, exact);
        assert!(members.is_disjoint(&props(post_body)));
        // Both answers have exactly the kind's top-level members.
        let top: BTreeSet<String> = k.answer_members().map(str::to_owned).collect();
        assert_eq!(top, props(&nf));
        assert_eq!(top, props(&post));
        assert_eq!(nf["properties"]["body"]["$ref"], json!("#/$defs/NotFound"));
    }

    #[test]
    fn fugue_latests_items_path_matches_fugues_committed_answer() {
        let latest = fugue_schema("latest");
        let top: BTreeSet<String> = kind("fugue.latest")
            .answer_members()
            .map(str::to_owned)
            .collect();
        assert_eq!(top, props(&latest));
        assert_eq!(
            kind("fugue.latest").items_path(),
            Some(&["body".to_owned(), "items".to_owned()][..])
        );
        assert_eq!(
            latest["$defs"]["LatestPage"]["properties"]["items"]["type"],
            json!("array")
        );
    }

    #[test]
    fn the_largest_answer_cap_is_fugue_reads() {
        assert_eq!(
            shipped().max_answer_bytes(),
            kind("fugue.read").max_bytes().unwrap()
        );
    }

    // Loading rules for the not-found shape.
    fn with_not_found(nf: Value, items: bool) -> Result<PanelVocabulary, CounterpointError> {
        let mut answer =
            json!({"members": ["body", "source"], "required": ["body"], "not_found": nf});
        let max_items = if items {
            answer["items"] = json!(["body", "items"]);
            10
        } else {
            1
        };
        let v = json!({"kinds": [{"kind": "fugue.read", "motif": "fugue", "tool": "fugue.read", "scope": "fugue:read",
            "args": {}, "answer": answer, "max_items": max_items, "show": 1, "max_bytes": 1000}]});
        PanelVocabulary::from_json(&v.to_string())
    }

    fn why(r: Result<PanelVocabulary, CounterpointError>) -> &'static str {
        match r {
            Err(CounterpointError::InvalidPanelVocabulary { why, .. }) => why,
            other => panic!("expected InvalidPanelVocabulary, got {other:?}"),
        }
    }

    #[test]
    fn given_a_not_found_shape_that_doesnt_hold_together_when_built_then_it_fails() {
        let good = json!({"at": ["body"], "members": ["message"], "found": ["slug"]});
        assert!(with_not_found(good.clone(), false).is_ok());
        let cases = [
            (
                json!({"at": ["body"], "members": ["message"], "found": ["slug"]}),
                true,
                "not-found shape on an answer with items",
            ),
            (
                json!({"at": [], "members": ["message"], "found": ["slug"]}),
                false,
                "not-found path is empty",
            ),
            (
                json!({"at": ["source"], "members": ["message"], "found": ["slug"]}),
                false,
                "not-found member not required",
            ),
            (
                json!({"at": ["body"], "members": [], "found": ["slug"]}),
                false,
                "not-found members are empty",
            ),
            (
                json!({"at": ["body"], "members": ["message"], "found": []}),
                false,
                "found members are empty",
            ),
            (
                json!({"at": ["body"], "members": ["message", "message"], "found": ["slug"]}),
                false,
                "duplicate not-found member",
            ),
            (
                json!({"at": ["body"], "members": ["message"], "found": ["message"]}),
                false,
                "not-found and found members overlap",
            ),
            (
                json!({"at": ["Body"], "members": ["message"], "found": ["slug"]}),
                false,
                "not-found shape is not names",
            ),
        ];
        for (nf, items, expected) in cases {
            assert_eq!(why(with_not_found(nf.clone(), items)), expected, "{nf}");
        }
        assert_eq!(
            why(with_not_found(
                json!({"at": ["body"], "members": ["message"], "found": ["slug"], "more": 1}),
                false
            )),
            "malformed vocabulary"
        );
    }
}
