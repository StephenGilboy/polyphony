//! CTR-0009 PR 1: a Page's Panel Blocks against the closed list
//! (acceptance 5, 8; security 3, 4). Nothing is clamped, trimmed,
//! case-folded or normalised: a Block outside its kind's bounds is refused,
//! naming its position.

#[cfg(test)]
mod panels_blocks {
    use counterpoint::{
        CounterpointError, MAX_PAGE_BLOCKS, MAX_PAGE_BLOCKS_BYTES, PageBlock, PageBlocks,
        PagePlace, PanelBlockRefusal, PanelVocabulary, check_page_blocks,
    };
    use serde_json::{Value, json};

    fn panel(kind: &str, args: Value) -> PageBlock {
        PageBlock::Panel {
            kind: kind.to_owned(),
            args,
        }
    }

    fn page(blocks: Vec<PageBlock>) -> PageBlocks {
        PageBlocks {
            place: PagePlace::Home,
            blocks,
        }
    }

    fn refused(blocks: Vec<PageBlock>) -> (u32, PanelBlockRefusal) {
        match check_page_blocks(&page(blocks)) {
            Err(CounterpointError::InvalidPanelBlock { at, why }) => (at, why),
            other => panic!("expected InvalidPanelBlock, got {other:?}"),
        }
    }

    fn one(kind: &str, args: Value) -> PanelBlockRefusal {
        refused(vec![panel(kind, args)]).1
    }

    fn args_of(kind: &str, args: Value) -> String {
        PanelVocabulary::shipped()
            .unwrap()
            .kind(kind)
            .unwrap()
            .check_args(&args)
            .unwrap()
            .canonical_json()
    }

    #[test]
    fn a_page_of_listed_kinds_within_their_bounds_passes() {
        let p = page(vec![
            PageBlock::Own,
            panel("site.mcp_url", json!({})),
            panel("tonic.profile", json!({})),
            PageBlock::Own,
            panel("fugue.latest", json!({})),
            panel("fugue.read", json!({"slug": "hello-world-2"})),
            panel("site.chat", json!({})),
        ]);
        assert_eq!(check_page_blocks(&p), Ok(()));
    }

    // acceptance 5: an unknown kind is refused, naming the Block by position.
    #[test]
    fn check_page_blocks_refuses_an_unknown_kind_naming_the_block_by_position() {
        let blocks = vec![
            PageBlock::Own,
            panel("fugue.latest", json!({})),
            panel("fugue.search", json!({})),
            panel("nope.nothing", json!({})),
        ];
        assert_eq!(refused(blocks), (2, PanelBlockRefusal::UnknownKind));
    }

    #[test]
    fn check_page_blocks_refuses_arguments_outside_the_kinds_bounds_naming_the_block() {
        let blocks = vec![
            panel("fugue.read", json!({"slug": "fine"})),
            PageBlock::Own,
            panel("fugue.read", json!({"slug": "a".repeat(65)})),
        ];
        assert_eq!(refused(blocks), (2, PanelBlockRefusal::ArgTooLong));
    }

    // security 4: a kind that differs by case or a look-alike is refused,
    // not normalised.
    #[test]
    fn given_a_kind_that_differs_by_case_or_a_look_alike_then_it_is_refused() {
        for kind in [
            "Tonic.profile",
            "tonic.Profile",
            "TONIC.PROFILE",
            "tonic.prоfile", // Cyrillic о
            "fugue.lаtest",  // Cyrillic а
            "fugue.latest ",
            " fugue.latest",
            "fugue.latest\u{200b}",
            "fugue..latest",
            "fugue",
            "",
        ] {
            assert_eq!(
                one(kind, json!({})),
                PanelBlockRefusal::UnknownKind,
                "{kind:?}"
            );
        }
    }

    // security 3: arguments that name another Tool, add fields or exceed a
    // bound are refused, never clamped or ignored.
    #[test]
    fn given_arguments_that_name_another_tool_then_they_are_refused() {
        assert_eq!(
            one("fugue.latest", json!({"tool": "fugue.write"})),
            PanelBlockRefusal::UnknownArg
        );
        assert_eq!(
            one("fugue.read", json!({"slug": "x", "tool": "tonic.contact"})),
            PanelBlockRefusal::UnknownArg
        );
    }

    #[test]
    fn given_a_tool_member_on_the_block_itself_then_the_page_is_refused() {
        let text = json!({"place": "home", "blocks": [
            {"type": "panel", "kind": "fugue.latest", "args": {}, "tool": "fugue.write"}
        ]})
        .to_string();
        assert!(matches!(
            PageBlocks::from_json(&text),
            Err(CounterpointError::MalformedPageBlocks { .. })
        ));
    }

    #[test]
    fn given_added_fields_then_they_are_refused() {
        assert_eq!(
            one("fugue.latest", json!({"cursor": "abc"})),
            PanelBlockRefusal::UnknownArg
        );
        assert_eq!(
            one("site.chat", json!({"x": 1})),
            PanelBlockRefusal::UnknownArg
        );
        assert_eq!(
            one("tonic.profile", json!({"section": "contact"})),
            PanelBlockRefusal::UnknownArg
        );
    }

    #[test]
    fn given_a_bound_exceeded_then_it_is_refused_never_clamped() {
        assert_eq!(
            one("fugue.read", json!({"slug": "a".repeat(65)})),
            PanelBlockRefusal::ArgTooLong
        );
        assert_eq!(
            args_of("fugue.read", json!({"slug": "a".repeat(64)})),
            format!(r#"{{"slug":"{}"}}"#, "a".repeat(64))
        );
    }

    #[test]
    fn given_a_slug_outside_its_charset_then_it_is_refused_never_normalised() {
        for slug in [
            "Hello",
            "hello-",
            "-hello",
            "he--llo",
            "hello world",
            " hello",
            "héllo",
            "hello_",
            "",
        ] {
            assert_eq!(
                one("fugue.read", json!({"slug": slug})),
                PanelBlockRefusal::ArgOutsideCharset,
                "{slug:?}"
            );
        }
    }

    #[test]
    fn given_a_wrong_type_or_missing_argument_then_it_is_refused() {
        assert_eq!(
            one("fugue.read", json!({"slug": 7})),
            PanelBlockRefusal::WrongArgType
        );
        assert_eq!(
            one("fugue.read", json!({"slug": ["a"]})),
            PanelBlockRefusal::WrongArgType
        );
        assert_eq!(one("fugue.read", json!({})), PanelBlockRefusal::MissingArg);
        for args in [json!(null), json!([]), json!("slug"), json!(1)] {
            assert_eq!(one("fugue.latest", args), PanelBlockRefusal::ArgsNotObject);
        }
    }

    // acceptance 8: arguments are the read Tool's own, checked exactly; the
    // canonical form has sorted members and no whitespace.
    #[test]
    fn checked_arguments_are_kept_exactly_in_a_canonical_form() {
        assert_eq!(args_of("fugue.latest", json!({})), "{}");
        assert_eq!(
            args_of("fugue.read", json!({"slug": "a-1"})),
            r#"{"slug":"a-1"}"#
        );
    }

    /// A vocabulary with an integer argument, which no shipped kind has yet.
    fn with_integer() -> PanelVocabulary {
        PanelVocabulary::from_json(
            &json!({"kinds": [
                {"kind": "fugue.latest", "motif": "fugue", "tool": "fugue.latest", "scope": "fugue:read",
                 "args": {"count": {"type": "integer", "min": 1, "max": 10, "required": false},
                          "slug": {"type": "string", "max_chars": 8, "charset": "slug", "required": false}},
                 "answer": {"members": ["body"], "required": ["body"], "items": ["body", "items"]},
                 "max_items": 100, "show": 10, "max_bytes": 5000}
            ]})
            .to_string(),
        )
        .unwrap()
    }

    #[test]
    fn integer_arguments_are_json_integers_within_bounds() {
        let v = with_integer();
        let k = v.kind("fugue.latest").unwrap();
        assert_eq!(
            k.check_args(&json!({"slug": "b", "count": 3}))
                .unwrap()
                .canonical_json(),
            r#"{"count":3,"slug":"b"}"#
        );
        assert_eq!(k.check_args(&json!({})).unwrap().canonical_json(), "{}");
        for (args, why) in [
            (json!({"count": 0}), PanelBlockRefusal::ArgOutOfRange),
            (json!({"count": 11}), PanelBlockRefusal::ArgOutOfRange),
            (json!({"count": -1}), PanelBlockRefusal::ArgOutOfRange),
            (json!({"count": u64::MAX}), PanelBlockRefusal::ArgOutOfRange),
            (json!({"count": 3.0}), PanelBlockRefusal::WrongArgType),
            (json!({"count": 3.5}), PanelBlockRefusal::WrongArgType),
            (json!({"count": "3"}), PanelBlockRefusal::WrongArgType),
            (json!({"count": true}), PanelBlockRefusal::WrongArgType),
            (json!({"slug": "abcdefghi"}), PanelBlockRefusal::ArgTooLong),
        ] {
            assert_eq!(k.check_args(&args).map(|_| ()), Err(why), "{args}");
        }
    }

    #[test]
    fn the_page_checks_against_a_given_vocabulary_too() {
        let v = with_integer();
        let p = page(vec![panel("fugue.latest", json!({"count": 12}))]);
        assert_eq!(
            v.check_page_blocks(&p),
            Err(CounterpointError::InvalidPanelBlock {
                at: 0,
                why: PanelBlockRefusal::ArgOutOfRange
            })
        );
        // fugue.read isn't in this vocabulary.
        let p = page(vec![panel("fugue.read", json!({"slug": "a"}))]);
        assert_eq!(
            v.check_page_blocks(&p),
            Err(CounterpointError::InvalidPanelBlock {
                at: 0,
                why: PanelBlockRefusal::UnknownKind
            })
        );
    }

    #[test]
    fn a_page_over_the_block_cap_is_refused() {
        let full = page(vec![PageBlock::Own; MAX_PAGE_BLOCKS]);
        assert_eq!(check_page_blocks(&full), Ok(()));
        let over = page(vec![PageBlock::Own; MAX_PAGE_BLOCKS + 1]);
        assert_eq!(
            check_page_blocks(&over),
            Err(CounterpointError::TooManyPageBlocks {
                count: MAX_PAGE_BLOCKS + 1
            })
        );
    }

    #[test]
    fn page_blocks_read_from_json_in_their_one_shape() {
        let text = json!({"place": "path", "blocks": [
            {"type": "own"},
            {"type": "panel", "kind": "fugue.read", "args": {"slug": "a"}}
        ]})
        .to_string();
        let p = PageBlocks::from_json(&text).unwrap();
        assert_eq!(p.place, PagePlace::Path);
        assert_eq!(
            p.blocks,
            vec![PageBlock::Own, panel("fugue.read", json!({"slug": "a"}))]
        );
        for bad in [
            json!({"place": "home"}),
            json!({"place": "Home", "blocks": []}),
            json!({"place": "home", "blocks": [], "extra": 1}),
            json!({"place": "home", "blocks": [{"type": "own", "text": "x"}]}),
            json!({"place": "home", "blocks": [{"type": "panel", "kind": "site.chat"}]}),
            json!({"place": "home", "blocks": [{"type": "Panel", "kind": "site.chat", "args": {}}]}),
            json!({"place": "home", "blocks": [{"type": "own", "kind": "site.chat"}]}),
            json!({"place": "home", "blocks": [{"type": "panel", "args": {}}]}),
        ] {
            assert!(
                matches!(
                    PageBlocks::from_json(&bad.to_string()),
                    Err(CounterpointError::MalformedPageBlocks { .. })
                ),
                "{bad}"
            );
        }
    }

    #[test]
    fn given_an_argument_written_twice_then_the_page_is_refused_not_the_last_kept() {
        for text in [
            r#"{"place":"home","blocks":[{"type":"panel","kind":"fugue.read","args":{"slug":"a","slug":"b"}}]}"#,
            r#"{"place":"home","blocks":[{"type":"panel","kind":"fugue.read","kind":"fugue.latest","args":{}}]}"#,
            r#"{"place":"home","place":"path","blocks":[]}"#,
        ] {
            assert!(
                matches!(
                    PageBlocks::from_json(text),
                    Err(CounterpointError::MalformedPageBlocks { .. })
                ),
                "{text}"
            );
        }
    }

    #[test]
    fn page_blocks_over_the_byte_cap_or_block_cap_are_refused_before_checking() {
        let huge = " ".repeat(MAX_PAGE_BLOCKS_BYTES + 1);
        assert_eq!(
            PageBlocks::from_json(&huge),
            Err(CounterpointError::PageBlocksTooLarge {
                len: MAX_PAGE_BLOCKS_BYTES + 1
            })
        );
        let blocks: Vec<Value> = (0..=MAX_PAGE_BLOCKS)
            .map(|_| json!({"type": "own"}))
            .collect();
        let text = json!({"place": "home", "blocks": blocks}).to_string();
        assert_eq!(
            PageBlocks::from_json(&text),
            Err(CounterpointError::TooManyPageBlocks {
                count: MAX_PAGE_BLOCKS + 1
            })
        );
    }

    // FUG-0014 acceptance 9: Pages never nest (D-393).
    #[test]
    fn given_a_page_source_kind_as_a_panel_block_then_it_is_refused() {
        assert_eq!(
            refused(vec![
                PageBlock::Own,
                panel("fugue.latest", json!({})),
                panel("fugue.page", json!({"slot": "home"})),
            ]),
            (2, PanelBlockRefusal::SourceKind)
        );
        assert_eq!(
            one("fugue.page", json!({"slug": "about"})),
            PanelBlockRefusal::SourceKind
        );
    }

    #[test]
    fn the_refusal_never_echoes_the_pages_text() {
        let e = check_page_blocks(&page(vec![panel("secret.thing", json!({}))])).unwrap_err();
        assert!(!format!("{e:?}{e}").contains("secret"));
        let e = check_page_blocks(&page(vec![panel(
            "fugue.read",
            json!({"slug": "Secret-Slug"}),
        )]))
        .unwrap_err();
        assert!(!format!("{e:?}{e}").contains("Secret"));
    }
}
