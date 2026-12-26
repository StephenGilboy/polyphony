//! REP-0003 PR 2: what the Worker needs to read and search the Library:
//! the caller's Viewer, search words, index rows, the search scope and the
//! reading answer with the content licence.

use std::collections::BTreeSet;

use counterpoint::{OwnerSubject, Subject};
use proptest::prelude::*;
use repertoire_core::limits::{MAX_CLOSE_WORDS, MAX_SEARCH_CHARS};
use repertoire_core::{
    Audience, Date, FlagInput, GroupId, LIBRARY_FRAMING, LessonId, LessonSearch, NetInput, Record,
    RecordState, RepertoireConfig, Rule, SearchAudiences, SearchTable, Viewer, WithdrawalReason,
    check_config, check_proposal, index_row, licence_line, publish, render_lessons, render_library,
    search_scope, search_words, viewer_for, withdraw,
};
use serde_json::{Value, json};

const CONFIG: &str = include_str!("fixtures/config.synthetic.json");
const OWNER: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OTHER: &str = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";

fn config() -> RepertoireConfig {
    check_config(CONFIG.as_bytes()).unwrap_or_else(|e| unreachable!("{e:?}"))
}

fn date(s: &str) -> Date {
    Date::parse(s).unwrap_or_else(|_| unreachable!("valid date"))
}

fn sample() -> Value {
    json!({
        "title": "Measure the gate before cutting it",
        "what_happened": "The local gate took 40 minutes.",
        "what_we_learned": "Record a baseline first.",
        "applies_when": "when a check is about to be removed",
        "themes": ["ci"],
        "basis": "measured",
        "evidence": [{"described": "A private run log from zebrafinch."}],
        "source_label": "Example project",
        "happened": "2026-09"
    })
}

fn id(n: u64) -> LessonId {
    LessonId::from_random(n)
}

fn group(n: u64) -> GroupId {
    GroupId::from_random(n)
}

fn lesson_from(v: &Value, audience: Audience, n: u64) -> Record {
    let config = config();
    let p = check_proposal(v.to_string().as_bytes(), &config, &NetInput::default())
        .unwrap_or_else(|e| unreachable!("valid proposal: {e:?}"));
    let (_, hash) = p.approval(audience);
    let flags = FlagInput {
        made_by: repertoire_core::MadeBy::Import,
        config: &config,
        published: &[],
        security_confirmed: true,
        labels: repertoire_core::LabelsInUse::default(),
        source_confirmed: false,
        sites: repertoire_core::SitesInUse::default(),
        sites_confirmed: &[],
    };
    Record::Published(
        publish(&p, audience, &hash, id(n), date("2026-12-16"), flags)
            .unwrap_or_else(|_| unreachable!("confirmed")),
    )
}

fn lesson(audience: Audience, n: u64) -> Record {
    lesson_from(&sample(), audience, n)
}

fn withdrawn(r: Record) -> Record {
    match r {
        Record::Published(l) => {
            Record::Withdrawn(withdraw(l, WithdrawalReason::Mistaken, date("2026-12-20")))
        }
        w @ Record::Withdrawn(_) => w,
    }
}

fn subject(s: &str) -> Subject {
    Subject::try_from(s).unwrap_or_else(|_| unreachable!("valid subject"))
}

fn owner() -> OwnerSubject {
    OwnerSubject::try_from(OWNER).unwrap_or_else(|_| unreachable!("valid owner"))
}

mod caller {
    use super::*;

    #[test]
    fn the_chat_subject_is_never_the_owner() {
        assert_eq!(
            viewer_for(&Subject::chat(), &owner(), BTreeSet::from([group(1)])),
            Viewer::Chat
        );
    }

    #[test]
    fn the_configured_owner_subject_is_the_owner() {
        assert_eq!(
            viewer_for(&subject(OWNER), &owner(), BTreeSet::new()),
            Viewer::Owner
        );
    }

    #[test]
    fn any_other_subject_is_a_visitor_with_the_groups_given() {
        let groups = BTreeSet::from([group(1), group(2)]);
        assert_eq!(
            viewer_for(&subject(OTHER), &owner(), groups.clone()),
            Viewer::Visitor { groups }
        );
    }

    #[test]
    fn an_unfilled_or_malformed_owner_value_is_no_owner_subject() {
        for bad in ["{{owner-subject-id}}", "", "chat", "AAAA"] {
            assert!(OwnerSubject::try_from(bad).is_err(), "{bad}");
        }
    }
}

mod words {
    use super::*;

    fn refused(text: &str) -> Rule {
        let Err(e) = search_words(text) else {
            unreachable!("refused")
        };
        assert_eq!(e.path, "$");
        e.rule
    }

    fn found(text: &str) -> LessonSearch {
        search_words(text).unwrap_or_else(|_| unreachable!("accepted"))
    }

    fn close(text: &str) -> Option<String> {
        found(text).close.map(|m| m.as_str().to_owned())
    }

    #[test]
    fn words_become_quoted_fts_strings_joined_by_spaces() {
        assert_eq!(
            found("  gate  baseline ").every.as_str(),
            r#""gate" "baseline""#
        );
    }

    #[test]
    fn fts_operators_and_quotes_are_only_words() {
        assert_eq!(
            found(r#"NEAR( title:x * "a OR b"#).every.as_str(),
            r#""NEAR(" "title:x" "*" """a" "OR" "b""#
        );
    }

    #[test]
    fn empty_too_long_and_control_characters_are_refused() {
        assert_eq!(refused("   "), Rule::Empty);
        assert_eq!(refused(&"a".repeat(MAX_SEARCH_CHARS + 1)), Rule::TooLong);
        assert_eq!(refused("gate\tbaseline"), Rule::RefusedCharacter);
        assert_eq!(refused("gate\u{202e}"), Rule::RefusedCharacter);
    }

    #[test]
    fn a_close_match_needs_two_of_the_telling_words() {
        assert_eq!(
            close("What about the gate, a queue and Merging?").as_deref(),
            Some(r#"("gate" AND "queu"*) OR ("gate" AND "merg"*) OR ("queu"* AND "merg"*)"#)
        );
    }

    #[test]
    fn one_telling_word_is_enough_when_it_is_the_only_one() {
        assert_eq!(
            close("what about deploying?").as_deref(),
            Some(r#""deploy"*"#)
        );
    }

    #[test]
    fn a_short_word_is_matched_whole_so_adds_never_finds_address() {
        assert_eq!(close("adds").as_deref(), Some(r#""adds""#));
    }

    #[test]
    fn forms_of_one_word_count_once() {
        assert_eq!(
            close("deploy deploys DEPLOYED").as_deref(),
            Some(r#""deploy"*"#)
        );
    }

    #[test]
    fn a_word_that_finds_another_counts_as_the_same_word_in_either_order() {
        for (text, one) in [
            ("work worker", r#""work"*"#),
            ("worker work", r#""work"*"#),
            ("workers workshop work", r#""work"*"#),
            ("policy policies", r#""polic"*"#),
            ("policies policy", r#""polic"*"#),
            ("deploys deployment", r#""deploy"*"#),
            ("saving savings", r#""saving"*"#),
            ("savings saving", r#""saving"*"#),
            ("adds add", r#""add""#),
            ("added adds adde", r#""adds""#),
        ] {
            assert_eq!(close(text).as_deref(), Some(one), "{text}");
        }
        assert_eq!(
            close("What work does a worker do in winter?").as_deref(),
            Some(r#"("work"* AND "winter"*)"#)
        );
    }

    #[test]
    fn a_short_word_removes_no_other_word_that_begins_with_it() {
        for (text, both) in [
            ("per permission", r#"("per" AND "permission"*)"#),
            ("approval app", r#"("approval"* AND "app")"#),
            ("log login", r#"("log" AND "login"*)"#),
            ("add address", r#"("add" AND "addres"*)"#),
            ("run runbook", r#"("run" AND "runbook"*)"#),
            ("running run", r#"("runn"* AND "run")"#),
            ("file filter", r#"("file" AND "filter"*)"#),
            ("gate gateway", r#"("gate" AND "gateway"*)"#),
        ] {
            assert_eq!(close(text).as_deref(), Some(both), "{text}");
        }
        assert_eq!(
            close("per permission person").as_deref(),
            Some(
                r#"("per" AND "permission"*) OR ("per" AND "person"*) OR ("permission"* AND "person"*)"#
            )
        );
    }

    #[test]
    fn common_words_alone_have_no_close_match() {
        for text in ["what has been learned about this", "* !!", "a b c"] {
            assert_eq!(close(text), None, "{text}");
        }
    }

    #[test]
    fn a_long_question_is_searched_by_its_first_telling_words() {
        let words: Vec<String> = (0..MAX_CLOSE_WORDS + 2)
            .map(|n| format!("word{n}x"))
            .collect();
        let m = close(&words.join(" ")).unwrap_or_default();
        let has = |n: usize| m.contains(&format!("\"word{n}x\""));
        assert!((0..MAX_CLOSE_WORDS).all(has), "{m}");
        assert!(!has(MAX_CLOSE_WORDS) && !has(MAX_CLOSE_WORDS + 1), "{m}");
    }

    proptest! {
        #[test]
        fn any_accepted_text_gives_only_quoted_words(text in "\\PC{0,120}") {
            if let Ok(m) = search_words(&text) {
                for word in split_quoted(m.every.as_str()) {
                    prop_assert!(word.starts_with('"') && word.ends_with('"') && word.len() >= 3);
                    let inner = &word[1..word.len() - 1];
                    prop_assert!(!inner.replace("\"\"", "").contains('"'));
                }
            }
        }

        /// No one word in a Lesson is ever both words of a pair, whatever
        /// forms and lengths the search mixes.
        #[test]
        fn no_word_meets_two_words_of_a_close_match(
            words in prop::collection::vec(
                "(run|sav|car|per|app|log|add|gat|work|deploy|polic|permission)(s|es|ed|er|ing|ings|ies|y|e|ment|ly|le)?(s|ed|ing)?",
                1..7
            )
        ) {
            let m = close(&words.join(" ")).unwrap_or_default();
            let parts: Vec<&str> = m.split('"').collect();
            let mut terms = BTreeSet::new();
            for pair in parts.get(1..).unwrap_or_default().chunks(2) {
                if let [text, after] = pair {
                    terms.insert((*text, after.starts_with('*')));
                }
            }
            prop_assert!(!terms.is_empty());
            for w in &words {
                let met = terms.iter().filter(|(t, any)| w == t || (*any && w.starts_with(t)));
                prop_assert!(met.count() <= 1, "{w} in {m}");
            }
        }

        /// Only letters and digits are ever inside the quotes, and only the
        /// core's own syntax is outside them.
        #[test]
        fn a_close_match_is_letters_and_digits_in_the_cores_own_syntax(
            text in "(\\PC{0,30}|[a-zA-Z\"*():^ ]{0,60}|(NEAR|AND|OR|gate|deploys| ){0,12})"
        ) {
            let m = search_words(&text).ok().and_then(|m| m.close);
            for (i, part) in m.iter().flat_map(|m| m.as_str().split('"').enumerate()) {
                if i % 2 == 1 {
                    prop_assert!(!part.is_empty() && part.chars().all(char::is_alphanumeric));
                } else {
                    prop_assert!(["", "*", "(", " AND ", "* AND ", ") OR (", "*) OR (", ")", "*)"].contains(&part), "{part}");
                }
            }
        }
    }

    /// Splits a MATCH string at the spaces between quoted words.
    fn split_quoted(s: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut cur = String::new();
        let mut open = false;
        for c in s.chars() {
            if c == '"' {
                open = !open;
            }
            if c == ' ' && !open {
                out.push(std::mem::take(&mut cur));
            } else {
                cur.push(c);
            }
        }
        out.push(cur);
        out
    }
}

mod index {
    use super::*;

    #[test]
    fn a_published_public_lesson_gives_its_text_themes_and_the_public_table() {
        let row = index_row(&lesson(Audience::Public, 1));
        assert_eq!(row.id, id(1));
        assert_eq!(row.state, RecordState::Published);
        assert!(row.public);
        assert_eq!(row.themes, vec!["ci".to_owned()]);
        let text = row.search_text.unwrap_or_default();
        for part in [
            "Measure the gate before cutting it",
            "when a check is about to be removed",
            "The local gate took 40 minutes.",
            "Record a baseline first.",
            "ci",
        ] {
            assert!(text.contains(part), "{part}");
        }
        assert!(!text.contains("zebrafinch"), "no Evidence in the index");
    }

    #[test]
    fn a_lesson_for_any_other_audience_stays_out_of_the_public_table() {
        for a in [
            Audience::Owner,
            Audience::Group(group(3)),
            Audience::Person(group(4)),
        ] {
            let row = index_row(&lesson(a, 2));
            assert!(!row.public);
            assert!(row.search_text.is_some());
            assert_eq!(row.audience, a);
        }
    }

    #[test]
    fn a_tombstone_has_no_text_no_themes_and_no_public_row_but_keeps_its_links() {
        let v = {
            let mut v = sample();
            v["supersedes"] = json!([{"id": id(7).to_string(), "kind": "replaces"}]);
            v
        };
        let row = index_row(&withdrawn(lesson_from(&v, Audience::Public, 5)));
        assert_eq!(row.state, RecordState::Withdrawn);
        assert_eq!(row.search_text, None);
        assert!(row.themes.is_empty());
        assert!(!row.public);
        assert_eq!(row.supersedes, vec![id(7)]);
    }

    #[test]
    fn the_row_serialises_with_audience_words_and_ids() {
        let row = index_row(&lesson(Audience::Group(group(3)), 2));
        let v = serde_json::to_value(&row).unwrap_or_default();
        assert_eq!(v["audience"], json!(format!("group:{}", group(3))));
        assert_eq!(v["id"], json!(id(2).to_string()));
        assert_eq!(v["state"], json!("published"));
    }

    fn audience_of(k: u8, g: u64) -> Audience {
        match k % 4 {
            0 => Audience::Public,
            1 => Audience::Owner,
            2 => Audience::Group(group(g)),
            _ => Audience::Person(group(g)),
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(64))]
        #[test]
        fn text_only_for_published_and_public_only_for_published_public(
            k in any::<u8>(), g in any::<u64>(), n in any::<u64>(), gone in any::<bool>()
        ) {
            let a = audience_of(k, g);
            let r = lesson(a, n);
            let r = if gone { withdrawn(r) } else { r };
            let row = index_row(&r);
            prop_assert_eq!(row.search_text.is_some(), !gone);
            prop_assert_eq!(row.public, !gone && a == Audience::Public);
            prop_assert_eq!(row.audience.to_string(), a.to_string());
        }
    }
}

mod scope {
    use super::*;

    #[test]
    fn the_chat_and_a_visitor_without_groups_search_the_public_table_for_public_only() {
        for v in [
            Viewer::Chat,
            Viewer::Visitor {
                groups: BTreeSet::new(),
            },
        ] {
            let s = search_scope(&v);
            assert_eq!(s.table, SearchTable::Public);
            assert_eq!(s.audiences, SearchAudiences::Only(vec![Audience::Public]));
            assert_eq!(
                serde_json::to_value(&s).unwrap_or_default(),
                json!({"table": "public", "audiences": ["public"]})
            );
        }
    }

    #[test]
    fn the_owner_searches_everything() {
        let s = search_scope(&Viewer::Owner);
        assert_eq!(
            serde_json::to_value(&s).unwrap_or_default(),
            json!({"table": "all", "audiences": "all"})
        );
    }

    #[test]
    fn a_visitor_with_groups_searches_public_and_its_own_audiences() {
        let s = search_scope(&Viewer::Visitor {
            groups: BTreeSet::from([group(9)]),
        });
        assert_eq!(s.table, SearchTable::All);
        assert_eq!(
            s.audiences,
            SearchAudiences::Only(vec![
                Audience::Public,
                Audience::Group(group(9)),
                Audience::Person(group(9))
            ])
        );
    }
}

mod framing {
    use super::*;

    fn today() -> Date {
        date("2026-12-16")
    }

    #[test]
    fn with_nothing_to_show_the_answer_is_the_framing_and_licence_lines() {
        let c = config();
        let text = render_library(c.content_licence(), &Viewer::Chat, &[id(1)], &[], today());
        assert_eq!(
            text,
            format!("{LIBRARY_FRAMING}\nContent licence: Example licence 1.0")
        );
        assert_eq!(
            licence_line(c.content_licence()),
            "Content licence: Example licence 1.0"
        );
    }

    #[test]
    fn the_licence_line_follows_the_framing_and_the_lessons_follow_as_before() {
        let c = config();
        let r = lesson(Audience::Public, 1);
        let plain = render_lessons(&Viewer::Chat, &[id(1)], &[&r], today());
        let framed = render_library(c.content_licence(), &Viewer::Chat, &[id(1)], &[&r], today());
        let rest = plain.strip_prefix(LIBRARY_FRAMING).unwrap_or_default();
        assert!(rest.starts_with("\n\nLesson "));
        assert_eq!(
            framed,
            format!("{LIBRARY_FRAMING}\nContent licence: Example licence 1.0{rest}")
        );
        assert!(framed.contains("\nSource: Example project"));
    }

    #[test]
    fn a_hidden_lesson_answers_as_a_missing_one() {
        let c = config();
        let hidden = lesson(Audience::Owner, 1);
        let shown = render_library(
            c.content_licence(),
            &Viewer::Chat,
            &[id(1)],
            &[&hidden],
            today(),
        );
        let missing = render_library(c.content_licence(), &Viewer::Chat, &[id(1)], &[], today());
        assert_eq!(shown, missing);
    }
}
