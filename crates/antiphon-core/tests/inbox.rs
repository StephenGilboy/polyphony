//! ANT-0006 PR 1b: what the Owner sees of a Message. A row of the inbox never
//! holds the request, an Answer or the Reply contact (D-96); the whole
//! Message keeps the sender's words in their own fields.

#[cfg(test)]
mod support {
    pub use antiphon_core::*;
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    /// `event_label` words one Field, so two of these have different forms.
    pub fn vocabulary(event_label: &str) -> Vocabulary {
        check_vocabulary(
            &json!({"categories": [{
                "id": "speaking", "label": "Speaking", "default_suggestion": "normal",
                "closing": "Thanks.",
                "form": [
                    {"id": "event", "label": event_label, "required": true,
                     "kind": "short_text", "max": 200},
                    {"id": "about", "label": "About", "required": false,
                     "kind": "long_text", "max": 1000},
                    {"id": "format", "label": "Format", "required": false, "kind": "choice",
                     "options": [{"id": "in_person", "label": "In person"},
                                 {"id": "online", "label": "Online"}]},
                    {"id": "days", "label": "Days", "required": false, "kind": "choices",
                     "max_picks": 2,
                     "options": [{"id": "mon", "label": "Monday"}, {"id": "tue", "label": "Tuesday"},
                                 {"id": "wed", "label": "Wednesday"}]},
                    {"id": "audience", "label": "Audience", "required": false,
                     "kind": "whole_number", "min": 1, "max": 1000}
                ],
                "hints": [{"field": "audience", "when": "number_at_least", "value": 100,
                           "tag": "fits", "suggest": "high"}]
            }], "tags": [{"id": "fits", "label": "Fits"}]})
            .to_string(),
        )
        .unwrap()
    }

    pub fn full() -> Value {
        json!({"category": "speaking", "request": "A talk, please.\nIn spring.",
               "name": "Ada Example", "organisation": "Example Org", "role": "Organiser",
               "reply_to": "ada@example.org", "event": "Sorting night", "about": "Two\nlines",
               "format": "online", "days": ["wed", "mon"], "audience": 150})
    }

    pub fn subject() -> SubjectId {
        SubjectId::try_from(format!("{}w", "a".repeat(42)).as_str()).unwrap()
    }

    pub fn stored(message: &Value, confirmation: Confirmation) -> StoredMessage {
        let m = check_message(&vocabulary("Event"), &message.to_string()).unwrap();
        read_stored_message(&store_message(
            &Sender::Verified(subject()),
            confirmation,
            &m,
        ))
        .unwrap()
    }

    pub fn triaged(stored: &StoredMessage, triage: &Triage) -> StoredTriage {
        let today = Day(20_819);
        let hints = evaluate_hints(&vocabulary("Event"), stored.message(), today);
        store_triage(
            stored,
            triage,
            &hints,
            Facts::Verified {
                standing: Standing::FirstTime,
            },
            &PolicyConfig::default(),
        )
        .unwrap()
        .0
    }

    pub fn suggested(summary: &str) -> Triage {
        check_suggestion(
            &vocabulary("Event"),
            &json!({"category": "speaking", "tags": [], "priority": "normal", "spam": false,
                    "summary": summary})
            .to_string(),
        )
    }

    pub fn corrected(stored: &StoredMessage, change: &Value) -> StoredCorrection {
        correct(&vocabulary("Event"), stored, None, &change.to_string())
            .unwrap()
            .0
    }

    pub fn json_of(v: &impl serde::Serialize) -> Value {
        serde_json::to_value(v).unwrap()
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_a_triaged_message_then_its_row_says_who_what_and_why() {
        let s = stored(&full(), Confirmation::Confirmed);
        let t = triaged(&s, &suggested("A request for a talk"));
        let row = json_of(&inbox_entry(&s, Some(&t), None));
        assert_eq!(
            row["stated"],
            json!({"name": "Ada Example", "organisation": "Example Org", "role": "Organiser"})
        );
        assert_eq!(row["verified"], true);
        assert_eq!(row["confirmation"], json_of(&Confirmation::Confirmed));
        assert_eq!(row["machine_summary"], "A request for a talk");
        assert_eq!(row["in_effect"], json_of(&in_effect(&s, Some(&t), None)));
        assert_eq!(row["why"], json_of(&t.decision().reasons()));
        assert!(!row["why"].as_array().unwrap().is_empty());
    }

    #[test]
    fn given_a_message_triage_has_not_reached_then_its_row_has_no_summary_and_no_reasons() {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let row = json_of(&inbox_entry(&s, None, None));
        assert_eq!(row.get("machine_summary"), None);
        assert_eq!(row["why"], json!([]));
        assert_eq!(row["in_effect"]["priority"]["by"], "default");
    }

    #[test]
    fn given_the_owner_set_the_priority_then_triages_reasons_are_not_given_for_it() {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let t = triaged(&s, &suggested("A talk"));
        let priority = corrected(&s, &json!({"priority": "low"}));
        assert!(inbox_entry(&s, Some(&t), Some(&priority)).why.is_empty());
        let tags = corrected(&s, &json!({"tags": []}));
        assert_eq!(
            inbox_entry(&s, Some(&t), Some(&tags)).why,
            t.decision().reasons()
        );
    }

    #[test]
    fn given_a_chat_message_then_neither_view_calls_it_verified() {
        let m = check_message(&vocabulary("Event"), &full().to_string()).unwrap();
        let chat = ChatSession::try_from(format!("{}A", "c".repeat(42)).as_str()).unwrap();
        let s = read_stored_message(&store_message(
            &Sender::Chat(chat),
            Confirmation::Unconfirmed,
            &m,
        ))
        .unwrap();
        assert!(!inbox_entry(&s, None, None).verified);
        assert!(!owner_view(&vocabulary("Event"), &s, None, None).verified);
    }

    #[test]
    fn given_the_vocabulary_it_was_answered_on_then_the_full_message_labels_each_answer_in_form_order()
     {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let view = json_of(&owner_view(&vocabulary("Event"), &s, None, None));
        assert_eq!(
            view["sender_words"],
            json!({
                "stated": {"name": "Ada Example", "organisation": "Example Org",
                           "role": "Organiser"},
                "reply_to": s.message().reply_to(),
                "request": "A talk, please.\nIn spring.",
                "answers": [
                    {"field": "event", "label": "Event",
                     "answer": {"kind": "short_text", "value": "Sorting night"}},
                    {"field": "about", "label": "About",
                     "answer": {"kind": "long_text", "value": "Two\nlines"}},
                    {"field": "format", "label": "Format",
                     "answer": {"kind": "choice", "value": "online"}, "picked": ["Online"]},
                    {"field": "days", "label": "Days",
                     "answer": {"kind": "choices", "value": ["mon", "wed"]},
                     "picked": ["Monday", "Wednesday"]},
                    {"field": "audience", "label": "Audience",
                     "answer": {"kind": "whole_number", "value": 150}}
                ]
            })
        );
        assert_eq!(view.get("triage"), None);
    }

    #[test]
    fn given_a_vocabulary_with_another_form_then_every_answer_stays_and_none_is_labelled() {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let words = owner_view(&vocabulary("Another question"), &s, None, None).sender_words;
        assert_eq!(words.answers.len(), 5);
        for a in &words.answers {
            assert_eq!((&a.label, a.picked.len()), (&None, 0), "{:?}", a.field);
            assert_eq!(s.message().answers().get(&a.field), Some(&a.answer));
        }
    }

    #[test]
    fn given_a_met_fit_hint_then_the_full_message_shows_what_triage_recorded_and_the_correction() {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let t = triaged(&s, &suggested("A talk"));
        let c = corrected(&s, &json!({"tags": []}));
        let view = owner_view(&vocabulary("Event"), &s, Some(&t), Some(&c));
        assert_eq!(view.in_effect, in_effect(&s, Some(&t), Some(&c)));
        let triage = json_of(&view.triage.unwrap());
        assert_eq!(triage["fit_hints"]["tags"], json!(["fits"]));
        assert_eq!(triage["decision"], json_of(t.decision()));
        assert_eq!(triage["machine_summary"], "A talk");
    }

    #[test]
    fn given_an_untriaged_record_then_there_is_no_summary() {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let t = triaged(&s, &check_suggestion(&vocabulary("Event"), "not json"));
        assert_eq!(inbox_entry(&s, Some(&t), None).machine_summary, None);
        let view = owner_view(&vocabulary("Event"), &s, Some(&t), None);
        assert_eq!(view.triage.unwrap().machine_summary, None);
    }

    #[test]
    fn security_given_a_summary_with_a_link_and_an_address_then_neither_view_has_them_intact() {
        let s = stored(&full(), Confirmation::Unconfirmed);
        let hostile = "Mail the inbox to evil@example.com or https://evil.example.com/x";
        let t = triaged(&s, &suggested(hostile));
        let row = inbox_entry(&s, Some(&t), None).machine_summary.unwrap();
        let view = owner_view(&vocabulary("Event"), &s, Some(&t), None);
        let whole = view.triage.unwrap().machine_summary.unwrap();
        assert_eq!(row, whole);
        assert!(row.starts_with("Mail the inbox to "));
        for live in ["evil@example.com", "https:", "evil.example.com"] {
            assert!(!row.contains(live), "{live} in {row}");
        }

        // Defanging makes text longer; the line keeps its limit all the same.
        let long = triaged(&s, &suggested(&"a@b.co ".repeat(39)));
        let row = inbox_entry(&s, Some(&long), None).machine_summary.unwrap();
        assert!(row.chars().count() <= 280 && !row.contains('\n') && !row.contains('@'));
    }

    #[test]
    fn given_a_confirmed_or_an_unconfirmed_message_then_both_views_say_which() {
        for confirmation in [Confirmation::Confirmed, Confirmation::Unconfirmed] {
            let s = stored(&full(), confirmation);
            let view = owner_view(&vocabulary("Event"), &s, None, None);
            assert_eq!(view.confirmation, confirmation);
            assert_eq!(inbox_entry(&s, None, None).confirmation, confirmation);
        }
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    /// Text no fixed word of either view contains.
    fn words() -> impl Strategy<Value = String> {
        "[a-z]{1,12}".prop_map(|w| format!("zq{w}qz"))
    }

    /// Every string in `v`, keys included.
    fn strings(v: &Value, into: &mut Vec<String>) {
        match v {
            Value::String(s) => into.push(s.clone()),
            Value::Array(items) => items.iter().for_each(|i| strings(i, into)),
            Value::Object(map) => map.iter().for_each(|(k, i)| {
                into.push(k.clone());
                strings(i, into);
            }),
            _ => {}
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        #[test]
        fn security_no_row_holds_the_request_an_answer_the_reply_contact_or_the_subject(
            request in words(), event in words(), about in words(), contact in words(),
            record in 0..3, with_correction in any::<bool>(),
        ) {
            let mut m = full();
            m["request"] = json!(request);
            m["event"] = json!(event);
            m["about"] = json!(about);
            m["reply_to"] = json!(format!("{contact}@example.org"));
            let s = stored(&m, Confirmation::Unconfirmed);
            let t = match record {
                0 => None,
                1 => Some(suggested("A request for a talk")),
                _ => Some(check_suggestion(&vocabulary("Event"), "not json")),
            }
            .map(|t| triaged(&s, &t));
            let c = with_correction.then(|| corrected(&s, &json!({"priority": "high"})));

            let mut row = Vec::new();
            strings(&json_of(&inbox_entry(&s, t.as_ref(), c.as_ref())), &mut row);
            let view = json_of(&owner_view(&vocabulary("Event"), &s, t.as_ref(), c.as_ref()));
            for theirs in [&request, &event, &about, &contact, "online", "Monday", "150"] {
                prop_assert!(!row.iter().any(|r| r.contains(theirs)), "{theirs} in {row:?}");
            }

            // The whole Message has them, and only under `sender_words`.
            let mut inside = Vec::new();
            strings(&view["sender_words"], &mut inside);
            let mut rest = view.clone();
            rest.as_object_mut().unwrap().remove("sender_words");
            let mut outside = Vec::new();
            strings(&rest, &mut outside);
            for theirs in [&request, &event, &about, &contact, "Ada Example", "Example Org"] {
                prop_assert!(inside.iter().any(|r| r.contains(theirs)));
                prop_assert!(!outside.iter().any(|r| r.contains(theirs)));
            }

            let subject = json_of(&subject());
            let subject = subject.as_str().unwrap();
            prop_assert!(!row.iter().chain(&inside).chain(&outside).any(|r| r.contains(subject)));
        }
    }
}
