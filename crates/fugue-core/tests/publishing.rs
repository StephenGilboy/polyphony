//! FUG-0001 behaviour: security scenarios, acceptance scenarios and
//! properties, named for the rule each protects (D-32, D-35).
//!
//! Every fixture is synthetic: "Example Owner", "Example Site", example.com
//! and example.org, and 555 phone numbers.

// Everything sits in cfg(test) modules so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod support {
    pub use fugue_core::limits::*;
    pub use fugue_core::*;
    pub use serde_json::{Value, json};

    pub fn bytes(v: &Value) -> Vec<u8> {
        serde_json::to_vec(v).unwrap()
    }

    pub fn config_json() -> Value {
        json!({
            "notes": {"note_max_chars": 280},
            "frame": {
                "licence": {
                    "name": "Example Licence 1.0",
                    "url": "https://licence.example.org/1.0",
                    "notice": "Free to read and share; other uses need the Owner's permission.",
                    "requests": "Ask your agent to get in touch, or use the chat on the home page; reason: licence request."
                },
                "about": "Example Site, the writing of Example Owner, whose source code is public.",
                "source": "https://code.example.com/example-site"
            },
            "readers": {
                "response_max_chars": 600,
                "display_name_max_chars": 40,
                "featured_max_chars": 120,
                "protected_names": ["Example Owner", "Example Site"],
                "chat_subject": format!("{}A", "C".repeat(42))
            },
            "limits": {
                "post_per_hour": 3, "post_per_day": 7, "total_per_hour": 5, "total_per_day": 11,
                "ip_per_hour": 13, "ip_per_day": 17, "tally_per_hour": 19, "daily_stored_cap": 23
            },
            "moderation": {
                "drop_set": ["S1", "S2", "S3", "S4", "S10"],
                "spam_drop_at": 80, "spam_collect_below": 30,
                "on_topic_min": 60, "constructive_min": 50,
                "mute_after_drops": 3, "daily_call_cap": 29,
                "sorter_harassment_drops": true
            },
            "flood": {"flood_on": 31, "flood_off": 20},
            "owner": {"subject": format!("{}A", "O".repeat(42)), "date_skew_secs": 300},
            "feed": {
                "page_size": 3, "cursor_lifetime_secs": 3600,
                "cursor_future_skew_secs": 60, "push_edits_default": false
            },
            "retention": {
                "held_days": 30, "collected_days": 60, "handled_days": 10,
                "duplicate_key_hours": 24, "drop_count_days": 7
            }
        })
    }

    pub fn config() -> FugueConfig {
        check_config(&bytes(&config_json())).unwrap()
    }

    pub fn frame() -> PublicFrame {
        config().frame().clone()
    }

    pub const TEXT: &str = "## Why\n\nA paragraph with *emphasis*, **strong**, `code` and \
                            [a link](https://docs.example.com/a_(b)).\n\n- one\n- two\n\n1. first\n2. second";

    pub fn post_json() -> Value {
        json!({
            "slug": "first-post",
            "title": "A first post",
            "summary": "What this site is for.",
            "tags": ["writing", "agents"],
            "published": "2027-01-01T10:00:00Z",
            "updated": "2027-01-02T09:30:00Z",
            "revision": 2,
            "blocks": [
                {"kind": "text", "text": TEXT},
                {"kind": "code", "language": "rust", "text": "fn main() {\n\tprintln!(\"<b>hi</b>\");\n}"},
                {"kind": "quote", "text": "Write what you *mean*.", "attribution": "A teacher"},
                {"kind": "prompt", "id": "what_next", "question": "What should the next post be about?"},
                {"kind": "poll", "id": "favourite", "question": "Which part was most useful?",
                 "choices": [{"id": "intro", "label": "The introduction"},
                             {"id": "code", "label": "The code"}]}
            ]
        })
    }

    pub fn post() -> Post {
        check_post(&bytes(&post_json())).unwrap()
    }

    /// A Post whose only Block is a Text holding `text`.
    pub fn text_post(text: &str) -> Value {
        let mut v = post_json();
        v["blocks"] = json!([{"kind": "text", "text": text}]);
        v
    }

    pub fn note_json(text: &str) -> Value {
        json!({"published": "2027-01-03T08:00:00Z", "blocks": [{"kind": "text", "text": text}]})
    }

    pub fn rules<T: std::fmt::Debug>(r: Result<T, Vec<FugueError>>) -> Vec<Rule> {
        r.unwrap_err().into_iter().map(|e| e.rule).collect()
    }

    pub fn post_rules(v: &Value) -> Vec<Rule> {
        rules(check_post(&bytes(v)))
    }

    pub fn text_rule(text: &str) -> Rule {
        parse_text(text).unwrap_err().rule
    }

    pub fn t(s: &str) -> Inline {
        Inline::Text { text: s.to_owned() }
    }

    pub fn url(s: &str) -> HttpsUrl {
        HttpsUrl::try_from(s).unwrap()
    }

    pub fn paragraph(text: &str) -> Vec<Inline> {
        match parse_text(text).unwrap().nodes() {
            [Node::Paragraph { content }] => content.clone(),
            other => panic!("not one paragraph: {other:?}"),
        }
    }

    /// A Post index of generation 1 with no unpublished records; each entry
    /// entered the Feed at its own revision, at the test Post's published
    /// time (FUG-0013's fields).
    pub fn index_json(env: &str, entries: &[(&str, &[u8], u64)]) -> Value {
        json!({
            "environment": env,
            "generation": 1,
            "posts": entries.iter().map(|(slug, b, rev)| json!({
                "slug": slug, "version": ContentHash::of(b).as_str(), "revision": rev,
                "feed_revision": rev, "feed_at": "2027-01-01T10:00:00Z"
            })).collect::<Vec<_>>(),
            "unpublished": []
        })
    }

    pub fn arpeggio_vectors() -> Value {
        serde_json::from_str(include_str!(
            "../../arpeggio-core/tests/fixtures/pii_vectors.json"
        ))
        .unwrap()
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    // -- Raw HTML, character references and script links are refused (B16).

    #[test]
    fn given_raw_html_in_a_post_text_when_checked_then_it_is_refused_not_escaped() {
        for text in [
            "Hello <b>bold</b>",
            "<script>alert(1)</script>",
            "an end tag </p>",
            "a comment <!-- x -->",
            "<?php echo 1; ?>",
            "## Title <img src=x>",
            "- item <a href=x>",
        ] {
            assert_eq!(post_rules(&text_post(text)), vec![Rule::RawHtml], "{text}");
        }
    }

    #[test]
    fn given_an_html_character_reference_when_checked_then_it_is_refused() {
        for text in [
            "a &lt; b",
            "&#106;avascript:x",
            "&#x6A;",
            "&#106 no semicolon",
            "&amp;",
        ] {
            assert_eq!(text_rule(text), Rule::RawHtml, "{text}");
        }
    }

    #[test]
    fn given_a_lone_less_than_or_ampersand_when_checked_then_it_is_kept_as_text() {
        assert_eq!(paragraph("if a < b & c"), vec![t("if a < b & c")]);
        assert_eq!(paragraph("AT&T"), vec![t("AT&T")]);
    }

    #[test]
    fn given_a_script_scheme_link_when_checked_then_it_is_refused() {
        for text in [
            "[x](javascript:alert(1))",
            "[x](vbscript:msgbox)",
            "[x](data:text/html,hi)",
            "click javascript:alert(1)",
            "JavaScript:void(0) in text",
            "[x](https://e.example.com/?q=javascript:x)",
        ] {
            let rule = text_rule(text);
            assert!(
                matches!(rule, Rule::ScriptLink | Rule::InvalidLink),
                "{text}: {rule:?}"
            );
        }
        assert_eq!(text_rule("see JavaScript:alert(1)"), Rule::ScriptLink);
        assert_eq!(
            text_rule("[x](https://e.example.com/?q=javascript:x)"),
            Rule::ScriptLink
        );
    }

    #[test]
    fn given_raw_html_in_a_note_when_checked_then_it_is_refused() {
        let r = check_note(&bytes(&note_json("a <i>note</i>")), &config());
        assert_eq!(rules(r), vec![Rule::RawHtml]);
    }

    #[test]
    fn given_markup_in_plain_text_fields_when_checked_then_it_is_refused() {
        let mut v = post_json();
        v["title"] = json!("A <b>title</b>");
        v["summary"] = json!("javascript:alert(1)");
        v["blocks"][3]["question"] = json!("What &amp; why?");
        v["blocks"][4]["choices"][0]["label"] = json!("<i>one</i>");
        v["blocks"][2]["attribution"] = json!("<em>x</em>");
        let mut got = post_rules(&v);
        got.sort();
        assert_eq!(
            got,
            vec![
                Rule::RawHtml,
                Rule::RawHtml,
                Rule::RawHtml,
                Rule::RawHtml,
                Rule::ScriptLink
            ]
        );
    }

    #[test]
    fn given_markup_in_a_code_block_or_code_span_when_checked_then_it_is_kept() {
        let mut v = post_json();
        v["blocks"] = json!([
            {"kind": "code", "language": "html", "text": "<script>alert(1)</script>"},
            {"kind": "text", "text": "Write `<script>` and `&lt;` in code."}
        ]);
        let post = check_post(&bytes(&v)).unwrap();
        let Block::Text { text } = &post.blocks()[1] else {
            panic!()
        };
        let [Node::Paragraph { content }] = text.nodes() else {
            panic!()
        };
        assert!(content.contains(&Inline::Code {
            text: "<script>".to_owned()
        }));
    }

    // -- Hiding routes: the checks run on the parsed tree.

    #[test]
    fn given_markup_behind_a_backslash_escape_when_parsed_then_it_is_refused() {
        assert_eq!(text_rule("\\<script>alert(1)"), Rule::RawHtml);
        assert_eq!(text_rule("<\\!-- hidden -->"), Rule::RawHtml);
        assert_eq!(text_rule("&\\#106;avascript:x"), Rule::RawHtml);
    }

    #[test]
    fn given_markup_after_an_unclosed_backtick_when_parsed_then_it_is_refused() {
        assert_eq!(text_rule("`x <b>y"), Rule::RawHtml);
    }

    #[test]
    fn given_markup_split_across_emphasis_when_parsed_then_it_is_refused() {
        assert_eq!(text_rule("<scr*ipt*>"), Rule::RawHtml);
        assert_eq!(text_rule("<*script*>"), Rule::RawHtml);
        assert_eq!(text_rule("java*script*:alert(1)"), Rule::ScriptLink);
    }

    #[test]
    fn given_markup_in_link_text_when_parsed_then_it_is_refused() {
        assert_eq!(
            text_rule("[<b>x</b>](https://e.example.com)"),
            Rule::RawHtml
        );
    }

    #[test]
    fn given_an_empty_code_span_or_one_edged_with_a_backtick_when_parsed_then_no_such_code_node_comes_back()
     {
        // Backtick runs are maximal, so an empty span or one whose content
        // starts or ends with a backtick can't be written: each try is
        // literal text or a span with a space at its edge.
        assert_eq!(paragraph("an empty `` here"), vec![t("an empty `` here")]);
        for text in ["x `` `a `` y", "` `` `", "x ``` `` ``` y", "`a``"] {
            for node in paragraph(text) {
                if let Inline::Code { text: code } = node {
                    assert!(
                        !code.is_empty() && !code.starts_with('`') && !code.ends_with('`'),
                        "{text:?}"
                    );
                }
            }
        }
    }

    // -- Attribute values are closed patterns.

    #[test]
    fn given_a_code_language_holding_attribute_breakers_when_checked_then_it_is_refused() {
        for language in ["rust\"", "a>b", "a b", "a`b", "{x}", "Rust", "café", ""] {
            let mut v = post_json();
            v["blocks"][1]["language"] = json!(language);
            assert_eq!(post_rules(&v), vec![Rule::InvalidId], "{language:?}");
        }
    }

    #[test]
    fn given_a_link_url_holding_attribute_breakers_when_checked_then_it_is_refused() {
        for u in [
            "https://e.example.com/\"x",
            "https://e.example.com/it's",
            "https://e.example.com/<x>",
            "https://e.example.com/{x}",
            "https://e.example.com/`x`",
            "https://e.example.com/caf\u{e9}",
            "https://user@e.example.com/",
            "https://e.example.com:8443/",
            "https://1.2.3.4/",
            "https://[::1]/",
            "http://e.example.com/",
            "https://localhost/",
            "https://E.example.com/",
            "https://e.example.com/%zz",
        ] {
            assert_eq!(text_rule(&format!("[x]({u})")), Rule::InvalidLink, "{u}");
        }
        assert_eq!(text_rule("[x](https://e.example.com/a b)"), Rule::LinkTitle);
    }

    // -- The email and phone net, the same as Arpeggio's (D-51).

    #[test]
    fn given_arpeggio_vectors_when_checked_by_fugues_net_then_every_answer_is_the_same() {
        let v = arpeggio_vectors();
        for (net, f) in [
            ("email", net::contains_email_address as fn(&str) -> bool),
            ("phone", net::contains_phone_number),
        ] {
            for s in v[net]["refuse"].as_array().unwrap() {
                assert!(f(s.as_str().unwrap()), "{net} should refuse {s}");
            }
            for s in v[net]["pass"].as_array().unwrap() {
                assert!(!f(s.as_str().unwrap()), "{net} should pass {s}");
            }
        }
    }

    #[test]
    fn given_an_email_address_or_phone_number_anywhere_in_a_post_when_checked_then_it_is_refused() {
        let cases = [
            ("/title", json!("Mail someone@example.com")),
            ("/summary", json!("Call (555) 123-4567")),
            (
                "/blocks/0/text",
                json!("Write to someone@example.com today"),
            ),
            ("/blocks/0/text", json!("Call 555\\-123\\-4567")),
            (
                "/blocks/0/text",
                json!("[me](https://e.example.com/someone@example.com)"),
            ),
            ("/blocks/0/text", json!("Call `555-123-4567`")),
            ("/blocks/1/text", json!("let phone = \"555 123 4567\";")),
            ("/blocks/2/attribution", json!("someone@example.org")),
            ("/blocks/3/question", json!("Text 555.123.4567?")),
            ("/blocks/4/choices/0/label", json!("+1 555 0100")),
        ];
        for (at, value) in cases {
            let mut v = post_json();
            *v.pointer_mut(at).unwrap() = value.clone();
            let got = post_rules(&v);
            assert!(
                got == vec![Rule::EmailAddress] || got == vec![Rule::PhoneNumber],
                "{at} = {value}: {got:?}"
            );
        }
    }

    #[test]
    fn given_an_email_address_in_a_note_when_checked_then_it_is_refused() {
        let r = check_note(&bytes(&note_json("ping someone@example.com")), &config());
        assert_eq!(rules(r), vec![Rule::EmailAddress]);
    }

    // -- The config's frame.

    #[test]
    fn given_a_frame_text_holding_an_email_address_phone_number_or_markup_when_checked_then_it_is_refused()
     {
        for (at, value, rule) in [
            (
                "/frame/licence/requests",
                "Write to owner@example.com",
                Rule::EmailAddress,
            ),
            (
                "/frame/licence/requests",
                "Call 555-123-4567",
                Rule::PhoneNumber,
            ),
            ("/frame/licence/notice", "<b>Free</b>", Rule::RawHtml),
            ("/frame/about", "javascript:alert(1)", Rule::ScriptLink),
            ("/frame/licence/name", "", Rule::Empty),
            (
                "/frame/licence/url",
                "http://licence.example.org/",
                Rule::InvalidLink,
            ),
            (
                "/frame/source",
                "ftp://code.example.com/",
                Rule::InvalidLink,
            ),
            (
                "/frame/source",
                "https://code.example.com/?x=javascript:1",
                Rule::ScriptLink,
            ),
        ] {
            let mut v = config_json();
            *v.pointer_mut(at).unwrap() = json!(value);
            assert_eq!(
                rules(check_config(&bytes(&v))),
                vec![rule],
                "{at} = {value}"
            );
        }
    }

    #[test]
    fn given_a_config_missing_a_frame_field_when_checked_then_it_is_refused() {
        let mut v = config_json();
        v["frame"]["licence"]
            .as_object_mut()
            .unwrap()
            .remove("requests");
        assert_eq!(rules(check_config(&bytes(&v))), vec![Rule::MissingField]);
    }

    // -- Shape before any other rule.

    #[test]
    fn given_invalid_utf8_when_checked_then_it_is_refused_first() {
        let mut b = bytes(&text_post("<b>x</b>"));
        b.push(0xFF);
        assert_eq!(rules(check_post(&b)), vec![Rule::InvalidUtf8]);
        assert_eq!(
            rules(check_note(&[0xC0, 0x80], &config())),
            vec![Rule::InvalidUtf8]
        );
        assert_eq!(
            rules(accept_post_index(&[0xFE], Environment::Staging)),
            vec![Rule::InvalidUtf8]
        );
        assert_eq!(rules(check_config(&[0xFF])), vec![Rule::InvalidUtf8]);
    }

    #[test]
    fn given_a_refused_character_when_checked_then_it_is_refused_before_markup_or_the_net() {
        let mut v = text_post("<b>x</b> someone@example.com \u{202E}");
        v["title"] = json!("<b>bold</b>");
        assert_eq!(post_rules(&v), vec![Rule::RefusedCharacter]);
        let r = check_note(&bytes(&note_json("a\u{200B}<b>")), &config());
        assert_eq!(rules(r), vec![Rule::RefusedCharacter]);
        let r = check_config(&bytes(
            &json!({"notes": {"note_max_chars": 1}, "\u{200B}": 1}),
        ));
        assert_eq!(rules(r), vec![Rule::RefusedCharacter]);
    }

    #[test]
    fn given_a_tab_or_carriage_return_in_text_when_checked_then_it_is_refused() {
        assert_eq!(post_rules(&text_post("a\tb")), vec![Rule::RefusedCharacter]);
        assert_eq!(
            post_rules(&text_post("a\r\nb")),
            vec![Rule::RefusedCharacter]
        );
        let mut v = post_json();
        v["title"] = json!("two\nlines");
        assert_eq!(post_rules(&v), vec![Rule::RefusedCharacter]);
    }

    #[test]
    fn given_oversized_input_when_checked_then_it_is_refused_before_parsing() {
        let big = vec![b' '; MAX_POST_BYTES + 1];
        assert_eq!(rules(check_post(&big)), vec![Rule::TooLarge]);
        let big = vec![b' '; MAX_NOTE_BYTES + 1];
        assert_eq!(rules(check_note(&big, &config())), vec![Rule::TooLarge]);
        let big = vec![b' '; MAX_CONFIG_BYTES + 1];
        assert_eq!(rules(check_config(&big)), vec![Rule::TooLarge]);
        let big = vec![b' '; MAX_INDEX_BYTES + 1];
        assert_eq!(
            rules(accept_post_index(&big, Environment::Staging)),
            vec![Rule::TooLarge]
        );
    }

    #[test]
    fn given_oversized_fields_when_checked_then_they_are_refused() {
        let mut v = post_json();
        v["title"] = json!("x".repeat(MAX_TITLE_CHARS + 1));
        v["blocks"][0]["text"] = json!("y".repeat(MAX_BLOCK_CHARS + 1));
        assert_eq!(post_rules(&v), vec![Rule::TooLong, Rule::TooLong]);
        let mut v = post_json();
        v["tags"] = json!((0..=MAX_TAGS).map(|i| format!("t{i}")).collect::<Vec<_>>());
        assert_eq!(post_rules(&v), vec![Rule::TooMany]);
    }

    #[test]
    fn given_deep_nesting_when_checked_then_it_is_refused_before_parsing() {
        let deep = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert_eq!(rules(check_post(deep.as_bytes())), vec![Rule::TooDeep]);
        assert_eq!(
            rules(check_note(deep.as_bytes(), &config())),
            vec![Rule::TooDeep]
        );
        assert_eq!(rules(check_config(deep.as_bytes())), vec![Rule::TooDeep]);
        assert_eq!(
            rules(accept_post_index(deep.as_bytes(), Environment::Staging)),
            vec![Rule::TooDeep]
        );
    }

    #[test]
    fn given_deep_inline_nesting_when_parsed_then_it_is_refused() {
        assert_eq!(
            text_rule("*a **b [c *d **e** d*](https://e.example.com) b** a*"),
            Rule::TooDeep
        );
        assert!(parse_text("*a **b [c *d* c](https://e.example.com) b** a*").is_ok());
    }

    #[test]
    fn given_duplicate_reserved_or_unknown_keys_when_checked_then_they_are_refused() {
        let dup = br#"{"slug":"a","slug":"b"}"#;
        assert_eq!(rules(check_post(dup)), vec![Rule::DuplicateKey]);
        let proto = br#"{"__proto__":{}}"#;
        assert_eq!(rules(check_config(proto)), vec![Rule::ReservedKey]);
        let mut v = post_json();
        v["blocks"][0]["html"] = json!("<b>");
        assert_eq!(post_rules(&v), vec![Rule::UnknownField]);
    }

    #[test]
    fn given_a_float_or_minus_zero_revision_when_checked_then_it_is_refused() {
        for revision in ["1.0", "-0", "1e2"] {
            let text = serde_json::to_string(&post_json())
                .unwrap()
                .replace("\"revision\":2", &format!("\"revision\":{revision}"));
            assert_eq!(
                rules(check_post(text.as_bytes())),
                vec![Rule::NotAnInteger],
                "{revision}"
            );
        }
    }

    #[test]
    fn given_an_error_when_shown_then_its_sample_is_escaped_printable_ascii() {
        let e = &check_post(&bytes(&text_post("a <b>\u{202E}"))).unwrap_err()[0];
        let sample = e.sample.as_deref().unwrap();
        assert!(
            sample.bytes().all(|b| (0x20..0x7F).contains(&b)),
            "{sample}"
        );
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    // -- A Post becomes a typed Block tree with author ids kept.

    #[test]
    fn given_a_post_with_all_five_block_kinds_when_checked_then_it_becomes_a_typed_block_tree() {
        let post = post();
        assert_eq!(post.slug().as_str(), "first-post");
        assert_eq!(post.title().as_str(), "A first post");
        assert_eq!(post.revision().get(), 2);
        assert_eq!(post.tags().len(), 2);
        assert!(matches!(&post.blocks()[0], Block::Text { .. }));
        assert!(
            matches!(&post.blocks()[1], Block::Code { language: Some(l), text } if l.as_str() == "rust" && text.as_str().contains('\t'))
        );
        assert!(
            matches!(&post.blocks()[2], Block::Quote { attribution: Some(a), .. } if a.as_str() == "A teacher")
        );
        assert!(
            matches!(&post.blocks()[3], Block::Prompt { id, .. } if id.as_str() == "what_next")
        );
        let Block::Poll { id, choices, .. } = &post.blocks()[4] else {
            panic!()
        };
        assert_eq!(id.as_str(), "favourite");
        assert_eq!(choices[1].id.as_str(), "code");
        assert_eq!(choices[1].label.as_str(), "The code");
    }

    #[test]
    fn given_the_same_prompt_and_poll_ids_in_a_new_revision_when_checked_then_they_are_kept() {
        let mut v = post_json();
        v["revision"] = json!(3);
        v["blocks"][0]["text"] = json!("Rewritten.");
        let next = check_post(&bytes(&v)).unwrap();
        assert_eq!(next.blocks()[3], post().blocks()[3]);
        assert_eq!(next.blocks()[4], post().blocks()[4]);
    }

    #[test]
    fn given_a_prompt_and_a_poll_sharing_an_id_when_checked_then_it_is_refused() {
        let mut v = post_json();
        v["blocks"][4]["id"] = json!("what_next");
        assert_eq!(post_rules(&v), vec![Rule::DuplicateId]);
    }

    #[test]
    fn given_more_prompts_and_polls_than_the_limit_when_checked_then_it_is_refused() {
        let mut v = post_json();
        v["blocks"] = json!(
            (0..=MAX_INTERACTIVE_BLOCKS)
                .map(|i| json!({"kind": "prompt", "id": format!("p{i}"), "question": "Why?"}))
                .collect::<Vec<_>>()
        );
        assert_eq!(post_rules(&v), vec![Rule::TooMany]);
    }

    #[test]
    fn given_updated_before_published_when_checked_then_it_is_refused() {
        let mut v = post_json();
        v["updated"] = json!("2026-12-31T23:59:59Z");
        assert_eq!(post_rules(&v), vec![Rule::UpdatedBeforePublished]);
    }

    #[test]
    fn given_bad_slugs_tags_and_times_when_checked_then_each_is_refused() {
        let mut v = post_json();
        v["slug"] = json!("First-Post");
        v["tags"] = json!(["writing", "writing"]);
        v["published"] = json!("2027-02-30T10:00:00Z");
        let got = post_rules(&v);
        assert_eq!(
            got,
            vec![Rule::InvalidId, Rule::DuplicateId, Rule::InvalidTimestamp]
        );
    }

    #[test]
    fn given_a_post_without_blocks_when_checked_then_it_is_refused() {
        let mut v = post_json();
        v["blocks"] = json!([]);
        assert_eq!(post_rules(&v), vec![Rule::TooFew]);
    }

    // -- The Markdown subset.

    #[test]
    fn given_text_with_headings_lists_emphasis_code_and_links_when_parsed_then_each_becomes_a_node()
    {
        let tree = parse_text(TEXT).unwrap();
        let nodes = tree.nodes();
        assert_eq!(
            nodes[0],
            Node::Heading {
                level: 2,
                content: vec![t("Why")]
            }
        );
        assert_eq!(
            nodes[1],
            Node::Paragraph {
                content: vec![
                    t("A paragraph with "),
                    Inline::Emphasis {
                        content: vec![t("emphasis")]
                    },
                    t(", "),
                    Inline::Strong {
                        content: vec![t("strong")]
                    },
                    t(", "),
                    Inline::Code {
                        text: "code".to_owned()
                    },
                    t(" and "),
                    Inline::Link {
                        content: vec![t("a link")],
                        url: url("https://docs.example.com/a_(b)")
                    },
                    t("."),
                ]
            }
        );
        assert_eq!(
            nodes[2],
            Node::List {
                ordered: false,
                items: vec![vec![t("one")], vec![t("two")]]
            }
        );
        assert_eq!(
            nodes[3],
            Node::List {
                ordered: true,
                items: vec![vec![t("first")], vec![t("second")]]
            }
        );
    }

    #[test]
    fn given_a_link_when_parsed_then_it_is_kept_as_text_and_url_never_markup() {
        let json =
            serde_json::to_value(parse_text("[home](https://www.example.com/)").unwrap()).unwrap();
        assert_eq!(
            json,
            json!({"nodes": [{"kind": "paragraph", "content": [
                {"kind": "link", "content": [{"kind": "text", "text": "home"}],
                 "url": "https://www.example.com/"}
            ]}]})
        );
    }

    #[test]
    fn given_headings_of_levels_two_to_four_when_parsed_then_they_are_kept() {
        for level in 2..=4u8 {
            let text = format!("{} Title", "#".repeat(usize::from(level)));
            assert!(matches!(
                parse_text(&text).unwrap().nodes(),
                [Node::Heading { level: l, .. }] if *l == level
            ));
        }
        assert_eq!(paragraph("#hashtag"), vec![t("#hashtag")]);
    }

    #[test]
    fn given_constructs_outside_the_subset_when_parsed_then_each_is_refused_with_its_rule() {
        for (text, rule) in [
            ("> quoted", Rule::BlockQuote),
            ("```\ncode\n```", Rule::CodeFence),
            ("~~~\ncode\n~~~", Rule::CodeFence),
            ("    indented code", Rule::IndentedCode),
            ("- a\n  - nested", Rule::NestedList),
            ("- a\n 1. nested", Rule::NestedList),
            (
                "![alt](https://img.example.com/a.png)",
                Rule::ImageNotSupported,
            ),
            ("[ref]: https://e.example.com", Rule::ReferenceDefinition),
            ("[^1]: a footnote", Rule::Footnote),
            ("# Level one", Rule::HeadingLevel),
            ("##### Level five", Rule::HeadingLevel),
            ("###### Level six", Rule::HeadingLevel),
            ("***bold italic***", Rule::AmbiguousEmphasis),
            ("___bold italic___", Rule::AmbiguousEmphasis),
            ("*__mixed__*", Rule::AmbiguousEmphasis),
            ("---", Rule::ThematicBreak),
            ("* * *", Rule::ThematicBreak),
            ("Title\n=====", Rule::SetextHeading),
            ("an *unclosed emphasis", Rule::UnclosedEmphasis),
            ("**a _b** c_", Rule::UnclosedEmphasis),
            ("*a _b_ c*", Rule::AmbiguousEmphasis),
            ("**a __b__ c**", Rule::AmbiguousEmphasis),
            ("[x](https://e.example.com/a(b", Rule::UnclosedLink),
            ("[x](https://e.example.com \"title\")", Rule::LinkTitle),
            ("[](https://e.example.com)", Rule::Empty),
        ] {
            assert_eq!(text_rule(text), rule, "{text:?}");
        }
    }

    #[test]
    fn given_snake_case_and_a_spaced_star_when_parsed_then_they_stay_text() {
        assert_eq!(
            paragraph("call snake_case_name now"),
            vec![t("call snake_case_name now")]
        );
        assert_eq!(paragraph("2 * 3 = 6"), vec![t("2 * 3 = 6")]);
        assert_eq!(paragraph("\\*not emphasis\\*"), vec![t("*not emphasis*")]);
        assert_eq!(paragraph("[sic] as written"), vec![t("[sic] as written")]);
    }

    #[test]
    fn given_an_unclosed_backtick_when_parsed_then_it_is_literal_text() {
        assert_eq!(paragraph("a ` b"), vec![t("a ` b")]);
    }

    #[test]
    fn given_a_code_span_inside_link_text_when_parsed_then_code_spans_bind_first() {
        assert_eq!(
            paragraph("[`]`](https://e.example.com)"),
            vec![Inline::Link {
                content: vec![Inline::Code {
                    text: "]".to_owned()
                }],
                url: url("https://e.example.com")
            }]
        );
    }

    #[test]
    fn given_a_url_with_balanced_parentheses_when_parsed_then_it_is_kept_and_unbalanced_is_refused()
    {
        assert!(parse_text("[w](https://w.example.org/A_(b)_c)").is_ok());
        assert!(parse_text("[w](https://w.example.org/A_%29)").is_ok());
        assert_eq!(
            text_rule("[w](https://w.example.org/A_(b)"),
            Rule::UnclosedLink
        );
    }

    #[test]
    fn given_escapes_and_line_breaks_when_parsed_then_text_nodes_are_merged_canonically() {
        assert_eq!(paragraph("a\\*b\\_c"), vec![t("a*b_c")]);
        assert_eq!(
            paragraph("one\ntwo"),
            vec![t("one"), Inline::SoftBreak, t("two")]
        );
    }

    #[test]
    fn given_a_list_item_with_a_continuation_line_when_parsed_then_the_item_continues() {
        let tree = parse_text("- first line\n  still first\n- second").unwrap();
        assert_eq!(
            tree.nodes(),
            [Node::List {
                ordered: false,
                items: vec![
                    vec![t("first line"), Inline::SoftBreak, t("still first")],
                    vec![t("second")]
                ]
            }]
        );
    }

    // -- The round trip.

    #[test]
    fn given_an_accepted_text_when_printed_and_parsed_again_then_the_same_tree_comes_back() {
        for text in [
            TEXT,
            "a\\*b and snake_case and _em_ and __strong__",
            "#hashtag\n\\- not a list\n1\\. not a list",
            "x `a``b` y and ``a`b``",
            "[a *b* `c`](https://e.example.com/x_(y)) and wow\\![x](https://e.example.com)",
            "## A # heading\n\n- a\n  b\n- c\n\n1. x\n\n1. y",
        ] {
            let tree = parse_text(text).unwrap();
            let printed = to_subset_markdown(tree.nodes());
            assert_eq!(
                parse_text(&printed).unwrap(),
                tree,
                "{text:?} printed as {printed:?}"
            );
        }
    }

    // -- Notes.

    #[test]
    fn given_a_note_of_one_text_block_within_the_limit_when_checked_then_it_is_accepted() {
        let note = check_note(&bytes(&note_json("Short *and* sweet.")), &config()).unwrap();
        assert_eq!(note.published().as_str(), "2027-01-03T08:00:00Z");
        assert_eq!(note.text().nodes().len(), 1);
    }

    #[test]
    fn given_a_note_over_its_configured_length_when_checked_then_it_is_too_long() {
        let max = config().notes().note_max_chars();
        assert!(check_note(&bytes(&note_json(&"a".repeat(max))), &config()).is_ok());
        let r = check_note(&bytes(&note_json(&"a".repeat(max + 1))), &config());
        assert_eq!(rules(r), vec![Rule::TooLong]);
    }

    #[test]
    fn given_a_note_with_anything_but_one_text_block_when_checked_then_it_is_refused() {
        for blocks in [
            json!([]),
            json!([{"kind": "text", "text": "a"}, {"kind": "text", "text": "b"}]),
            json!([{"kind": "code", "text": "x"}]),
            json!([{"kind": "prompt", "id": "p", "question": "Why?"}]),
        ] {
            let v = json!({"published": "2027-01-03T08:00:00Z", "blocks": blocks});
            assert_eq!(
                rules(check_note(&bytes(&v), &config())),
                vec![Rule::NoteOneTextBlock],
                "{v}"
            );
        }
    }

    #[test]
    fn given_a_note_max_above_the_ceiling_when_the_config_is_checked_then_it_is_refused() {
        let mut v = config_json();
        v["notes"]["note_max_chars"] = json!(MAX_NOTE_CHARS + 1);
        assert_eq!(rules(check_config(&bytes(&v))), vec![Rule::OutOfRange]);
        v["notes"]["note_max_chars"] = json!(0);
        assert_eq!(rules(check_config(&bytes(&v))), vec![Rule::OutOfRange]);
    }

    // -- Polls.

    #[test]
    fn given_a_poll_with_too_few_or_too_many_choices_when_checked_then_it_is_refused() {
        let choice = |i: usize| json!({"id": format!("c{i}"), "label": format!("Choice {i}")});
        for (count, rule) in [(1, Rule::TooFew), (MAX_POLL_CHOICES + 1, Rule::TooMany)] {
            let mut v = post_json();
            v["blocks"][4]["choices"] = json!((0..count).map(choice).collect::<Vec<_>>());
            assert_eq!(post_rules(&v), vec![rule], "{count}");
        }
        for count in [MIN_POLL_CHOICES, MAX_POLL_CHOICES] {
            let mut v = post_json();
            v["blocks"][4]["choices"] = json!((0..count).map(choice).collect::<Vec<_>>());
            assert!(check_post(&bytes(&v)).is_ok(), "{count}");
        }
    }

    #[test]
    fn given_a_poll_with_duplicate_choice_ids_or_folded_labels_when_checked_then_it_is_refused() {
        let mut v = post_json();
        v["blocks"][4]["choices"][1]["id"] = json!("intro");
        assert_eq!(post_rules(&v), vec![Rule::DuplicateId]);
        for label in [
            "the INTRODUCTION",
            "The  introduction ",
            "Th\u{e9} introduction",
            "Ｔｈｅ introduction",
            "The intr\u{043E}duction",
        ] {
            let mut v = post_json();
            v["blocks"][4]["choices"][1]["label"] = json!(label);
            assert_eq!(post_rules(&v), vec![Rule::DuplicateLabel], "{label:?}");
        }
    }

    /// A stored Post is checked again when it is read, so the look-alikes only
    /// the display-name check reads mustn't make one that passed fail.
    #[test]
    fn given_a_post_with_look_alikes_only_the_name_check_reads_when_checked_then_it_still_passes() {
        let mut v = post_json();
        v["blocks"][4]["choices"][0]["label"] = json!("Bet");
        v["blocks"][4]["choices"][1]["label"] = json!("\u{432}\u{3ad}\u{442}");
        assert!(check_post(&bytes(&v)).is_ok());
        for text in [
            "[\u{43d}ere](https://e.example.com/)",
            "[h\u{3ad}re](https://e.example.com/)",
        ] {
            let mut v = post_json();
            v["blocks"][0]["text"] = json!(text);
            assert!(check_post(&bytes(&v)).is_ok(), "{text}");
            assert!(
                check_note(&bytes(&note_json(text)), &config()).is_ok(),
                "{text}"
            );
        }
    }

    // -- D-121's content rules.

    #[test]
    fn given_a_post_or_note_that_skips_a_heading_level_when_checked_then_it_is_refused_with_the_block()
     {
        // The page's title is the level 1 heading, so a Post or Note starts at
        // level 2 and each heading goes at most one level deeper, across Blocks.
        for (texts, at) in [
            (vec!["### Too deep"], 0),
            (vec!["#### Too deep"], 0),
            (vec!["## A\n\n#### C"], 0),
            (vec!["## A", "#### C"], 1),
            (vec!["## A\n\n### B", "Words.", "## C\n\n#### E"], 2),
        ] {
            let mut v = post_json();
            v["blocks"] = json!(
                texts
                    .iter()
                    .map(|t| json!({"kind": "text", "text": t}))
                    .collect::<Vec<_>>()
            );
            let errs = check_post(&bytes(&v)).unwrap_err();
            assert_eq!(
                errs.iter().map(|e| e.rule).collect::<Vec<_>>(),
                vec![Rule::HeadingSkipped],
                "{texts:?}"
            );
            assert_eq!(errs[0].path, format!("$.blocks[{at}].text"), "{texts:?}");
        }
        let mut v = post_json();
        v["blocks"] = json!([
            {"kind": "text", "text": "## A\n\n### B\n\n#### C"},
            {"kind": "text", "text": "## D\n\n### E"},
        ]);
        assert!(check_post(&bytes(&v)).is_ok());
        for (quote, at) in [("#### Too deep", 2), ("### Fine", 2)] {
            let mut v = post_json();
            v["blocks"][2]["text"] = json!(quote);
            let r = check_post(&bytes(&v));
            if quote == "### Fine" {
                assert!(r.is_ok(), "quote {quote:?}");
            } else {
                let errs = r.unwrap_err();
                assert_eq!(
                    errs.iter().map(|e| e.rule).collect::<Vec<_>>(),
                    vec![Rule::HeadingSkipped]
                );
                assert_eq!(errs[0].path, format!("$.blocks[{at}].text"));
            }
        }
        let r = check_note(&bytes(&note_json("### Too deep")), &config());
        assert_eq!(rules(r), vec![Rule::HeadingSkipped]);
        assert!(check_note(&bytes(&note_json("## Fine\n\nWords.")), &config()).is_ok());
    }

    #[test]
    fn given_a_post_or_note_with_link_text_that_is_a_bare_url_or_says_here_when_checked_then_it_is_refused_with_the_block()
     {
        for text in [
            "[here](https://e.example.com/)",
            "[Click HERE](https://e.example.com/)",
            "Read it [ *here* ](https://e.example.com/).",
            "[read more](https://e.example.com/)",
            "[link](https://e.example.com/)",
            "[https://e.example.com/](https://e.example.com/)",
            "[e.example.com/a](https://e.example.com/a)",
            "[www.example.com](https://www.example.com/)",
            "[\u{201C}here\u{201D}](https://e.example.com/)",
            "[e.example.com.](https://e.example.com/)",
        ] {
            let mut v = post_json();
            v["blocks"][0]["text"] = json!(text);
            let errs = check_post(&bytes(&v)).unwrap_err();
            assert_eq!(
                errs.iter().map(|e| e.rule).collect::<Vec<_>>(),
                vec![Rule::VagueLinkText],
                "{text:?}"
            );
            assert_eq!(errs[0].path, "$.blocks[0].text", "{text:?}");
            let mut v = post_json();
            v["blocks"][2]["text"] = json!(text);
            assert_eq!(post_rules(&v), vec![Rule::VagueLinkText], "quote {text:?}");
            let r = check_note(&bytes(&note_json(text)), &config());
            assert_eq!(rules(r), vec![Rule::VagueLinkText], "note {text:?}");
        }
        for text in [
            "[the release notes](https://e.example.com/)",
            "[where the data lives](https://e.example.com/)",
            "[the `fold` function](https://e.example.com/)",
            "[Go](https://go.dev/)",
        ] {
            let mut v = post_json();
            v["blocks"][0]["text"] = json!(text);
            assert!(check_post(&bytes(&v)).is_ok(), "{text:?}");
        }
        assert_eq!(text_rule("[](https://e.example.com)"), Rule::Empty);
        let mut v = post_json();
        v["blocks"][0]["text"] = json!("[](https://e.example.com)");
        let errs = check_post(&bytes(&v)).unwrap_err();
        assert_eq!(
            (errs[0].rule, errs[0].path.as_str()),
            (Rule::Empty, "$.blocks[0].text")
        );
    }

    #[test]
    fn given_a_poll_option_without_a_label_when_checked_then_it_is_refused() {
        for label in ["", "   "] {
            let mut v = post_json();
            v["blocks"][4]["choices"][1]["label"] = json!(label);
            assert_eq!(post_rules(&v), vec![Rule::Empty], "{label:?}");
        }
        let mut v = post_json();
        v["blocks"][4]["choices"][1]
            .as_object_mut()
            .unwrap()
            .remove("label");
        assert_eq!(post_rules(&v), vec![Rule::MissingField]);
    }

    // -- The fold.

    #[test]
    fn given_texts_differing_only_in_case_whitespace_composition_or_width_when_folded_then_they_are_equal()
     {
        let base = fold("Résumé of the café");
        for variant in [
            "RÉSUMÉ OF THE CAFÉ",
            "  Résumé   of\tthe\n café ",
            "Re\u{301}sume\u{301} of the cafe\u{301}",
            "Ｒésumé of the café",
            "R\u{0435}sum\u{0435} \u{043E}f the caf\u{0435}",
            "Résumé of the café\u{3000}",
        ] {
            assert_eq!(fold(variant), base, "{variant:?}");
        }
        assert_eq!(base, "resume of the cafe");
        assert_eq!(fold(&base), base);
        assert_eq!(fold("ΗΕΛΛΟ"), fold("hello").replace('l', "λ"));
    }

    // -- The Post index.

    #[test]
    fn given_a_verified_index_and_a_matching_version_when_accepted_then_the_post_comes_back() {
        let b = bytes(&post_json());
        let index = accept_post_index(
            &bytes(&index_json("staging", &[("first-post", &b, 2)])),
            Environment::Staging,
        )
        .unwrap();
        assert_eq!(index.environment(), Environment::Staging);
        let slug = PostSlug::try_from("first-post").unwrap();
        assert_eq!(accept_post_version(&index, &slug, &b).unwrap(), post());
    }

    #[test]
    fn given_an_index_for_another_environment_when_accepted_then_it_is_refused() {
        let b = bytes(&post_json());
        let r = accept_post_index(
            &bytes(&index_json("staging", &[("first-post", &b, 2)])),
            Environment::Production,
        );
        assert_eq!(rules(r), vec![Rule::WrongEnvironment]);
    }

    #[test]
    fn given_an_index_listing_a_slug_twice_or_a_bad_hash_when_accepted_then_it_is_refused() {
        let b = bytes(&post_json());
        let r = accept_post_index(
            &bytes(&index_json(
                "staging",
                &[("first-post", &b, 2), ("first-post", &b, 2)],
            )),
            Environment::Staging,
        );
        assert_eq!(rules(r), vec![Rule::DuplicateId]);
        let mut v = index_json("staging", &[("first-post", &b, 2)]);
        v["posts"][0]["version"] = json!("ABC");
        assert_eq!(
            rules(accept_post_index(&bytes(&v), Environment::Staging)),
            vec![Rule::InvalidHash]
        );
    }

    #[test]
    fn given_a_version_whose_hash_slug_or_revision_differs_from_its_entry_when_accepted_then_it_is_refused()
     {
        let b = bytes(&post_json());
        let slug = PostSlug::try_from("first-post").unwrap();
        let index = |entries: &[(&str, &[u8], u64)]| {
            accept_post_index(
                &bytes(&index_json("staging", entries)),
                Environment::Staging,
            )
            .unwrap()
        };
        // Hash: a byte changed after signing.
        let mut edited = b.clone();
        edited.push(b' ');
        let r = accept_post_version(&index(&[("first-post", &b, 2)]), &slug, &edited);
        assert_eq!(rules(r), vec![Rule::HashMismatch]);
        // Revision: listed as 3, content says 2.
        let r = accept_post_version(&index(&[("first-post", &b, 3)]), &slug, &b);
        assert_eq!(rules(r), vec![Rule::RevisionMismatch]);
        // Slug: listed as another slug, content says first-post.
        let other = PostSlug::try_from("other-post").unwrap();
        let r = accept_post_version(&index(&[("other-post", &b, 2)]), &other, &b);
        assert_eq!(rules(r), vec![Rule::SlugMismatch]);
        // Not listed.
        let r = accept_post_version(&index(&[("other-post", &b, 2)]), &slug, &b);
        assert_eq!(rules(r), vec![Rule::NotListed]);
    }

    // -- The public frame.

    #[test]
    fn given_every_public_builder_when_it_answers_then_it_carries_the_licence_pointer_about_and_source()
     {
        let frame = frame();
        let note = check_note(&bytes(&note_json("A note.")), &config()).unwrap();
        let answers = [
            serde_json::to_value(public_post(&post(), &PostAnswers::none(), &frame)).unwrap(),
            serde_json::to_value(public_note(&note, &frame)).unwrap(),
            serde_json::to_value(not_found(&frame)).unwrap(),
        ];
        for answer in answers {
            assert_eq!(
                answer["licence"],
                config_json()["frame"]["licence"],
                "{answer}"
            );
            assert_eq!(answer["about"], config_json()["frame"]["about"]);
            assert_eq!(answer["source"], config_json()["frame"]["source"]);
            assert!(answer["body"].is_object());
        }
    }

    #[test]
    fn given_a_post_when_its_public_answer_is_built_then_it_holds_its_fields_blocks_and_the_how_to_answer_sentence_only()
     {
        let answer =
            serde_json::to_value(public_post(&post(), &PostAnswers::none(), &frame())).unwrap();
        let mut keys: Vec<&str> = answer["body"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "blocks",
                "how_to_answer",
                "published",
                "revision",
                "slug",
                "summary",
                "tags",
                "title",
                "updated"
            ]
        );
    }

    #[test]
    fn given_a_slug_that_never_existed_or_was_unlisted_when_not_found_is_built_then_the_answers_are_the_same()
     {
        let a = serde_json::to_value(not_found(&frame())).unwrap();
        let b = serde_json::to_value(not_found(&frame())).unwrap();
        assert_eq!(a, b);
        assert_eq!(a["body"], json!({"message": NOT_FOUND_MESSAGE}));
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    /// A word: letters, digits and punctuation that is syntax somewhere,
    /// never `<`, `&` or a script scheme.
    fn word() -> impl Strategy<Value = String> {
        "[a-zA-Z0-9][a-zA-Z0-9_*#.()!\\[\\]\\\\+=~>`'-]{0,6}"
    }

    /// Words joined by single spaces: a Text that starts and ends with a
    /// non-space.
    fn words() -> impl Strategy<Value = String> {
        prop::collection::vec(word(), 1..4).prop_map(|w| w.join(" "))
    }

    fn code() -> impl Strategy<Value = Inline> {
        "[a-z0-9 <>&*_]{0,3}[a-z]([a-z0-9 <&*_]{0,3}`?[a-z])?"
            .prop_map(|text| Inline::Code { text })
    }

    fn link_url() -> impl Strategy<Value = HttpsUrl> {
        "[a-z]{1,8}(/[a-z0-9_()]{0,6})?".prop_filter_map("balanced", |path| {
            let mut depth = 0i32;
            for c in path.chars() {
                depth += match c {
                    '(' => 1,
                    ')' => -1,
                    _ => 0,
                };
                if depth < 0 {
                    return None;
                }
            }
            if depth != 0 {
                return None;
            }
            HttpsUrl::try_from(format!("https://e.example.com/{path}").as_str()).ok()
        })
    }

    /// Inline content as the generator's canonical trees have it: Text words,
    /// with every other node between two Texts, so no two delimiters touch.
    fn inlines(depth: u32, links: bool, breaks: bool) -> BoxedStrategy<Vec<Inline>> {
        inlines_in(depth, links, breaks, false, false)
    }

    /// As `inlines`, never putting emphasis inside emphasis or strong inside
    /// strong (`ambiguous_emphasis`).
    fn inlines_in(
        depth: u32,
        links: bool,
        breaks: bool,
        in_em: bool,
        in_strong: bool,
    ) -> BoxedStrategy<Vec<Inline>> {
        let leaf: BoxedStrategy<Inline> = if breaks {
            prop_oneof![code(), Just(Inline::SoftBreak)].boxed()
        } else {
            code().boxed()
        };
        let node: BoxedStrategy<Inline> = if depth == 0 {
            leaf
        } else {
            let mut options: Vec<BoxedStrategy<Inline>> = vec![leaf];
            if !in_em {
                options.push(
                    inlines_in(depth - 1, links, breaks, true, in_strong)
                        .prop_map(|content| Inline::Emphasis { content })
                        .boxed(),
                );
            }
            if !in_strong {
                options.push(
                    inlines_in(depth - 1, links, breaks, in_em, true)
                        .prop_map(|content| Inline::Strong { content })
                        .boxed(),
                );
            }
            if links {
                options.push(
                    (
                        inlines_in(depth - 1, false, breaks, in_em, in_strong),
                        link_url(),
                    )
                        .prop_map(|(content, url)| Inline::Link { content, url })
                        .boxed(),
                );
            }
            prop::strategy::Union::new(options).boxed()
        };
        (words(), prop::collection::vec((node, words()), 0..3))
            .prop_map(|(first, rest)| {
                let mut out = vec![t(&first)];
                for (node, after) in rest {
                    match node {
                        Inline::SoftBreak => {
                            out.push(Inline::SoftBreak);
                            out.push(t(&after));
                        }
                        other => {
                            if let Some(Inline::Text { text }) = out.last_mut() {
                                text.push(' ');
                            }
                            out.push(other);
                            out.push(t(&format!(" {after}")));
                        }
                    }
                }
                out
            })
            .boxed()
    }

    fn nodes() -> impl Strategy<Value = Vec<Node>> {
        let node = prop_oneof![
            inlines(2, true, true).prop_map(|content| Node::Paragraph { content }),
            (2u8..=4, inlines(2, true, false))
                .prop_map(|(level, content)| Node::Heading { level, content }),
            (
                any::<bool>(),
                prop::collection::vec(inlines(1, true, true), 1..4)
            )
                .prop_map(|(ordered, items)| Node::List { ordered, items }),
        ];
        prop::collection::vec(node, 1..4).prop_filter("no two lists of one kind in a row", |n| {
            n.windows(2).all(|w| {
                !matches!(
                    (&w[0], &w[1]),
                    (Node::List { ordered: a, .. }, Node::List { ordered: b, .. }) if a == b
                )
            })
        })
    }

    /// Markdown-ish noise: the subset's syntax characters, words and line
    /// breaks, plus markup and URL pieces.
    fn markdownish() -> impl Strategy<Value = String> {
        prop::collection::vec(
            prop_oneof![
                Just("*".to_owned()),
                Just("_".to_owned()),
                Just("`".to_owned()),
                Just("[".to_owned()),
                Just("]".to_owned()),
                Just("(".to_owned()),
                Just(")".to_owned()),
                Just("\\".to_owned()),
                Just("\n".to_owned()),
                Just("\n\n".to_owned()),
                Just("- ".to_owned()),
                Just("1. ".to_owned()),
                Just("## ".to_owned()),
                Just("  ".to_owned()),
                Just("!".to_owned()),
                Just("<".to_owned()),
                Just("&".to_owned()),
                Just("#".to_owned()),
                Just("https://e.example.com/x".to_owned()),
                "[a-z]{1,5}",
                Just(" ".to_owned()),
            ],
            0..40,
        )
        .prop_map(|parts| parts.concat())
    }

    fn holds_markup(content: &[Inline]) -> bool {
        content.iter().any(|node| match node {
            Inline::Text { text } => {
                net::contains_markup(text) || net::contains_script_scheme(text)
            }
            Inline::Emphasis { content } | Inline::Strong { content } => holds_markup(content),
            Inline::Link { content, url } => {
                net::contains_markup(url.as_str())
                    || net::contains_script_scheme(url.as_str())
                    || holds_markup(content)
            }
            Inline::Code { .. } | Inline::SoftBreak => false,
        })
    }

    fn canonical(content: &[Inline]) -> bool {
        content
            .windows(2)
            .all(|w| !matches!((&w[0], &w[1]), (Inline::Text { .. }, Inline::Text { .. })))
            && content.iter().all(|node| match node {
                Inline::Text { text } => !text.is_empty(),
                Inline::Emphasis { content }
                | Inline::Strong { content }
                | Inline::Link { content, .. } => canonical(content),
                _ => true,
            })
    }

    fn contents(tree: &TextBlock) -> Vec<&Vec<Inline>> {
        tree.nodes()
            .iter()
            .flat_map(|n| match n {
                Node::Paragraph { content } | Node::Heading { content, .. } => vec![content],
                Node::List { items, .. } => items.iter().collect(),
            })
            .collect()
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(512))]

        #[test]
        fn the_checkers_never_panic_on_any_bytes(b in prop::collection::vec(any::<u8>(), 0..400)) {
            let _ = check_post(&b);
            let _ = check_note(&b, &config());
            let _ = check_config(&b);
            let _ = accept_post_index(&b, Environment::Local);
            if let Ok(s) = std::str::from_utf8(&b) {
                let _ = parse_text(s);
            }
        }

        #[test]
        fn the_parser_never_panics_on_markdownish_text(s in markdownish()) {
            let _ = parse_text(&s);
        }

        #[test]
        fn no_accepted_tree_holds_markup_or_a_script_scheme_outside_code(s in markdownish()) {
            if let Ok(tree) = parse_text(&s) {
                for content in contents(&tree) {
                    prop_assert!(!holds_markup(content), "{s:?}");
                    prop_assert!(canonical(content), "{s:?}");
                }
            }
        }

        #[test]
        fn any_accepted_text_round_trips_through_the_printer(s in markdownish()) {
            if let Ok(tree) = parse_text(&s) {
                let printed = to_subset_markdown(tree.nodes());
                let again = parse_text(&printed);
                prop_assert_eq!(again.as_ref().ok(), Some(&tree), "{:?} printed as {:?}: {:?}", s, printed, again);
            }
        }

        #[test]
        fn any_generated_canonical_tree_prints_and_parses_back_to_itself(nodes in nodes()) {
            let printed = to_subset_markdown(&nodes);
            let parsed = parse_text(&printed);
            prop_assert_eq!(
                parsed.as_ref().map(TextBlock::nodes).ok(),
                Some(nodes.as_slice()),
                "printed as {:?}: {:?}", printed, parsed
            );
        }

        #[test]
        fn any_checked_post_prints_to_a_document_that_checks_back_to_itself(s in markdownish(), q in markdownish()) {
            // FUG-0004: the canonical document is what Fugue stores and hashes.
            let mut v = post_json();
            v["blocks"][0]["text"] = json!(s);
            v["blocks"][2]["text"] = json!(q);
            if let Ok(post) = check_post(&bytes(&v)) {
                let printed = post_document(&post);
                let again = check_post(&printed);
                prop_assert_eq!(again.as_ref().ok(), Some(&post), "{:?}", String::from_utf8_lossy(&printed));
                prop_assert_eq!(post_document(&check_post(&printed).unwrap()), printed);
            }
        }

        #[test]
        fn fold_is_idempotent(s in "\\PC{0,30}") {
            let once = fold(&s);
            prop_assert_eq!(fold(&once), once);
        }

        #[test]
        fn fold_ignores_case_and_whitespace_variants(s in "[a-zA-Z]{1,5}( [a-zA-Z]{1,5}){0,3}") {
            let shouted = s.to_uppercase();
            let spaced = format!("  {}\t", s.replace(' ', " \n "));
            prop_assert_eq!(fold(&shouted), fold(&s));
            prop_assert_eq!(fold(&spaced), fold(&s));
        }

        #[test]
        fn an_accepted_url_holds_only_rfc3986_characters(s in "https://[a-z.]{1,12}[ -~]{0,20}") {
            if let Ok(u) = HttpsUrl::try_from(s.as_str()) {
                prop_assert!(u.as_str().bytes().all(|c| c.is_ascii_alphanumeric()
                    || b"-._~:/?#[]@!$&()*+,;=%".contains(&c)));
            }
        }
    }
}
