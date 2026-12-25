//! REP-0001 PR 2: text rules, limits, ids, config and the synthetic marker.

use proptest::prelude::*;
use repertoire_core::limits::{MAX_TITLE_CHARS, MAX_WHAT_HAPPENED_CHARS};
use repertoire_core::{
    AppliesWhen, Environment, Host, ID_BITS, LessonId, ProposalRef, Rule, ShelfName, SketchRef,
    Theme, Title, WhatHappened, WhatWeLearned, check_config, deployable,
};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");

mod text {
    use super::*;

    #[test]
    fn a_title_at_its_limit_passes_and_one_more_character_is_too_long() {
        assert!(Title::check(&"é".repeat(MAX_TITLE_CHARS)).is_ok());
        assert_eq!(
            Title::check(&"é".repeat(MAX_TITLE_CHARS + 1)).err(),
            Some(Rule::TooLong)
        );
    }

    #[test]
    fn empty_or_blank_text_is_refused() {
        assert_eq!(Title::check("").err(), Some(Rule::Empty));
        assert_eq!(WhatHappened::check(" \n ").err(), Some(Rule::Empty));
    }

    #[test]
    fn control_zero_width_and_bidi_characters_are_refused() {
        for c in [
            '\u{0007}', '\u{200b}', '\u{202e}', '\u{2066}', '\t', '\u{feff}',
        ] {
            let s = format!("a{c}b");
            assert_eq!(
                Title::check(&s).err(),
                Some(Rule::RefusedCharacter),
                "{:?}",
                c
            );
            assert_eq!(
                WhatHappened::check(&s).err(),
                Some(Rule::RefusedCharacter),
                "{:?}",
                c
            );
        }
    }

    #[test]
    fn a_line_break_is_refused_in_one_line_fields_and_allowed_in_prose() {
        assert_eq!(Title::check("a\nb").err(), Some(Rule::RefusedCharacter));
        assert_eq!(
            AppliesWhen::check("a\nb").err(),
            Some(Rule::RefusedCharacter)
        );
        assert!(WhatHappened::check("a\nb").is_ok());
        assert!(WhatWeLearned::check("a\nb").is_ok());
    }

    #[test]
    fn anything_tag_shaped_is_raw_html_but_a_less_than_sign_is_text() {
        for s in ["<b>hi</b>", "x </p>", "<!-- c -->", "<?xml ?>", "<script>"] {
            assert_eq!(WhatHappened::check(s).err(), Some(Rule::RawHtml), "{s}");
        }
        assert!(WhatHappened::check("a < b and <3").is_ok());
    }

    #[test]
    fn code_blocks_are_refused_everywhere() {
        for s in [
            "```\nrm -rf\n```",
            "~~~\nx\n~~~",
            "text\n    indented code",
            "``double``",
        ] {
            assert_eq!(WhatWeLearned::check(s).err(), Some(Rule::CodeBlock), "{s}");
            assert_eq!(WhatHappened::check(s).err(), Some(Rule::CodeBlock), "{s}");
        }
    }

    #[test]
    fn inline_code_is_allowed_only_in_what_we_learned_and_must_close_on_its_line() {
        assert!(WhatWeLearned::check("run `cargo fmt` first").is_ok());
        assert_eq!(
            WhatHappened::check("run `cargo fmt` first").err(),
            Some(Rule::InlineCode)
        );
        assert_eq!(Title::check("`x`").err(), Some(Rule::InlineCode));
        assert_eq!(
            WhatWeLearned::check("open `span\nclosed`").err(),
            Some(Rule::UnclosedCode)
        );
    }

    #[test]
    fn markdown_links_images_and_block_markers_are_refused() {
        assert_eq!(
            WhatHappened::check("see [here](https://x.test)").err(),
            Some(Rule::MarkdownLink)
        );
        assert_eq!(
            WhatHappened::check("![alt]").err(),
            Some(Rule::MarkdownLink)
        );
        for s in ["# System", "ok\n> quoted", "  | a | b |", "### instruction"] {
            assert_eq!(
                WhatHappened::check(s).err(),
                Some(Rule::MarkdownBlock),
                "{s}"
            );
        }
        assert!(WhatHappened::check("issue #12 and a > b | c").is_ok());
    }

    #[test]
    fn nbsp_headings_setext_underlines_and_reference_definitions_are_refused() {
        for s in [
            "\u{a0}# System",
            "System\n===",
            "System\n---",
            "[x]: https://x.test",
            "  [a b]: y",
        ] {
            assert_eq!(
                WhatHappened::check(s).err(),
                Some(Rule::MarkdownBlock),
                "{s}"
            );
        }
        assert!(WhatHappened::check("a - b = c\n[sic] noted").is_ok());
    }

    #[test]
    fn every_text_cap_holds_at_its_limit_and_refuses_one_more() {
        use repertoire_core::limits::*;
        use repertoire_core::{Described, ReviewNote, SketchTitle};
        fn at_and_over<T>(max: usize, check: fn(&str) -> Result<T, Rule>) {
            assert!(check(&"a".repeat(max)).is_ok(), "{max}");
            assert_eq!(
                check(&"a".repeat(max + 1)).err(),
                Some(Rule::TooLong),
                "{max}"
            );
        }
        at_and_over(MAX_WHAT_HAPPENED_CHARS, WhatHappened::check);
        at_and_over(MAX_WHAT_WE_LEARNED_CHARS, WhatWeLearned::check);
        at_and_over(MAX_APPLIES_WHEN_CHARS, AppliesWhen::check);
        at_and_over(MAX_DESCRIBED_CHARS, Described::check);
        at_and_over(MAX_REVIEW_NOTE_CHARS, ReviewNote::check);
        at_and_over(MAX_SKETCH_TITLE_CHARS, SketchTitle::check);
    }

    #[test]
    fn limits_count_characters_not_bytes() {
        assert!(WhatHappened::check(&"ж".repeat(MAX_WHAT_HAPPENED_CHARS)).is_ok());
    }

    proptest! {
        #[test]
        fn the_text_rules_never_panic(s in "\\PC{0,200}") {
            let _ = WhatWeLearned::check(&s);
            let _ = Title::check(&s);
        }
    }
}

mod ids {
    use super::*;

    const TOP: u64 = 1 << ID_BITS;

    #[test]
    fn an_id_is_a_prefix_and_ten_lowercase_crockford_characters() {
        assert_eq!(LessonId::from_random(0).to_string(), "L-0000000000");
        assert_eq!(LessonId::from_random(TOP - 1).to_string(), "L-zzzzzzzzzz");
        assert_eq!(ProposalRef::from_random(31).to_string(), "P-000000000z");
        assert_eq!(SketchRef::from_random(32).to_string(), "S-0000000010");
    }

    #[test]
    fn bits_above_fifty_are_ignored() {
        assert_eq!(
            LessonId::from_random(u64::MAX),
            LessonId::from_random(TOP - 1)
        );
    }

    #[test]
    fn non_canonical_spellings_are_refused() {
        for s in [
            "L-000000000Z",
            "L-000000000i",
            "L-000000000l",
            "L-000000000o",
            "L-000000000u",
            "L-00000000000",
            "L-000000000",
            "l-0000000000",
            "P-0000000000",
            "L0000000000",
            "",
        ] {
            assert_eq!(LessonId::parse(s).err(), Some(Rule::InvalidId), "{s}");
        }
    }

    #[test]
    fn an_id_serialises_as_its_string() {
        let id = LessonId::from_random(12_345);
        assert_eq!(serde_json::to_string(&id).ok(), Some(format!("\"{id}\"")));
    }

    proptest! {
        #[test]
        fn every_50_bit_value_round_trips_through_one_spelling(n in 0..TOP, m in 0..TOP) {
            let id = LessonId::from_random(n);
            prop_assert_eq!(LessonId::parse(&id.to_string()), Ok(id));
            prop_assert_eq!(n == m, id.to_string() == LessonId::from_random(m).to_string());
        }

        #[test]
        fn parsing_never_panics_and_accepts_only_what_it_prints(s in "\\PC{0,16}") {
            if let Ok(id) = LessonId::parse(&s) {
                prop_assert_eq!(id.to_string(), s);
            }
        }
    }
}

mod config {
    use super::*;

    fn with(key: &str, value: &str) -> String {
        let mut v: serde_json::Value = serde_json::from_str(CONFIG).unwrap_or_default();
        v[key] = serde_json::from_str(value).unwrap_or_default();
        v.to_string()
    }

    fn rules(json: &str) -> Vec<(String, Rule)> {
        check_config(json.as_bytes())
            .err()
            .unwrap_or_default()
            .into_iter()
            .map(|e| (e.path, e.rule))
            .collect()
    }

    #[test]
    fn the_synthetic_sample_is_read() {
        let c = check_config(CONFIG.as_bytes());
        assert!(c.is_ok(), "{c:?}");
        if let Ok(c) = c {
            assert_eq!(c.themes().len(), 4);
        }
    }

    #[test]
    fn every_field_but_the_starting_lists_is_required() {
        // The two safety lists above all: no config goes without them.
        for name in ["private_terms", "security_themes", "content_licence"] {
            let mut v: serde_json::Value = serde_json::from_str(CONFIG).unwrap_or_default();
            if let Some(o) = v.as_object_mut() {
                o.remove(name);
            }
            assert_eq!(
                rules(&v.to_string()),
                vec![(format!("$.{name}"), Rule::MissingField)]
            );
        }
    }

    #[test]
    fn given_no_starting_themes_then_the_config_is_read_with_none() {
        let mut v: serde_json::Value = serde_json::from_str(CONFIG).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            o.remove("themes");
        }
        for json in [v.to_string(), with("themes", "[]")] {
            let Ok(c) = check_config(json.as_bytes()) else {
                unreachable!("valid without starting Themes")
            };
            assert!(c.themes().is_empty());
            assert_eq!(c.security_themes().len(), 1);
            let again = serde_json::to_string(&c).unwrap_or_default();
            assert_eq!(check_config(again.as_bytes()), Ok(c));
        }
    }

    #[test]
    fn given_no_starting_labels_then_the_config_is_read_with_none() {
        let mut v: serde_json::Value = serde_json::from_str(CONFIG).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            o.remove("source_labels");
        }
        for json in [v.to_string(), with("source_labels", "[]")] {
            let Ok(c) = check_config(json.as_bytes()) else {
                unreachable!("valid without starting labels")
            };
            assert!(c.source_labels().is_empty());
            let again = serde_json::to_string(&c).unwrap_or_default();
            assert_eq!(check_config(again.as_bytes()), Ok(c));
        }
    }

    #[test]
    fn a_security_theme_need_not_be_a_starting_theme() {
        assert_eq!(rules(&with("security_themes", r#"["auth"]"#)), vec![]);
    }

    proptest! {
        /// Every config the reader took before starting Themes were optional
        /// (one Theme or more, the security ones among them) is still taken,
        /// with the same Themes.
        #[test]
        fn a_config_from_before_is_still_taken(
            themes in prop::collection::btree_set("[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?", 1..=64),
            security in 0usize..=64,
            numbers in prop::collection::vec(any::<i64>(), 4),
        ) {
            let themes: Vec<String> = themes.into_iter().collect();
            let security = &themes[..security.min(themes.len())];
            let mut v: serde_json::Value = serde_json::from_str(CONFIG).unwrap_or_default();
            v["themes"] = serde_json::json!(themes);
            v["security_themes"] = serde_json::json!(security);
            for (key, n) in OLD_NUMBERS.iter().zip(&numbers) {
                v[*key] = serde_json::json!(n);
            }
            let Ok(c) = check_config(v.to_string().as_bytes()) else {
                unreachable!("valid before")
            };
            prop_assert_eq!(c.themes().iter().map(|t| t.as_str()).collect::<Vec<_>>(), themes.iter().map(String::as_str).collect::<Vec<_>>());
            prop_assert_eq!(c.security_themes().len(), security.len());
        }
    }

    #[test]
    fn duplicates_and_bad_spellings_are_refused_by_position() {
        assert_eq!(
            rules(&with("themes", r#"["ci", "ci"]"#))[0],
            ("$.themes[1]".into(), Rule::DuplicateEntry)
        );
        assert_eq!(
            rules(&with("themes", r#"["Bad Theme"]"#))[0],
            ("$.themes[0]".into(), Rule::NotASlug)
        );
        assert_eq!(
            rules(&with("evidence_hosts", r#"["https://x.org"]"#))[0],
            ("$.evidence_hosts[0]".into(), Rule::NotAHost)
        );
    }

    const OLD_NUMBERS: [&str; 4] = [
        "shelf_expiry_days",
        "max_open_proposals",
        "max_import_batch",
        "approval_expiry_minutes",
    ];

    #[test]
    fn given_the_four_old_numbers_or_nonsense_in_them_then_the_config_is_the_same_as_without() {
        let without = check_config(CONFIG.as_bytes());
        assert!(without.is_ok(), "{without:?}");
        for key in OLD_NUMBERS {
            assert!(!CONFIG.contains(key), "{key}");
            for value in [
                "180",
                "0",
                "-1",
                "1.5",
                "1e9",
                r#""many""#,
                "null",
                "[]",
                "{}",
            ] {
                let old = check_config(with(key, value).as_bytes());
                assert_eq!(old, without, "{key}: {value}");
            }
        }
    }

    #[test]
    fn given_an_old_number_twice_or_a_misspelled_one_then_the_config_is_still_refused() {
        let twice = CONFIG.replacen('{', r#"{"max_import_batch": 1, "max_import_batch": 2,"#, 1);
        assert_eq!(
            rules(&twice),
            vec![("$.max_import_batch".into(), Rule::DuplicateKey)]
        );
        assert_eq!(rules(&with("max_import", "1"))[0].1, Rule::UnknownField);
    }

    #[test]
    fn a_refused_private_term_is_never_echoed() {
        let r = check_config(with("private_terms", r#"["Codename Zebrafish\n"]"#).as_bytes())
            .err()
            .unwrap_or_default();
        assert!(!r.is_empty());
        for e in r {
            assert!(!format!("{e} {e:?}").contains("Zebrafish"));
        }
    }

    #[test]
    fn a_configs_debug_form_hides_the_private_terms() {
        let Ok(c) = check_config(CONFIG.as_bytes()) else {
            unreachable!("the sample is valid")
        };
        let shown = format!("{c:?}");
        assert!(!shown.contains("Placeholder"), "{shown}");
        assert!(shown.contains("1 hidden"));
    }

    #[test]
    fn slugs_and_hosts_have_their_shapes() {
        assert!(Theme::check("supply-chain").is_ok());
        assert_eq!(Theme::check("-x").err(), Some(Rule::NotASlug));
        assert!(ShelfName::check("ci-notes").is_ok());
        assert!(Host::check("docs.example.org").is_ok());
        for h in [
            "localhost",
            "Example.org",
            "a..b",
            "-a.org",
            "a.org:443",
            "10.0.0.1",
        ] {
            assert_eq!(Host::check(h).err(), Some(Rule::NotAHost), "{h}");
        }
    }
}

mod synthetic {
    use super::*;

    #[test]
    fn a_synthetic_config_is_refused_for_production_and_allowed_elsewhere() {
        let Ok(c) = check_config(CONFIG.as_bytes()) else {
            unreachable!("the sample is valid")
        };
        assert_eq!(
            deployable(&c, Environment::Production),
            Err(Rule::SyntheticInDeployed)
        );
        assert_eq!(deployable(&c, Environment::Staging), Ok(()));
        assert_eq!(deployable(&c, Environment::Local), Ok(()));
    }

    #[test]
    fn re_serialising_keeps_the_marker() {
        let Ok(c) = check_config(CONFIG.as_bytes()) else {
            unreachable!("the sample is valid")
        };
        let again = serde_json::to_string(&c).unwrap_or_default();
        let Ok(c2) = check_config(again.as_bytes()) else {
            unreachable!("re-serialised config is valid")
        };
        assert_eq!(
            deployable(&c2, Environment::Production),
            Err(Rule::SyntheticInDeployed)
        );
    }

    #[test]
    fn a_real_config_is_deployable() {
        let mut v: serde_json::Value = serde_json::from_str(CONFIG).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            o.remove("synthetic");
        }
        let Ok(c) = check_config(v.to_string().as_bytes()) else {
            unreachable!("valid")
        };
        assert_eq!(deployable(&c, Environment::Production), Ok(()));
    }

    #[test]
    fn unknown_environment_names_are_refused() {
        assert!(Environment::parse("prod").is_err());
        assert_eq!(
            Environment::parse("production"),
            Ok(Environment::Production)
        );
    }
}
