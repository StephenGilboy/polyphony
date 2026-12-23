//! ANT-0006 PR 1a: the Owner's Corrections, what is in effect for a Message,
//! and Marks. A Correction is bound to its Message, wins over Triage whenever
//! Triage finishes, and has no cap (D-445).

#[cfg(test)]
mod support {
    pub use antiphon_core::limits::*;
    pub use antiphon_core::*;
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    pub fn vocabulary_with(tags: &[String]) -> Vocabulary {
        let tags: Vec<Value> = tags
            .iter()
            .map(|t| json!({"id": t, "label": "T"}))
            .collect();
        let category = |id: &str| {
            json!({"id": id, "label": "A label", "default_suggestion": "normal",
                   "closing": "Thanks.", "form": [], "hints": []})
        };
        check_vocabulary(
            &json!({"categories": [category("speaking"), category("question"),
                                   category(&"c".repeat(MAX_ID_CHARS))],
                    "tags": tags})
            .to_string(),
        )
        .unwrap()
    }

    pub fn vocabulary() -> Vocabulary {
        vocabulary_with(&[
            "fits".to_owned(),
            "remote".to_owned(),
            "urgent_ish".to_owned(),
        ])
    }

    pub fn stored_by(sender: Sender, request: &str) -> StoredMessage {
        let m = check_message(
            &vocabulary(),
            &json!({"category": "speaking", "request": request, "name": "Ada Example"}).to_string(),
        )
        .unwrap();
        read_stored_message(&store_message(&sender, Confirmation::Unconfirmed, &m)).unwrap()
    }

    pub fn subject() -> SubjectId {
        SubjectId::try_from(format!("{}w", "a".repeat(42)).as_str()).unwrap()
    }

    pub fn stored() -> StoredMessage {
        stored_by(Sender::Verified(subject()), "A talk, please.")
    }

    /// A Known sender's Stored triage record at `priority` with the Tag `fits`.
    pub fn triaged(stored: &StoredMessage, priority: &str, spam: bool) -> StoredTriage {
        let known = Facts::Verified {
            standing: Standing::Known,
        };
        triaged_as(stored, known, priority, spam)
    }

    /// The same record for a sender with `facts`, whose cap it holds.
    pub fn triaged_as(
        stored: &StoredMessage,
        facts: Facts,
        priority: &str,
        spam: bool,
    ) -> StoredTriage {
        let triage = check_suggestion(
            &vocabulary(),
            &json!({"category": "question", "tags": ["fits"], "priority": priority, "spam": spam,
                    "summary": "A request for a talk"})
            .to_string(),
        );
        store_triage(
            stored,
            &triage,
            &HintResult::default(),
            facts,
            &PolicyConfig::default(),
        )
        .unwrap()
        .0
    }

    pub fn change(
        stored: &StoredMessage,
        previous: Option<&StoredCorrection>,
        change: Value,
    ) -> (StoredCorrection, Vec<u8>) {
        correct(&vocabulary(), stored, previous, &change.to_string()).unwrap()
    }

    pub fn problems<T>(r: Result<T, Vec<ContactError>>) -> Vec<(String, Rule)> {
        r.err()
            .unwrap_or_default()
            .into_iter()
            .map(|e| (e.path, e.rule))
            .collect()
    }

    pub fn problem(path: &str, rule: Rule) -> Vec<(String, Rule)> {
        vec![(path.to_owned(), rule)]
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_no_triage_record_then_normal_the_senders_category_and_no_tags_are_in_effect() {
        let now = in_effect(&stored(), None, None);
        assert_eq!(
            serde_json::to_value(now).unwrap(),
            json!({"priority": {"value": "normal", "by": "default"},
                   "category": {"value": "speaking", "by": "sender"},
                   "tags": {"value": [], "by": "default"}})
        );
    }

    #[test]
    fn given_a_triage_record_then_its_priority_and_tags_are_in_effect_and_its_category_is_not() {
        let s = stored();
        let now = in_effect(&s, Some(&triaged(&s, "high", false)), None);
        assert_eq!(
            serde_json::to_value(now).unwrap(),
            json!({"priority": {"value": "high", "by": "triage"},
                   "category": {"value": "speaking", "by": "sender"},
                   "tags": {"value": ["fits"], "by": "triage"}})
        );
    }

    #[test]
    fn given_a_correction_then_what_the_owner_set_is_in_effect_and_the_rest_stays() {
        let s = stored();
        let t = triaged(&s, "low", false);
        let (c, _) = change(
            &s,
            None,
            json!({"priority": "urgent", "category": "question"}),
        );
        assert_eq!(
            serde_json::to_value(in_effect(&s, Some(&t), Some(&c))).unwrap(),
            json!({"priority": {"value": "urgent", "by": "owner"},
                   "category": {"value": "question", "by": "owner"},
                   "tags": {"value": ["fits"], "by": "triage"}})
        );
        let (none, _) = change(&s, None, json!({"tags": []}));
        let tags = in_effect(&s, Some(&t), Some(&none)).tags;
        assert_eq!((tags.value.len(), tags.by), (0, SetBy::Owner));
    }

    #[test]
    fn given_a_message_corrected_before_triage_when_triage_arrives_then_the_correction_stays() {
        let s = stored();
        let (_, bytes) = change(&s, None, json!({"priority": "low"}));
        let c = read_stored_correction(&bytes, &s).unwrap();
        for late in [triaged(&s, "urgent", false), triaged(&s, "high", true)] {
            assert_eq!(
                in_effect(&s, Some(&late), Some(&c)).priority,
                Effective {
                    value: Priority::Low,
                    by: SetBy::Owner
                }
            );
        }
    }

    #[test]
    fn given_every_priority_then_the_owner_may_set_it_and_no_cap_applies() {
        let chat =
            Sender::Chat(ChatSession::try_from(format!("{}A", "c".repeat(42)).as_str()).unwrap());
        let chat = (stored_by(chat, "Hello"), Facts::Chat);
        let verified = [
            Standing::FirstTime,
            Standing::Recognised,
            Standing::Blocked,
            Standing::Known,
        ]
        .map(|standing| (stored(), Facts::Verified { standing }));
        for (s, facts) in verified.into_iter().chain([chat]) {
            let records = [
                None,
                Some(triaged_as(&s, facts, "urgent", false)),
                Some(triaged_as(&s, facts, "low", true)),
            ];
            for priority in Priority::ALL {
                let (c, _) = change(&s, None, json!({"priority": priority.as_str()}));
                for t in &records {
                    assert_eq!(
                        in_effect(&s, t.as_ref(), Some(&c)).priority,
                        Effective {
                            value: priority,
                            by: SetBy::Owner
                        },
                        "{facts:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn given_an_earlier_correction_when_changed_then_only_the_parts_given_are_replaced() {
        let s = stored();
        let (first, _) = change(
            &s,
            None,
            json!({"priority": "high", "tags": ["remote", "fits"]}),
        );
        let (second, _) = change(
            &s,
            Some(&first),
            json!({"category": "question", "tags": ["remote"]}),
        );
        assert_eq!(
            serde_json::to_value(&second).unwrap(),
            json!({"category": "question", "priority": "high", "tags": ["remote"],
                   "message_hash": s.message().hash().as_str()})
        );
    }

    #[test]
    fn given_a_tag_and_category_the_owner_has_since_dropped_then_the_correction_still_reads_and_can_change()
     {
        let s = stored();
        let (c, bytes) = change(&s, None, json!({"tags": ["fits"], "category": "question"}));
        assert_eq!(read_stored_correction(&bytes, &s).unwrap(), c);
        let without = check_vocabulary(
            &json!({"categories": [{"id": "other", "label": "Other", "default_suggestion": "low",
                                    "closing": "Thanks.", "form": [], "hints": []}], "tags": []})
            .to_string(),
        )
        .unwrap();
        let (next, _) = correct(&without, &s, Some(&c), r#"{"priority":"low"}"#).unwrap();
        let now = in_effect(&s, None, Some(&next));
        assert_eq!(now.category.value.as_str(), "question");
        assert_eq!(now.tags.value[0].as_str(), "fits");
    }

    #[test]
    fn given_the_largest_correction_then_it_fits_both_caps_and_reads_back() {
        let tags: Vec<String> = (0..MAX_TAGS)
            .map(|i| format!("{}{i:02}", "t".repeat(MAX_ID_CHARS - 2)))
            .collect();
        let s = stored();
        let all = json!({"priority": "urgent", "category": "c".repeat(MAX_ID_CHARS), "tags": tags});
        let (c, bytes) = correct(&vocabulary_with(&tags), &s, None, &all.to_string()).unwrap();
        assert_eq!(read_stored_correction(&bytes, &s).unwrap(), c);
    }

    #[test]
    fn a_mark_wins_over_handled_messages_and_only_an_unmarked_sender_is_recognised() {
        for (mark, handled, expected) in [
            ("none", false, Standing::FirstTime),
            ("none", true, Standing::Recognised),
            ("known", false, Standing::Known),
            ("known", true, Standing::Known),
            ("blocked", false, Standing::Blocked),
            ("blocked", true, Standing::Blocked),
        ] {
            assert_eq!(standing(Mark::parse(mark).unwrap(), handled), expected);
        }
        assert_eq!(Mark::parse("Known"), None);
    }

    #[test]
    fn a_mark_is_stored_under_the_messages_own_subject() {
        assert_eq!(marked_sender(&stored()), Some(&subject()));
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_a_message_from_the_chat_then_it_has_no_sender_to_mark() {
        let chat = ChatSession::try_from(format!("{}A", "c".repeat(42)).as_str()).unwrap();
        assert_eq!(marked_sender(&stored_by(Sender::Chat(chat), "Hello")), None);
    }

    #[test]
    fn given_a_correction_of_another_message_then_it_is_neither_read_nor_built_on() {
        let a = stored();
        let b = stored_by(Sender::Verified(subject()), "Another talk, please.");
        let (c, bytes) = change(&a, None, json!({"priority": "urgent"}));
        let other = problem("$.message_hash", Rule::OtherMessage);
        assert_eq!(problems(read_stored_correction(&bytes, &b)), other);
        assert_eq!(
            problems(correct(&vocabulary(), &b, Some(&c), r#"{"tags":[]}"#)),
            other
        );
    }

    #[test]
    fn given_a_change_outside_the_closed_set_then_it_is_refused_naming_the_path() {
        let long: Vec<&str> = vec!["fits"; MAX_TAGS + 1];
        for (change, path, rule) in [
            ("{}".to_owned(), "$", Rule::NothingToChange),
            ("[]".to_owned(), "$", Rule::WrongType),
            (
                r#"{"priority":"critical"}"#.to_owned(),
                "$.priority",
                Rule::WrongType,
            ),
            (
                r#"{"priority":null}"#.to_owned(),
                "$.priority",
                Rule::WrongType,
            ),
            (
                r#"{"category":"nope"}"#.to_owned(),
                "$.category",
                Rule::UnknownCategory,
            ),
            (
                r#"{"tags":["fits","nope"]}"#.to_owned(),
                "$.tags[1]",
                Rule::UnknownTag,
            ),
            (
                r#"{"tags":["fits","fits"]}"#.to_owned(),
                "$.tags[1]",
                Rule::DuplicateId,
            ),
            (json!({"tags": long}).to_string(), "$.tags", Rule::TooMany),
            (
                r#"{"priority":"low","sender":"known"}"#.to_owned(),
                "$.sender",
                Rule::UnknownField,
            ),
            (
                r#"{"priority":"low","priority":"high"}"#.to_owned(),
                "$.priority",
                Rule::DuplicateKey,
            ),
            (
                format!("{{{}}}", " ".repeat(MAX_CHANGE_BYTES)),
                "$",
                Rule::TooLarge,
            ),
        ] {
            assert_eq!(
                problems(correct(&vocabulary(), &stored(), None, &change)),
                problem(path, rule),
                "{change}"
            );
        }
    }

    #[test]
    fn given_stored_bytes_correct_would_not_write_then_they_are_refused_with_no_sample() {
        let s = stored();
        let (_, bytes) = change(
            &s,
            None,
            json!({"priority": "low", "tags": ["fits", "remote"]}),
        );
        let good = String::from_utf8(bytes).unwrap();
        for (from, to) in [
            ("\"low\"", "\"zq-marker\""),
            ("\"fits\",\"remote\"", "\"remote\",\"fits\""),
            ("\"fits\",\"remote\"", "\"fits\",\"fits\""),
            ("{\"message_hash\"", "{ \"message_hash\""),
            ("\"priority\":\"low\"", "\"priority\":\"low\",\"zq\":1"),
        ] {
            let edited = good.replacen(from, to, 1);
            assert_ne!(edited, good);
            let errors = read_stored_correction(edited.as_bytes(), &s).unwrap_err();
            assert!(errors.iter().all(|e| e.sample.is_none()), "{errors:?}");
        }
        let empty = json!({"message_hash": s.message().hash().as_str()}).to_string();
        assert_eq!(
            problems(read_stored_correction(empty.as_bytes(), &s)),
            problem("$", Rule::NothingToChange)
        );
        let long = vec![b' '; MAX_STORED_CORRECTION_BYTES + 1];
        assert_eq!(
            problems(read_stored_correction(&long, &s)),
            problem("$", Rule::TooLarge)
        );
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::option;
    use proptest::prelude::*;
    use proptest::sample::{select, subsequence};

    /// A change that sets at least one part.
    fn a_change() -> impl Strategy<Value = Value> {
        let tags = subsequence(vec!["fits", "remote", "urgent_ish"], 0..=3).prop_shuffle();
        (
            option::of(select(Priority::ALL.to_vec())),
            option::of(select(vec!["speaking", "question"])),
            option::of(tags),
        )
            .prop_filter("sets something", |(p, c, t)| {
                p.is_some() || c.is_some() || t.is_some()
            })
            .prop_map(|(p, c, t)| {
                let mut v = json!({});
                if let Some(p) = p {
                    v["priority"] = json!(p);
                }
                if let Some(c) = c {
                    v["category"] = json!(c);
                }
                if let Some(t) = t {
                    v["tags"] = json!(t);
                }
                v
            })
    }

    proptest! {
        #[test]
        fn a_stored_correction_reads_back_to_the_same_bytes(a in a_change()) {
            let s = stored();
            let (c, bytes) = change(&s, None, a);
            let back = read_stored_correction(&bytes, &s).unwrap();
            prop_assert_eq!(&back, &c);
            prop_assert_eq!(serde_json::to_vec(&serde_json::to_value(&back).unwrap()).unwrap(), bytes);
        }

        #[test]
        fn correcting_twice_is_correcting_once_with_the_merged_change(a in a_change(), b in a_change()) {
            let s = stored();
            let (first, _) = change(&s, None, a.clone());
            let (_, twice) = change(&s, Some(&first), b.clone());
            let mut merged = a;
            for (k, v) in b.as_object().unwrap() {
                merged[k] = v.clone();
            }
            prop_assert_eq!(twice, change(&s, None, merged).1);
        }

        #[test]
        fn what_the_owner_set_never_depends_on_triage(a in a_change(), priority in select(vec!["low", "normal", "high", "urgent"]), spam in any::<bool>()) {
            let s = stored();
            let (c, _) = change(&s, None, a.clone());
            let without = serde_json::to_value(in_effect(&s, None, Some(&c))).unwrap();
            let with = serde_json::to_value(in_effect(&s, Some(&triaged(&s, priority, spam)), Some(&c))).unwrap();
            for k in a.as_object().unwrap().keys() {
                prop_assert_eq!(&with[k], &without[k]);
                prop_assert_eq!(&with[k]["by"], "owner");
            }
        }
    }
}
