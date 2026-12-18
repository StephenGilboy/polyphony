//! ANT-0002 PR 1a-2: the Stored triage record. Triage decides once; the
//! record holds its inputs and the Decision, bound to one Stored Message,
//! and is read back only if the core would write exactly those bytes again
//! (D-93, D-102). No model text is ever kept (ANT-0004).

#[cfg(test)]
mod support {
    pub use antiphon_core::limits::*;
    pub use antiphon_core::*;
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    pub fn vocabulary() -> Vocabulary {
        check_vocabulary(
            &json!({
                "categories": [
                    {"id": "speaking", "label": "Speaking", "default_suggestion": "normal",
                     "closing": "Thanks.", "hints": [],
                     "form": [{"id": "audience", "label": "Audience", "required": true,
                               "kind": "whole_number", "min": 1, "max": 100000}]},
                    {"id": "question", "label": "A question", "default_suggestion": "low",
                     "closing": "Thanks.", "form": [], "hints": []}
                ],
                "tags": [{"id": "fits", "label": "Fits"}, {"id": "remote", "label": "Remote"}]
            })
            .to_string(),
        )
        .unwrap()
    }

    pub fn subject(c: &str) -> SubjectId {
        SubjectId::try_from(format!("{}w", c.repeat(42)).as_str()).unwrap()
    }

    pub fn chat(c: &str) -> ChatSession {
        ChatSession::try_from(format!("{}A", c.repeat(42)).as_str()).unwrap()
    }

    pub fn stored_by(sender: Sender, audience: i64) -> StoredMessage {
        let m = check_message(
            &vocabulary(),
            &json!({"category": "speaking", "request": "A talk, please.", "name": "Ada Example",
                    "audience": audience})
            .to_string(),
        )
        .unwrap();
        read_stored_message(&store_message(&sender, Confirmation::Unconfirmed, &m)).unwrap()
    }

    pub fn stored() -> StoredMessage {
        stored_by(Sender::Verified(subject("a")), 120)
    }

    pub const MARKER: &str = "zq-marker-7731";

    pub fn suggestion(priority: &str) -> Triage {
        check_suggestion(
            &vocabulary(),
            &json!({"category": "question", "tags": ["fits"], "priority": priority, "spam": false,
                    "summary": "A request for a talk"})
            .to_string(),
        )
    }

    pub fn known() -> Facts {
        Facts::Verified {
            standing: Standing::Known,
        }
    }

    pub fn write(stored: &StoredMessage, triage: &Triage, facts: Facts) -> (StoredTriage, Vec<u8>) {
        store_triage(
            stored,
            triage,
            &HintResult::default(),
            facts,
            &PolicyConfig::default(),
        )
        .unwrap()
    }

    pub fn rules(r: Result<StoredTriage, Vec<ContactError>>) -> Vec<Rule> {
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
    fn given_a_triage_result_when_stored_then_the_decision_is_the_cores_and_it_reads_back_bound_to_its_message()
     {
        let s = stored();
        let triage = suggestion("urgent");
        let (record, bytes) = write(&s, &triage, known());
        let expected = decide_priority(
            &triage,
            &HintResult::default(),
            known(),
            &PolicyConfig::default(),
            s.message().category(),
        );
        assert_eq!(record.decision(), &expected);
        assert_eq!(record.decision().priority(), Priority::Urgent);
        let back = read_stored_triage(&bytes, &s).unwrap();
        assert_eq!(back, record);
        assert_eq!(back.triage(), &triage);
        assert_eq!(back.facts(), known());
    }

    #[test]
    fn given_an_untriaged_message_when_stored_then_it_reads_back_at_normal_with_why_only() {
        let s = stored();
        let (record, bytes) = write(&s, &Triage::not_run(), known());
        assert_eq!(record.decision().priority(), Priority::Normal);
        assert!(
            matches!(read_stored_triage(&bytes, &s).unwrap().triage(), Triage::Untriaged { why: UntriagedWhy::NotRun, problems } if problems.is_empty())
        );
    }

    #[test]
    fn given_a_chat_sender_when_stored_then_the_record_holds_chat_facts_and_normal_at_most() {
        let s = stored_by(Sender::Chat(chat("c")), 120);
        let (record, bytes) = write(&s, &suggestion("urgent"), Facts::Chat);
        assert_eq!(record.decision().priority(), Priority::Normal);
        assert!(read_stored_triage(&bytes, &s).is_ok());
    }

    #[test]
    fn given_the_worst_case_record_when_stored_then_it_fits_its_cap() {
        let s = stored();
        let hints = HintResult {
            tags: vec![
                TagId::try_from("fits").unwrap(),
                TagId::try_from("remote").unwrap(),
            ],
            suggest: Some(SuggestedPriority::High),
        };
        let summary = "\u{1F600}".repeat(MAX_SUMMARY_CHARS);
        let tags: Vec<String> = (0..MAX_SUGGESTED_TAGS)
            .map(|i| format!("{}{i}", "t".repeat(MAX_ID_CHARS - 1)))
            .collect();
        let mut vocab = json!({
            "categories": [{"id": "c".repeat(MAX_ID_CHARS), "label": "C", "default_suggestion": "normal",
                            "closing": "Thanks.", "form": [], "hints": []},
                           {"id": "speaking", "label": "Speaking", "default_suggestion": "normal",
                            "closing": "Thanks.", "form": [{"id": "audience", "label": "Audience", "required": true,
                                                            "kind": "whole_number", "min": 1, "max": 100000}], "hints": []}],
            "tags": []
        });
        for t in tags
            .iter()
            .chain(["fits".to_owned(), "remote".to_owned()].iter())
        {
            vocab["tags"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id": t, "label": "T"}));
        }
        let v = check_vocabulary(&vocab.to_string()).unwrap();
        let triage = check_suggestion(
            &v,
            &json!({"category": "c".repeat(MAX_ID_CHARS), "tags": tags,
            "priority": "urgent", "spam": true, "summary": summary})
            .to_string(),
        );
        assert!(matches!(triage, Triage::Suggested { .. }), "{triage:?}");
        let (_, bytes) = store_triage(
            &s,
            &triage,
            &hints,
            Facts::Verified {
                standing: Standing::FirstTime,
            },
            &PolicyConfig::default(),
        )
        .unwrap();
        assert!(
            bytes.len() <= MAX_STORED_TRIAGE_BYTES,
            "{} > {}",
            bytes.len(),
            MAX_STORED_TRIAGE_BYTES
        );
        assert!(read_stored_triage(&bytes, &s).is_ok());
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_a_record_for_another_message_when_read_then_it_is_refused() {
        let a = stored();
        let b = stored_by(Sender::Verified(subject("a")), 121);
        let (_, bytes) = write(&a, &suggestion("high"), known());
        assert_eq!(
            rules(read_stored_triage(&bytes, &b)),
            vec![Rule::OtherMessage]
        );
    }

    #[test]
    fn given_a_record_whose_priority_tags_or_reasons_were_edited_by_hand_when_read_then_it_is_refused()
     {
        let s = stored();
        let (_, bytes) = write(
            &s,
            &suggestion("low"),
            Facts::Verified {
                standing: Standing::FirstTime,
            },
        );
        let text = String::from_utf8(bytes).unwrap();
        let mut edited: Value = serde_json::from_str(&text).unwrap();
        edited["decision"]["priority"] = json!("urgent");
        let mut tags: Value = serde_json::from_str(&text).unwrap();
        tags["decision"]["tags"] = json!(["fits", "remote"]);
        let mut reasons: Value = serde_json::from_str(&text).unwrap();
        reasons["decision"]["reasons"] = json!([{"step": "spam_flag"}]);
        for v in [edited, tags, reasons] {
            let b = serde_json::to_vec(&v).unwrap();
            assert_eq!(rules(read_stored_triage(&b, &s)), vec![Rule::NotCanonical]);
        }
    }

    #[test]
    fn given_facts_that_dont_match_the_stored_sender_when_stored_or_read_then_they_are_refused() {
        let verified = stored();
        let chatted = stored_by(Sender::Chat(chat("c")), 120);
        assert!(
            store_triage(
                &verified,
                &Triage::not_run(),
                &HintResult::default(),
                Facts::Chat,
                &PolicyConfig::default()
            )
            .is_err()
        );
        assert!(
            store_triage(
                &chatted,
                &Triage::not_run(),
                &HintResult::default(),
                known(),
                &PolicyConfig::default()
            )
            .is_err()
        );
        // A hand-written record claiming Known for a chat sender.
        let (_, bytes) = write(&chatted, &Triage::not_run(), Facts::Chat);
        let mut v: Value = serde_json::from_str(std::str::from_utf8(&bytes).unwrap()).unwrap();
        v["facts"] = json!({"channel": "verified", "standing": "known"});
        let b = serde_json::to_vec(&v).unwrap();
        assert_eq!(
            rules(read_stored_triage(&b, &chatted)),
            vec![Rule::OtherSender]
        );
    }

    #[test]
    fn given_a_model_output_that_is_invalid_or_carries_problems_when_stored_then_none_of_it_is_kept()
     {
        let s = stored();
        let bad = check_suggestion(
            &vocabulary(),
            &json!({"category": MARKER, "tags": [MARKER], "priority": MARKER, "spam": false, "summary": MARKER}).to_string(),
        );
        assert!(matches!(&bad, Triage::Untriaged { problems, .. } if !problems.is_empty()));
        let (record, bytes) = write(&s, &bad, known());
        assert!(!String::from_utf8_lossy(&bytes).contains(MARKER));
        assert!(!format!("{record:?}").contains(MARKER));
        assert!(
            matches!(record.triage(), Triage::Untriaged { problems, .. } if problems.is_empty())
        );
    }

    #[test]
    fn given_a_record_that_carries_problems_when_read_then_it_is_refused() {
        let s = stored();
        let (_, bytes) = write(&s, &Triage::not_run(), known());
        let text = String::from_utf8(bytes).unwrap().replacen(
            "\"problems\":[]",
            &format!(
                "\"problems\":[{{\"path\":\"$\",\"rule\":\"wrong_type\",\"sample\":\"{MARKER}\"}}]"
            ),
            1,
        );
        assert!(text.contains(MARKER));
        assert!(read_stored_triage(text.as_bytes(), &s).is_err());
    }

    #[test]
    fn given_another_spelling_or_an_unknown_key_when_read_then_it_is_refused() {
        let s = stored();
        let (_, bytes) = write(&s, &suggestion("high"), known());
        let text = String::from_utf8(bytes).unwrap();
        let pretty =
            serde_json::to_string_pretty(&serde_json::from_str::<Value>(&text).unwrap()).unwrap();
        assert_eq!(
            rules(read_stored_triage(pretty.as_bytes(), &s)),
            vec![Rule::NotCanonical]
        );
        let extra = text.replacen("{\"decision\"", "{\"extra\":1,\"decision\"", 1);
        assert!(rules(read_stored_triage(extra.as_bytes(), &s)).contains(&Rule::UnknownField));
        let big = vec![b' '; MAX_STORED_TRIAGE_BYTES + 1];
        assert_eq!(rules(read_stored_triage(&big, &s)), vec![Rule::TooLarge]);
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    fn any_facts() -> impl Strategy<Value = Facts> {
        prop::sample::select(vec![
            Standing::FirstTime,
            Standing::Recognised,
            Standing::Known,
            Standing::Blocked,
        ])
        .prop_map(|standing| Facts::Verified { standing })
    }

    proptest! {
        #[test]
        fn a_record_reads_back_only_for_its_own_message_and_never_with_changed_inputs(
            priority in prop::sample::select(vec!["low", "normal", "high", "urgent"]),
            facts in any_facts(),
            other in any_facts(),
            high_cap in any::<bool>(),
            audience in 1i64..1000,
        ) {
            let s = stored();
            let policy = if high_cap { check_policy_config(r#"{"first_time_cap":"high"}"#).unwrap() } else { PolicyConfig::default() };
            let (record, bytes) = store_triage(&s, &suggestion(priority), &HintResult::default(), facts, &policy).unwrap();
            prop_assert_eq!(read_stored_triage(&bytes, &s).unwrap(), record);
            // The same record against another Message is refused.
            let m2 = stored_by(Sender::Verified(subject("a")), 1000 + audience);
            prop_assert!(read_stored_triage(&bytes, &m2).is_err());
            // Inputs changed consistently with a recomputed Decision still
            // can't move the record to another Message.
            let (_, rewritten) = store_triage(&s, &suggestion(priority), &HintResult::default(), other, &PolicyConfig::default()).unwrap();
            prop_assert!(read_stored_triage(&rewritten, &m2).is_err());
        }
    }
}
