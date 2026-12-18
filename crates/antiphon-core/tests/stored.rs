//! ANT-0002 PR 1a: the Stored Message. What `store_message` writes,
//! `read_stored_message` reads back without the Vocabulary, exactly, and
//! nothing else (D-24, D-99). Named for the rule each protects (D-32, D-35).

#[cfg(test)]
mod support {
    pub use antiphon_core::limits::*;
    pub use antiphon_core::*;
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    pub fn vocabulary_json() -> Value {
        json!({
            "categories": [{
                "id": "speaking",
                "label": "Speaking at an event",
                "default_suggestion": "normal",
                "closing": "Thanks. If it fits, Sam will be in touch.",
                "form": [
                    {"id": "event", "label": "Event name", "required": true, "kind": "short_text", "max": 120},
                    {"id": "date", "label": "Date", "required": true, "kind": "date"},
                    {"id": "audience", "label": "Expected audience", "required": true,
                     "kind": "whole_number", "min": 1, "max": 100000},
                    {"id": "ticket_price", "label": "Ticket price", "required": false,
                     "kind": "money_range", "min": 0, "max": 10000},
                    {"id": "format", "label": "Format", "required": true, "kind": "choice",
                     "options": [{"id": "in_person", "label": "In person"}, {"id": "online", "label": "Online"}]},
                    {"id": "topics", "label": "Topics", "required": false, "kind": "choices", "max_picks": 2,
                     "options": [{"id": "writing", "label": "Writing"}, {"id": "research", "label": "Research"}]},
                    {"id": "recording", "label": "Recorded?", "required": false, "kind": "yes_no"},
                    {"id": "event_page", "label": "Event page", "required": false, "kind": "link"},
                    {"id": "details", "label": "Details", "required": false, "kind": "long_text", "max": 1000}
                ],
                "hints": []
            }],
            "tags": []
        })
    }

    pub fn vocabulary() -> Vocabulary {
        check_vocabulary(&vocabulary_json().to_string()).unwrap()
    }

    /// A Message using every kind of Answer.
    pub fn message_json() -> Value {
        json!({
            "category": "speaking",
            "request": "Would you give a talk on sorting at our meetup?\nIt's in February.",
            "name": "Ada Example",
            "organisation": "Example Meetup",
            "role": "Organiser",
            "reply_to": "ada@example.org",
            "event": "Sorting night",
            "date": "2027-02-01",
            "audience": 120,
            "ticket_price.from": 0,
            "ticket_price.to": 20,
            "ticket_price.currency": "EUR",
            "format": "in_person",
            "topics": ["writing", "research"],
            "recording": true,
            "event_page": "https://example.org/sorting-night",
            "details": "Doors at six. \u{1F600}"
        })
    }

    pub fn message(v: &Vocabulary) -> Message {
        check_message(v, &message_json().to_string()).unwrap()
    }

    pub fn subject(c: &str) -> SubjectId {
        SubjectId::try_from(format!("{}w", c.repeat(42)).as_str()).unwrap()
    }

    pub fn chat(c: &str) -> ChatSession {
        ChatSession::try_from(format!("{}A", c.repeat(42)).as_str()).unwrap()
    }

    pub fn stored() -> String {
        let bytes = store_message(
            &Sender::Verified(subject("a")),
            Confirmation::Unconfirmed,
            &message(&vocabulary()),
        );
        String::from_utf8(bytes).unwrap()
    }

    pub fn rules(r: Result<StoredMessage, Vec<ContactError>>) -> Vec<Rule> {
        r.err()
            .unwrap_or_default()
            .into_iter()
            .map(|e| e.rule)
            .collect()
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_a_message_the_core_accepted_when_its_stored_bytes_are_read_back_then_the_same_message_and_sender_come_back()
     {
        let m = message(&vocabulary());
        for (sender, confirmation) in [
            (Sender::Verified(subject("a")), Confirmation::Unconfirmed),
            (Sender::Verified(subject("b")), Confirmation::Confirmed),
            (Sender::Chat(chat("c")), Confirmation::Unconfirmed),
        ] {
            let bytes = store_message(&sender, confirmation, &m);
            let back = read_stored_message(&bytes).unwrap();
            assert!(back.sender() == &sender);
            assert_eq!(back.confirmation(), confirmation);
            assert!(back.message() == &m);
            assert_eq!(back.message().hash(), m.hash());
            assert_eq!(back.message().canonical_bytes(), m.canonical_bytes());
            assert_eq!(
                store_message(back.sender(), back.confirmation(), back.message()),
                bytes
            );
        }
    }

    #[test]
    fn given_a_stored_message_when_read_then_no_vocabulary_is_needed_and_dates_keep_their_day() {
        let back = read_stored_message(stored().as_bytes()).unwrap();
        let date = FieldId::try_from("date").unwrap();
        let fresh = message(&vocabulary());
        assert_eq!(
            back.message().answers().get(&date),
            fresh.answers().get(&date)
        );
        assert_eq!(back.message().category().as_str(), "speaking");
    }

    #[test]
    fn given_the_worst_case_message_at_every_cap_when_stored_then_it_fits_the_stored_cap_and_reads_back()
     {
        let wide = "\u{1F600}";
        let mut form = Vec::new();
        let mut m = serde_json::Map::new();
        for i in 0..MAX_FIELDS {
            let id = format!("{}{i:02}", "f".repeat(MAX_ID_CHARS - 2));
            form.push(json!({"id": id, "label": "Long", "required": true, "kind": "long_text", "max": MAX_LONG_CHARS}));
            m.insert(id, json!(wide.repeat(MAX_LONG_CHARS)));
        }
        let cat = "c".repeat(MAX_ID_CHARS);
        let v = check_vocabulary(
            &json!({"categories": [{"id": cat, "label": "Wide", "default_suggestion": "normal",
                                    "closing": "Thanks.", "form": form, "hints": []}], "tags": []})
            .to_string(),
        )
        .unwrap();
        m.insert("category".into(), json!(cat));
        m.insert("request".into(), json!(wide.repeat(MAX_REQUEST_CHARS)));
        for k in ["name", "organisation", "role"] {
            m.insert(k.into(), json!(wide.repeat(MAX_SHORT_CHARS)));
        }
        let link = format!(
            "https://example.org/{}",
            "p".repeat(MAX_LINK_BYTES - "https://example.org/".len())
        );
        m.insert("reply_to".into(), json!(link));
        let msg = check_message(&v, &Value::Object(m).to_string()).unwrap();
        let bytes = store_message(
            &Sender::Verified(subject("z")),
            Confirmation::Confirmed,
            &msg,
        );
        assert!(
            bytes.len() > MAX_MESSAGE_BYTES,
            "the stored form is larger than the sent form"
        );
        assert!(bytes.len() <= MAX_STORED_MESSAGE_BYTES);
        let back = read_stored_message(&bytes).unwrap();
        assert!(back.message() == &msg);
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_another_spelling_of_a_stored_message_when_read_then_it_is_refused() {
        let s = stored();
        let pretty =
            serde_json::to_string_pretty(&serde_json::from_str::<Value>(&s).unwrap()).unwrap();
        let spaced = s.replacen(':', ": ", 1);
        let escaped = s.replacen("speaking", "\\u0073peaking", 1);
        let reordered = {
            let v: Value = serde_json::from_str(&s).unwrap();
            format!(
                r#"{{"sender":{},"message":{},"confirmation":{}}}"#,
                v["sender"], v["message"], v["confirmation"]
            )
        };
        for text in [pretty, spaced, escaped, reordered] {
            assert_eq!(
                rules(read_stored_message(text.as_bytes())),
                vec![Rule::NotCanonical],
                "{text}"
            );
        }
    }

    #[test]
    fn given_an_unknown_or_duplicate_key_when_read_then_it_is_refused() {
        let s = stored();
        let unknown = s.replacen("{\"confirmation\"", "{\"extra\":1,\"confirmation\"", 1);
        assert!(rules(read_stored_message(unknown.as_bytes())).contains(&Rule::UnknownField));
        let dup = s.replacen(
            "{\"confirmation\":\"unconfirmed\"",
            "{\"confirmation\":\"unconfirmed\",\"confirmation\":\"confirmed\"",
            1,
        );
        assert!(rules(read_stored_message(dup.as_bytes())).contains(&Rule::DuplicateKey));
        let proto = s.replacen("{\"confirmation\"", "{\"__proto__\":1,\"confirmation\"", 1);
        assert!(rules(read_stored_message(proto.as_bytes())).contains(&Rule::ReservedKey));
    }

    #[test]
    fn given_a_stored_value_the_core_would_never_accept_when_read_then_it_is_refused() {
        let s = stored();
        let cases = [
            (s.replacen("2027-02-01", "2027-02-30", 1), Rule::InvalidDate),
            (
                s.replacen("Ada Example", &"a".repeat(MAX_SHORT_CHARS + 1), 1),
                Rule::TooLong,
            ),
            (
                s.replacen("Ada Example", "Ada\\u0007Example", 1),
                Rule::RefusedCharacter,
            ),
            (
                s.replacen("\"speaking\"", "\"Speaking\"", 1),
                Rule::InvalidId,
            ),
            (
                s.replacen("\"from\":0", "\"from\":30", 1),
                Rule::MinAboveMax,
            ),
            (
                s.replacen("\"unconfirmed\"", "\"maybe\"", 1),
                Rule::WrongType,
            ),
            (
                s.replacen(
                    "https://example.org/sorting-night",
                    "http://example.org/x",
                    1,
                ),
                Rule::InvalidLink,
            ),
        ];
        for (text, rule) in cases {
            assert!(
                rules(read_stored_message(text.as_bytes())).contains(&rule),
                "{rule:?}: {text}"
            );
        }
    }

    #[test]
    fn given_a_sender_that_is_not_a_subject_or_chat_session_when_read_then_it_is_refused() {
        let s = stored();
        let v: Value = serde_json::from_str(&s).unwrap();
        let id = v["sender"]["verified"].as_str().unwrap().to_owned();
        for bad in [
            s.replacen(&id, "short", 1),
            s.replacen("\"verified\"", "\"owner\"", 1),
            s.replacen(
                &format!("{{\"verified\":\"{id}\"}}"),
                &format!("{{\"verified\":\"{id}\",\"chat\":\"{id}\"}}"),
                1,
            ),
        ] {
            assert!(read_stored_message(bad.as_bytes()).is_err(), "{bad}");
        }
    }

    #[test]
    fn given_bytes_over_the_stored_cap_or_not_utf8_when_read_then_they_are_refused_before_parsing()
    {
        let big = vec![b' '; MAX_STORED_MESSAGE_BYTES + 1];
        assert_eq!(rules(read_stored_message(&big)), vec![Rule::TooLarge]);
        assert_eq!(
            rules(read_stored_message(&[0xff, 0xfe])),
            vec![Rule::MalformedJson]
        );
    }

    #[test]
    fn given_a_stored_message_when_debug_printed_then_neither_the_sender_nor_their_words_show() {
        let back = read_stored_message(stored().as_bytes()).unwrap();
        let shown = format!("{back:?}");
        let id = subject("a");
        for secret in [
            id.as_str(),
            "Ada",
            "ada@example.org",
            "sorting",
            "Example Meetup",
        ] {
            assert!(!shown.contains(secret), "{secret} in {shown}");
        }
    }

    #[test]
    fn given_a_refused_stored_message_when_the_error_is_shown_then_it_echoes_none_of_the_stored_words()
     {
        let s = stored().replacen("2027-02-01", "2027-02-30", 1).replacen(
            "\"from\":0",
            "\"from\":30",
            1,
        );
        let errors = read_stored_message(s.as_bytes()).err().unwrap();
        assert!(errors.iter().all(|e| e.sample.is_none()), "{errors:?}");
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    proptest! {
        #[test]
        fn every_message_the_core_accepts_reads_back_from_its_stored_bytes(
            audience in 1i64..100_000,
            day in 1u32..28,
            event in "[a-zA-Z0-9 \u{e9}\u{4e2d}\u{1F600}]{1,60}",
            request in "[a-zA-Z0-9 .,\n\u{e9}\u{1F600}]{1,300}",
            recording in any::<bool>(),
            chat_sender in any::<bool>(),
            confirmed in any::<bool>(),
            dropped in 0u8..8,
            link_reply in any::<bool>(),
        ) {
            prop_assume!(!event.trim().is_empty() && !request.trim().is_empty());
            let mut j = message_json();
            j["audience"] = json!(audience);
            j["date"] = json!(format!("2027-03-{day:02}"));
            j["event"] = json!(event.trim());
            j["request"] = json!(request.trim());
            j["recording"] = json!(recording);
            // Each optional stated field present or absent; the reply contact
            // an email address or a link.
            for (bit, key) in ["organisation", "role", "reply_to"].into_iter().enumerate() {
                if dropped & (1 << bit) != 0 {
                    j.as_object_mut().unwrap().remove(key);
                }
            }
            if link_reply && j.get("reply_to").is_some() {
                j["reply_to"] = json!("https://example.org/ada");
            }
            let v = vocabulary();
            let m = check_message(&v, &j.to_string());
            prop_assert!(m.is_ok(), "{:?}", m.err());
            let m = m.unwrap();
            let sender = if chat_sender { Sender::Chat(chat("q")) } else { Sender::Verified(subject("q")) };
            let confirmation = if confirmed { Confirmation::Confirmed } else { Confirmation::Unconfirmed };
            let bytes = store_message(&sender, confirmation, &m);
            let back = read_stored_message(&bytes).unwrap();
            prop_assert!(back.message() == &m);
            prop_assert_eq!(back.confirmation(), confirmation);
            prop_assert_eq!(store_message(back.sender(), back.confirmation(), back.message()), bytes);
        }
    }
}
