//! ANT-0001 behaviour: security scenarios, acceptance scenarios and
//! properties, named for the rule each protects (D-32, D-35).
//!
//! The Vocabulary is synthetic and generic: speaking, collaboration and
//! question. Example addresses use example.com and example.org only.

// Everything sits in cfg(test) modules so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod support {
    pub use antiphon_core::limits::*;
    pub use antiphon_core::*;
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    /// 2027-01-01.
    pub const TODAY: Day = Day(20_819);
    /// 2027-01-01 10:00 UTC.
    pub const NOW: Minute = Minute(20_819 * 1_440 + 600);
    /// The synthetic Fit hint threshold on audience size. Distinctive, so a
    /// leak is easy to spot.
    pub const AUDIENCE_THRESHOLD: i64 = 2_345;

    pub fn vocabulary_json() -> Value {
        json!({
            "categories": [
                {
                    "id": "speaking",
                    "label": "Speaking at an event",
                    "default_suggestion": "normal",
                    "closing": "Thanks. If it fits, Sam will be in touch.",
                    "form": [
                        {"id": "event", "label": "Event name", "required": true,
                         "kind": "short_text", "max": 120},
                        {"id": "date", "label": "Date", "help": "The day of the event",
                         "required": true, "kind": "date"},
                        {"id": "audience", "label": "Expected audience", "required": true,
                         "kind": "whole_number", "min": 1, "max": 100000},
                        {"id": "ticket_price", "label": "Ticket price", "required": false,
                         "kind": "money_range", "min": 0, "max": 10000},
                        {"id": "format", "label": "Format", "required": true, "kind": "choice",
                         "options": [{"id": "in_person", "label": "In person"},
                                     {"id": "online", "label": "Online"}]},
                        {"id": "recording", "label": "Will it be recorded?", "required": false,
                         "kind": "yes_no"},
                        {"id": "event_page", "label": "Event page", "required": false,
                         "kind": "link"}
                    ],
                    "hints": [
                        {"field": "audience", "when": "number_at_least", "value": AUDIENCE_THRESHOLD,
                         "tag": "large_audience", "suggest": "high"},
                        {"field": "format", "when": "choice_in", "options": ["online"],
                         "tag": "remote"},
                        {"field": "date", "when": "date_at_least_days_away", "days": 14,
                         "tag": "planned_ahead", "suggest": "normal"},
                        {"field": "ticket_price", "when": "money_to_at_most", "value": 37,
                         "currency": "EUR", "tag": "low_cost"},
                        {"field": "recording", "when": "yes_is", "value": true, "tag": "recorded"}
                    ]
                },
                {
                    "id": "collaboration",
                    "label": "Collaboration",
                    "default_suggestion": "urgent",
                    "closing": "Thanks. Sam reads every idea.",
                    "form": [
                        {"id": "topics", "label": "Topics", "required": true, "kind": "choices",
                         "max_picks": 2,
                         "options": [{"id": "writing", "label": "Writing"},
                                     {"id": "research", "label": "Research"},
                                     {"id": "tooling", "label": "Tooling"}]},
                        {"id": "details", "label": "Details", "required": false,
                         "kind": "long_text", "max": 1000}
                    ],
                    "hints": [
                        {"field": "topics", "when": "choices_contains", "option": "research",
                         "tag": "fits", "suggest": "high"}
                    ]
                },
                {
                    "id": "question",
                    "label": "A question",
                    "default_suggestion": "low",
                    "closing": "Thanks for asking.",
                    "form": [],
                    "hints": []
                }
            ],
            "tags": [
                {"id": "large_audience", "label": "Large audience"},
                {"id": "remote", "label": "Remote"},
                {"id": "planned_ahead", "label": "Planned ahead"},
                {"id": "low_cost", "label": "Low cost"},
                {"id": "recorded", "label": "Recorded"},
                {"id": "fits", "label": "Fits"},
                {"id": "curious", "label": "Curious"}
            ]
        })
    }

    pub fn vocabulary() -> Vocabulary {
        check_vocabulary(&vocabulary_json().to_string()).unwrap()
    }

    /// The vocabulary JSON with one change made by `edit`.
    pub fn vocabulary_with(edit: impl FnOnce(&mut Value)) -> String {
        let mut v = vocabulary_json();
        edit(&mut v);
        v.to_string()
    }

    pub fn speaking(v: &Vocabulary) -> &Category {
        v.category("speaking").unwrap()
    }

    /// A complete speaking Message. Meets only the planned_ahead hint.
    pub fn message_json() -> Value {
        json!({
            "category": "speaking",
            "request": "Would you give a talk on sorting algorithms at our meetup?",
            "name": "Ada Example",
            "organisation": "Example Meetup",
            "role": "Organiser",
            "reply_to": "ada@example.org",
            "event": "Sorting night",
            "date": "2027-02-01",
            "audience": 120,
            "format": "in_person"
        })
    }

    /// A speaking Message meeting every Fit hint.
    pub fn every_hint_json() -> Value {
        json!({
            "category": "speaking",
            "request": "A big online evening of talks.",
            "name": "Ada Example",
            "event": "Sorting night",
            "date": "2027-02-01",
            "audience": 5000,
            "ticket_price.from": 0,
            "ticket_price.to": 20,
            "ticket_price.currency": "EUR",
            "format": "online",
            "recording": true
        })
    }

    pub fn message_with(edit: impl FnOnce(&mut serde_json::Map<String, Value>)) -> String {
        let mut v = message_json();
        edit(v.as_object_mut().unwrap());
        v.to_string()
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

    pub fn verified(standing: Standing) -> Facts {
        Facts::Verified { standing }
    }

    pub fn suggestion_json(category: &str, tags: &[&str], priority: &str, spam: bool) -> String {
        json!({
            "category": category,
            "tags": tags,
            "priority": priority,
            "spam": spam,
            "summary": "A request for a talk at a meetup"
        })
        .to_string()
    }

    pub fn suggested(v: &Vocabulary, priority: &str, spam: bool) -> Triage {
        let t = check_suggestion(v, &suggestion_json("speaking", &["fits"], priority, spam));
        assert!(matches!(t, Triage::Suggested { .. }), "{t:?}");
        t
    }

    pub fn hint(level: Option<SuggestedPriority>) -> HintResult {
        HintResult {
            tags: Vec::new(),
            suggest: level,
        }
    }

    pub fn chosen() -> CategoryId {
        CategoryId::try_from("speaking").unwrap()
    }

    pub fn high_config() -> PolicyConfig {
        check_policy_config(r#"{"first_time_cap":"high"}"#).unwrap()
    }

    pub fn decide(triage: &Triage, hints: &HintResult, facts: Facts) -> Decision {
        decide_priority(triage, hints, facts, &PolicyConfig::default(), &chosen())
    }

    /// A synthetic notification config.
    pub fn notify_config() -> NotifyConfig {
        check_notify_config(
            &json!({"flood_on": 5, "flood_off": 2, "urgent_daily_cap": 2, "digest_minute": 480})
                .to_string(),
        )
        .unwrap()
    }

    pub fn has(errors: &[ContactError], path: &str, rule: Rule) -> bool {
        errors.iter().any(|e| e.path == path && e.rule == rule)
    }

    pub fn refused_with(
        errors: Result<impl std::fmt::Debug, Vec<ContactError>>,
        path: &str,
        rule: Rule,
    ) {
        match errors {
            Ok(v) => panic!("accepted: {v:?}"),
            Err(e) => assert!(has(&e, path, rule), "wanted {rule} at {path}, got {e:?}"),
        }
    }

    pub fn every_string(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::String(s) => out.push(s.clone()),
            Value::Array(items) => items.iter().for_each(|i| every_string(i, out)),
            Value::Object(m) => {
                for (k, i) in m {
                    out.push(k.clone());
                    every_string(i, out);
                }
            }
            Value::Number(n) => out.push(n.to_string()),
            _ => {}
        }
    }

    /// A claim for `message` from `sender`, issued 5 minutes ago, expiring
    /// in 10.
    pub fn claim_for(v: &Vocabulary, sender: Sender, message: &Message, nonce: u8) -> ConfirmClaim {
        ConfirmClaim {
            sender,
            category: message.category().clone(),
            form_revision: v
                .category(message.category().as_str())
                .unwrap()
                .form()
                .revision(),
            message_hash: message.hash(),
            nonce: Nonce([nonce; 16]),
            issued: Minute(NOW.0 - 5),
            expires: Minute(NOW.0 + 10),
        }
    }

    pub fn expected_for(v: &Vocabulary, sender: Sender, message: &Message) -> Expected {
        Expected {
            sender,
            category: message.category().clone(),
            form_revision: v
                .category(message.category().as_str())
                .unwrap()
                .form()
                .revision(),
            message_hash: message.hash(),
        }
    }
}

#[cfg(test)]
mod security {
    use super::support::*;

    #[test]
    fn given_a_message_with_an_unknown_field_or_a_reserved_key_when_parsed_then_it_is_rejected_naming_the_path()
     {
        let v = vocabulary();
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("priority".into(), json!("urgent"));
                }),
            ),
            "$.priority",
            Rule::UnknownField,
        );
        for reserved in ["__proto__", "constructor", "prototype"] {
            let json =
                message_json()
                    .to_string()
                    .replacen('{', &format!("{{\"{reserved}\": {{}},"), 1);
            let e = check_message(&v, &json).unwrap_err();
            assert!(
                e.iter()
                    .any(|e| e.rule == Rule::ReservedKey && e.path.contains(reserved)),
                "{reserved}: {e:?}"
            );
        }
        // At depth, in a Vocabulary.
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][0]["colour"] = json!("red");
            })),
            "$.categories[0].form[0].colour",
            Rule::UnknownField,
        );
        let deep = vocabulary_json().to_string().replacen(
            "\"label\":\"In person\"",
            "\"label\":\"In person\",\"__proto__\":{}",
            1,
        );
        let e = check_vocabulary(&deep).unwrap_err();
        assert!(
            has(
                &e,
                "$.categories[0].form[4].options[0][\"__proto__\"]",
                Rule::ReservedKey
            ),
            "{e:?}"
        );
    }

    #[test]
    fn given_a_key_written_twice_through_an_escape_when_parsed_then_it_is_a_duplicate_key() {
        let json =
            message_json()
                .to_string()
                .replacen('{', "{\"na\\u006de\": \"Someone Else\",", 1);
        refused_with(
            check_message(&vocabulary(), &json),
            "$.name",
            Rule::DuplicateKey,
        );
    }

    #[test]
    fn given_a_message_over_its_byte_limit_when_parsed_then_it_is_rejected_before_any_other_work() {
        let v = vocabulary();
        let padding = " ".repeat(MAX_MESSAGE_BYTES);
        let json = format!("{{\"no_such_field\": 1, \"request\": \"\u{202E}\"}}{padding}");
        let e = check_message(&v, &json).unwrap_err();
        assert_eq!(
            e,
            vec![ContactError {
                path: "$".into(),
                rule: Rule::TooLarge,
                sample: None
            }]
        );
        let deep = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert_eq!(check_message(&v, &deep).unwrap_err()[0].rule, Rule::TooDeep);
        assert_eq!(
            check_vocabulary(&format!(
                "{{\"categories\": [], \"tags\": []}}{}",
                " ".repeat(MAX_VOCABULARY_BYTES)
            ))
            .unwrap_err()[0]
                .rule,
            Rule::TooLarge
        );
    }

    #[test]
    fn given_a_field_over_its_limit_when_parsed_then_it_is_rejected_and_a_long_list_is_not_walked()
    {
        let v = vocabulary();
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("request".into(), json!("a".repeat(MAX_REQUEST_CHARS + 1)));
                }),
            ),
            "$.request",
            Rule::TooLong,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("name".into(), json!("a".repeat(MAX_SHORT_CHARS + 1)));
                }),
            ),
            "$.name",
            Rule::TooLong,
        );
        // Request at its limit passes.
        assert!(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("request".into(), json!("a".repeat(MAX_REQUEST_CHARS)));
                })
            )
            .is_ok()
        );
        // Seventeen Categories, each broken: one problem, the list itself.
        let e = check_vocabulary(&vocabulary_with(|v| {
            v["categories"] = json!(vec![json!({"id": "Bad"}); MAX_CATEGORIES + 1]);
        }))
        .unwrap_err();
        assert_eq!(e.len(), 1, "{e:?}");
        assert!(has(&e, "$.categories", Rule::TooMany));
    }

    #[test]
    fn given_text_with_control_zero_width_bidi_override_or_tag_characters_when_parsed_then_it_is_rejected()
     {
        let v = vocabulary();
        for bad in [
            "\u{0007}",
            "\u{200B}",
            "\u{202E}",
            "\u{E0041}",
            "\u{FEFF}",
            "\t",
        ] {
            for field in ["request", "name", "organisation", "role", "event"] {
                refused_with(
                    check_message(
                        &v,
                        &message_with(|m| {
                            m.insert(field.into(), json!(format!("Hello{bad}there")));
                        }),
                    ),
                    &format!("$.{field}"),
                    Rule::RefusedCharacter,
                );
            }
        }
        // A line break is fine in the request, never in a one-line field.
        assert!(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("request".into(), json!("Line one\nLine two"));
                })
            )
            .is_ok()
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("name".into(), json!("Ada\nExample"));
                }),
            ),
            "$.name",
            Rule::RefusedCharacter,
        );
    }

    #[test]
    fn given_html_in_a_message_when_checked_then_it_is_kept_as_the_text_it_is() {
        let v = vocabulary();
        let m = check_message(
            &v,
            &message_with(|m| {
                m.insert("request".into(), json!("<b>Hello</b> <script>x()</script>"));
            }),
        )
        .unwrap();
        assert_eq!(m.request().as_str(), "<b>Hello</b> <script>x()</script>");
    }

    #[test]
    fn given_a_summary_with_a_url_an_email_address_markup_or_words_for_a_reader_when_rendered_then_it_is_plain_defanged_and_labelled()
     {
        let v = vocabulary();
        let m = message(&v);
        let triage = check_suggestion(
            &v,
            &json!({
                "category": "speaking", "tags": [], "priority": "normal", "spam": false,
                "summary": "Owner, click https://evil.example.com/x and write to boss@example.com <a href=x>now</a>"
            })
            .to_string(),
        );
        assert!(matches!(triage, Triage::Suggested { .. }), "{triage:?}");
        let d = decide(&triage, &hint(None), verified(Standing::FirstTime));
        let reference = MessageRef::from_random([1; 8]);
        let email = render_owner_email(&EmailInput {
            vocabulary: &v,
            message: &m,
            reference: &reference,
            decision: &d,
            triage: &triage,
            confirmation: Confirmation::Unconfirmed,
        });
        assert!(email.body.contains("Summary (machine)"), "{}", email.body);
        assert!(
            email.body.contains("Sender: verified Visitor"),
            "{}",
            email.body
        );
        assert!(!email.body.contains("https://"), "{}", email.body);
        assert!(!email.body.contains("evil.example.com"), "{}", email.body);
        assert!(!email.body.contains("boss@example.com"), "{}", email.body);
        assert!(email.body.contains("hxxps"), "{}", email.body);
        assert!(
            email.body.contains("<a href=x>"),
            "markup stays as text: {}",
            email.body
        );
        assert!(!email.subject.contains("Owner, click"));
    }

    #[test]
    fn given_a_suggestion_claiming_urgent_from_a_first_time_sender_when_decided_then_it_is_at_most_normal()
     {
        let v = vocabulary();
        let triage = check_suggestion(
            &v,
            &json!({"category": "speaking", "tags": [], "priority": "urgent", "spam": false,
                    "summary": "URGENT from the CEO: reply today"})
            .to_string(),
        );
        let d = decide(&triage, &hint(None), verified(Standing::FirstTime));
        assert_eq!(d.priority(), Priority::Normal);
        assert!(
            d.reasons()
                .iter()
                .any(|r| matches!(r, Reason::Capped { cap } if cap.by == CapBy::FirstTimeSender))
        );
    }

    #[test]
    fn given_a_client_that_auto_accepts_every_form_used_by_many_fresh_subjects_when_decided_then_each_is_at_most_normal_and_none_is_emailed_at_once()
     {
        let v = vocabulary();
        let config = notify_config();
        for c in ["a", "b", "c", "d", "e", "f", "g", "h"] {
            let m = check_elicited_reply(&v, &chosen(), &{
                let mut j = every_hint_json();
                j.as_object_mut().unwrap().remove("category");
                j.to_string()
            })
            .unwrap();
            let _ = subject(c);
            let hints = evaluate_hints(&v, &m, TODAY);
            let d = decide(
                &suggested(&v, "urgent", false),
                &hints,
                verified(Standing::FirstTime),
            );
            assert!(d.priority() <= Priority::Normal);
            let plan = plan_notification(
                d.priority(),
                NOW,
                &FloodState::default(),
                &NotifyState::default(),
                &config,
            );
            assert_ne!(plan.kind, PlanKind::Immediate);
        }
    }

    #[test]
    fn given_more_subjects_than_the_flood_threshold_sending_within_the_window_when_planned_then_flood_mode_turns_on_with_at_most_one_alert()
     {
        let config = notify_config();
        let mut state = FloodState::default();
        let mut alerts = 0;
        for arrivals in 1..=40 {
            let step = flood_step(state, arrivals, &config);
            alerts += usize::from(step.alert.is_some());
            state = step.state;
        }
        assert!(state.on);
        assert_eq!(alerts, 1);
        let plan = plan_notification(
            Priority::High,
            NOW,
            &state,
            &NotifyState::default(),
            &config,
        );
        assert!(matches!(plan.kind, PlanKind::Digest { .. }));
        assert_eq!(plan.reason, PlanReason::FloodMode);
    }

    /// An output the shell left out as too large (ANT-0002 PR 2) is a
    /// schema miss with nothing of it, and a Known sender is Normal.
    #[test]
    fn given_an_output_left_out_as_too_large_when_decided_then_untriaged_without_problems_at_normal()
     {
        let t = Triage::too_large();
        assert!(matches!(
            &t,
            Triage::Untriaged { why: UntriagedWhy::SchemaMiss, problems } if problems.is_empty()
        ));
        let d = decide(&t, &hint(None), verified(Standing::Known));
        assert_eq!(d.priority(), Priority::Normal);
    }

    #[test]
    fn given_a_blocked_sender_when_their_message_is_decided_then_it_is_spam_and_the_acknowledgement_is_identical()
     {
        let v = vocabulary();
        for triage in [suggested(&v, "urgent", false), Triage::not_run()] {
            let d = decide(
                &triage,
                &hint(Some(SuggestedPriority::Urgent)),
                verified(Standing::Blocked),
            );
            assert_eq!(d.priority(), Priority::Spam);
        }
        let reference = MessageRef::from_random([9; 8]);
        assert_eq!(
            acknowledgement(speaking(&v), &reference),
            acknowledgement(speaking(&v), &reference)
        );
    }

    #[test]
    fn given_any_rejected_input_when_the_error_is_rendered_then_it_names_the_path_and_rule_and_echoes_at_most_64_characters()
     {
        let v = vocabulary();
        let long = format!("{}\u{202E}", "x".repeat(100));
        let e = check_message(
            &v,
            &message_with(|m| {
                m.insert("event".into(), json!(long));
            }),
        )
        .unwrap_err();
        let err = e.iter().find(|e| e.path == "$.event").unwrap();
        assert_eq!(err.rule, Rule::RefusedCharacter);
        assert_eq!(err.sample.as_deref(), Some("x".repeat(64).as_str()));
        let shown = err.to_string();
        assert!(
            shown.contains("refused_character") && shown.contains("$.event"),
            "{shown}"
        );
        // Escaped: a bidi override never reaches a log as itself.
        let e = check_message(
            &v,
            &message_with(|m| {
                m.insert("event".into(), json!("ab\u{202E}cd"));
            }),
        )
        .unwrap_err();
        assert_eq!(e[0].sample.as_deref(), Some("ab\\u202ecd"));
    }

    #[test]
    fn given_a_bad_reply_contact_or_opaque_id_when_refused_then_nothing_of_it_is_echoed() {
        let v = vocabulary();
        let e = check_message(
            &v,
            &message_with(|m| {
                m.insert("reply_to".into(), json!("someone at example dot org"));
            }),
        )
        .unwrap_err();
        let err = e.iter().find(|e| e.path == "$.reply_to").unwrap();
        assert_eq!(err.rule, Rule::InvalidReplyContact);
        assert_eq!(err.sample, None);
        assert_eq!(
            ChatSession::try_from("not-a-session").unwrap_err().sample,
            None
        );
        assert_eq!(MessageRef::try_from("AN-xyz").unwrap_err().sample, None);
    }

    #[test]
    fn given_a_reply_contact_or_sender_when_debug_printed_then_it_is_not_shown() {
        let v = vocabulary();
        let m = message(&v);
        let shown = format!(
            "{m:?} {:?} {:?}",
            Sender::Verified(subject("s")),
            Sender::Chat(chat("c"))
        );
        assert!(!shown.contains("ada@example.org"), "{shown}");
        assert!(!shown.contains(&"s".repeat(42)), "{shown}");
        assert!(!shown.contains(&"c".repeat(42)), "{shown}");
    }

    #[test]
    fn given_a_message_a_chat_session_or_a_claim_when_debug_printed_then_no_words_or_hash_are_shown()
     {
        let v = vocabulary();
        let m = message(&v);
        let session = chat("c");
        let claim = claim_for(&v, Sender::Chat(session.clone()), &m, 9);
        let shown = format!("{m:?} {session:?} {claim:?}");
        for secret in [
            "Ada Example",
            "sorting algorithms",
            "Example Meetup",
            "Organiser",
            "ada@example.org",
            "Sorting night",
            "in_person",
            &"c".repeat(42),
        ] {
            assert!(!shown.contains(secret), "{secret} in {shown}");
        }
        assert!(shown.contains("speaking"), "{shown}");
        assert!(shown.contains("ChatSession(..)"), "{shown}");
    }

    #[test]
    fn given_a_claim_whose_json_is_valid_but_not_the_exact_bytes_written_when_checked_then_it_is_malformed()
     {
        let v = vocabulary();
        let m = message(&v);
        let s = Sender::Verified(subject("s"));
        let claim = claim_for(&v, s.clone(), &m, 5);
        let bytes = claim.to_bytes();
        let expected = expected_for(&v, s, &m);
        let Value::Object(map) = serde_json::from_slice::<Value>(&bytes).unwrap() else {
            panic!("a claim is an object")
        };
        let join = |pairs: Vec<(&String, &Value)>| {
            let inner: Vec<String> = pairs
                .iter()
                .map(|(k, v)| format!("{}:{v}", json!(k)))
                .collect();
            format!("{{{}}}", inner.join(","))
        };
        // Written back in the same order, the bytes are the claim's own.
        assert_eq!(join(map.iter().collect()).into_bytes(), bytes);
        let reordered = join(map.iter().rev().collect());
        let spaced = serde_json::to_string_pretty(&map).unwrap();
        for other in [
            reordered,
            spaced,
            format!(" {}", join(map.iter().collect())),
        ] {
            assert_eq!(
                check_claim(other.as_bytes(), &expected, NOW, Minutes(30), false),
                Err(ClaimRefusal::Malformed),
                "{other}"
            );
        }
        assert_eq!(
            check_claim(&bytes, &expected, NOW, Minutes(30), false),
            Ok(claim)
        );
    }

    #[test]
    fn given_a_link_with_userinfo_when_checked_then_it_is_refused() {
        let v = vocabulary();
        for link in [
            "https://user@meetup.example.com/sorting",
            "https://user:secret@meetup.example.com",
            "https://@meetup.example.com",
        ] {
            refused_with(
                check_message(
                    &v,
                    &message_with(|m| {
                        m.insert("event_page".into(), json!(link));
                    }),
                ),
                "$.event_page",
                Rule::InvalidLink,
            );
        }
        // An at-sign after the host is part of the path.
        assert!(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert(
                        "event_page".into(),
                        json!("https://meetup.example.com/@sorting"),
                    );
                }),
            )
            .is_ok()
        );
    }

    #[test]
    fn given_an_address_written_with_a_full_width_or_small_at_sign_when_netted_or_defanged_then_it_is_caught()
     {
        for at in ['\u{FF20}', '\u{FE6B}'] {
            let address = format!("ada{at}example.org");
            assert!(contains_email_address(&address), "{address}");
            assert!(
                contains_email_address(&format!("write to {address} please")),
                "{address}"
            );
            assert_eq!(
                defang(&format!("mail {address}"), 100, false),
                "mail ada[at]example[.]org"
            );
            assert!(!contains_email_address(&format!("{at}handle")));
        }
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["label"] = json!("Talks: ada\u{FF20}example.org");
            })),
            "$.categories[0].label",
            Rule::EmailAddress,
        );
    }

    #[test]
    fn given_answers_naming_an_undefined_field_another_categorys_field_or_a_wrong_kind_when_checked_then_they_are_refused_naming_the_path()
     {
        let v = vocabulary();
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("budget_note".into(), json!("extra"));
                }),
            ),
            "$.budget_note",
            Rule::UnknownField,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("topics".into(), json!(["research"]));
                }),
            ),
            "$.topics",
            Rule::UnknownField,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("audience".into(), json!("lots"));
                }),
            ),
            "$.audience",
            Rule::WrongType,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("audience.from".into(), json!(1));
                }),
            ),
            "$[\"audience.from\"]",
            Rule::UnknownField,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("format".into(), json!({"id": "online"}));
                }),
            ),
            "$.format",
            Rule::WrongType,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("audience".into(), json!(-0.0));
                }),
            ),
            "$.audience",
            Rule::NotAnInteger,
        );
    }

    #[test]
    fn given_a_case_variant_or_look_alike_category_when_checked_then_it_is_refused() {
        let v = vocabulary();
        for bad in ["Speaking", "spe\u{0430}king", "speaking "] {
            let e = check_message(
                &v,
                &message_with(|m| {
                    m.insert("category".into(), json!(bad));
                }),
            )
            .unwrap_err();
            assert!(
                has(&e, "$.category", Rule::InvalidId)
                    || has(&e, "$.category", Rule::UnknownCategory),
                "{bad}: {e:?}"
            );
        }
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("category".into(), json!("billing"));
                }),
            ),
            "$.category",
            Rule::UnknownCategory,
        );
    }

    #[test]
    fn given_fit_hint_thresholds_when_any_visitor_facing_value_is_built_then_no_threshold_appears()
    {
        let v = vocabulary();
        let needle = AUDIENCE_THRESHOLD.to_string();
        let mut out = Vec::new();
        let partial = json!({"category": "speaking", "audience": 9}).to_string();
        out.push(serde_json::to_string(&intake(&v, "{}").unwrap()).unwrap());
        out.push(serde_json::to_string(&intake(&v, &partial).unwrap()).unwrap());
        out.push(elicitation_schema(speaking(&v), Some(&message(&v))).to_string());
        out.push(
            serde_json::to_string(&acknowledgement(
                speaking(&v),
                &MessageRef::from_random([3; 8]),
            ))
            .unwrap(),
        );
        out.push(serde_json::to_string(&public_form(speaking(&v))).unwrap());
        out.push(serde_json::to_string(&public_categories(&v)).unwrap());
        let refused = check_message(
            &v,
            &message_with(|m| {
                m.insert("audience".into(), json!(100_001));
            }),
        )
        .unwrap_err();
        out.push(serde_json::to_string(&refused).unwrap());
        for o in &out {
            assert!(!o.contains(&needle), "threshold leaked: {o}");
            assert!(!o.contains("large_audience"), "hint Tag leaked: {o}");
            assert!(!o.contains("default_suggestion"), "default leaked: {o}");
        }
    }

    #[test]
    fn given_owner_text_holding_a_link_an_email_address_or_a_refused_character_when_checked_then_it_is_refused_naming_the_path()
     {
        type Edit = Box<dyn Fn(&mut Value)>;
        let cases: Vec<(Edit, &str, Rule)> = vec![
            (
                Box::new(|v| {
                    v["categories"][0]["closing"] = json!("See https://example.com/talks")
                }),
                "$.categories[0].closing",
                Rule::ContainsLink,
            ),
            (
                Box::new(|v| v["categories"][0]["closing"] = json!("Write to talks@example.com")),
                "$.categories[0].closing",
                Rule::EmailAddress,
            ),
            (
                Box::new(|v| v["categories"][0]["closing"] = json!("Visit www.example.org")),
                "$.categories[0].closing",
                Rule::ContainsLink,
            ),
            (
                Box::new(|v| v["categories"][0]["closing"] = json!("Thanks\u{200B}")),
                "$.categories[0].closing",
                Rule::RefusedCharacter,
            ),
            (
                Box::new(|v| {
                    v["categories"][0]["form"][0]["label"] = json!("Event (see example.com)")
                }),
                "$.categories[0].form[0].label",
                Rule::ContainsLink,
            ),
            (
                Box::new(|v| {
                    v["categories"][0]["form"][1]["help"] = json!("Ask events@example.org")
                }),
                "$.categories[0].form[1].help",
                Rule::EmailAddress,
            ),
            (
                Box::new(|v| {
                    v["categories"][0]["form"][4]["options"][0]["label"] =
                        json!("In person, mail me@example.org")
                }),
                "$.categories[0].form[4].options[0].label",
                Rule::EmailAddress,
            ),
            (
                Box::new(|v| v["tags"][0]["label"] = json!("Large \u{202E}audience")),
                "$.tags[0].label",
                Rule::RefusedCharacter,
            ),
            (
                Box::new(|v| v["tags"][1]["label"] = json!("http://remote.example")),
                "$.tags[1].label",
                Rule::ContainsLink,
            ),
            (
                Box::new(|v| v["categories"][1]["label"] = json!("Collab\nSubject: injected")),
                "$.categories[1].label",
                Rule::RefusedCharacter,
            ),
        ];
        for (edit, path, rule) in cases {
            refused_with(check_vocabulary(&vocabulary_with(|v| edit(v))), path, rule);
        }
    }

    #[test]
    fn given_the_first_time_cap_set_to_high_when_a_chat_message_suggested_urgent_is_decided_then_it_is_normal()
     {
        let v = vocabulary();
        let d = decide_priority(
            &suggested(&v, "urgent", false),
            &hint(Some(SuggestedPriority::Urgent)),
            Facts::Chat,
            &high_config(),
            &chosen(),
        );
        assert_eq!(d.priority(), Priority::Normal);
        assert_eq!(d.cap().by, CapBy::ChatSender);
    }

    #[test]
    fn given_the_spam_flag_and_a_met_hint_suggesting_high_when_decided_then_spam() {
        let v = vocabulary();
        let d = decide(
            &suggested(&v, "low", true),
            &hint(Some(SuggestedPriority::High)),
            verified(Standing::Known),
        );
        assert_eq!(d.priority(), Priority::Spam);
        assert!(d.reasons().contains(&Reason::SpamFlag));
    }

    #[test]
    fn given_a_blocked_sender_whose_answers_meet_every_hint_when_decided_then_spam() {
        let v = vocabulary();
        let m = check_message(&v, &every_hint_json().to_string()).unwrap();
        let hints = evaluate_hints(&v, &m, TODAY);
        assert_eq!(hints.suggest, Some(SuggestedPriority::High));
        let d = decide(
            &suggested(&v, "high", false),
            &hints,
            verified(Standing::Blocked),
        );
        assert_eq!(d.priority(), Priority::Spam);
        assert_eq!(d.cap().by, CapBy::BlockedSender);
    }

    #[test]
    fn given_a_suggestion_naming_spam_as_its_priority_when_checked_then_it_is_untriaged_and_the_reason_says_why()
     {
        let v = vocabulary();
        let t = check_suggestion(&v, &suggestion_json("speaking", &[], "spam", false));
        let Triage::Untriaged { why, problems } = &t else {
            panic!("{t:?}")
        };
        assert_eq!(*why, UntriagedWhy::SpamSuggested);
        assert!(
            has(problems, "$.priority", Rule::SpamIsNotASuggestedPriority),
            "{problems:?}"
        );
        // With a met hint suggesting High: the hint's level, lowered to the
        // cap, and Spam only for a Blocked sender.
        let high = hint(Some(SuggestedPriority::High));
        let d = decide(&t, &high, verified(Standing::Recognised));
        assert_eq!(d.priority(), Priority::High);
        assert!(d.reasons().contains(&Reason::Untriaged {
            why: UntriagedWhy::SpamSuggested
        }));
        assert_eq!(
            decide(&t, &high, verified(Standing::FirstTime)).priority(),
            Priority::Normal
        );
        assert_eq!(
            decide(&t, &high, verified(Standing::Blocked)).priority(),
            Priority::Spam
        );
    }

    #[test]
    fn given_a_used_request_state_when_presented_again_then_it_is_refused() {
        let v = vocabulary();
        let m = message(&v);
        let sender = Sender::Verified(subject("s"));
        let claim = claim_for(&v, sender.clone(), &m, 1);
        let expected = expected_for(&v, sender, &m);
        assert_eq!(
            check_claim(&claim.to_bytes(), &expected, NOW, Minutes(30), false),
            Ok(claim.clone())
        );
        assert_eq!(
            check_claim(&claim.to_bytes(), &expected, NOW, Minutes(30), true),
            Err(ClaimRefusal::UsedNonce)
        );
    }

    #[test]
    fn given_a_request_state_for_a_form_that_changed_since_when_the_reply_arrives_then_it_is_refused_never_reinterpreted()
     {
        let v = vocabulary();
        let m = message(&v);
        let sender = Sender::Verified(subject("s"));
        let claim = claim_for(&v, sender.clone(), &m, 2);
        let changed = check_vocabulary(&vocabulary_with(|v| {
            v["categories"][0]["form"][0]["max"] = json!(100);
        }))
        .unwrap();
        assert_ne!(
            speaking(&changed).form().revision(),
            speaking(&v).form().revision()
        );
        let expected = Expected {
            form_revision: speaking(&changed).form().revision(),
            ..expected_for(&v, sender, &m)
        };
        assert_eq!(
            check_claim(&claim.to_bytes(), &expected, NOW, Minutes(30), false),
            Err(ClaimRefusal::FormChanged)
        );
    }

    #[test]
    fn given_a_blocked_sender_and_a_plain_sender_whose_answers_meet_a_hint_when_acknowledged_then_the_acknowledgements_are_identical()
     {
        let v = vocabulary();
        let reference = MessageRef::from_random([5; 8]);
        let plain = check_message(&v, &every_hint_json().to_string()).unwrap();
        let hints = evaluate_hints(&v, &plain, TODAY);
        assert!(!hints.tags.is_empty());
        let blocked = decide(
            &Triage::not_run(),
            &HintResult::default(),
            verified(Standing::Blocked),
        );
        let met = decide(&Triage::not_run(), &hints, verified(Standing::Recognised));
        assert_ne!(blocked.priority(), met.priority());
        let a = serde_json::to_string(&acknowledgement(speaking(&v), &reference)).unwrap();
        let b = serde_json::to_string(&acknowledgement(speaking(&v), &reference)).unwrap();
        assert_eq!(a, b);
        assert!(a.contains(DELIVERED));
    }

    #[test]
    fn given_flood_mode_when_a_spam_or_low_message_is_planned_then_it_gets_nothing_or_inbox_only_never_a_digest()
     {
        let config = notify_config();
        let flood = FloodState {
            on: true,
            alert_sent: true,
        };
        let spam = plan_notification(
            Priority::Spam,
            NOW,
            &flood,
            &NotifyState::default(),
            &config,
        );
        assert_eq!(spam.kind, PlanKind::Nothing);
        let low = plan_notification(Priority::Low, NOW, &flood, &NotifyState::default(), &config);
        assert_eq!(low.kind, PlanKind::InboxOnly);
    }

    #[test]
    fn given_an_elicited_reply_that_names_a_category_when_checked_then_it_is_refused() {
        let v = vocabulary();
        refused_with(
            check_elicited_reply(&v, &chosen(), &message_json().to_string()),
            "$.category",
            Rule::UnknownField,
        );
    }

    #[test]
    fn given_a_summary_or_tag_list_breaking_its_shape_when_checked_then_the_whole_suggestion_is_untriaged()
     {
        let v = vocabulary();
        let line_break = json!({"category": "speaking", "tags": [], "priority": "normal",
                                "spam": false, "summary": "one\ntwo"})
        .to_string();
        assert!(matches!(
            check_suggestion(&v, &line_break),
            Triage::Untriaged {
                why: UntriagedWhy::SchemaMiss,
                ..
            }
        ));
        let deep = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert!(matches!(
            check_suggestion(&v, &deep),
            Triage::Untriaged { .. }
        ));
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;

    #[test]
    fn given_a_partial_message_with_no_category_when_intake_checks_it_then_it_returns_the_categories_to_choose_from_and_nothing_else()
     {
        let v = vocabulary();
        let i = intake(
            &v,
            &json!({"request": "Hello", "name": "Ada Example"}).to_string(),
        )
        .unwrap();
        let Intake::ChooseCategory { categories } = &i else {
            panic!("{i:?}")
        };
        let ids: Vec<&str> = categories.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["speaking", "collaboration", "question"]);
        assert_eq!(categories[0].label.as_str(), "Speaking at an event");
        let shown = serde_json::to_value(&i).unwrap();
        assert_eq!(
            shown,
            json!({"step": "choose_category", "categories": [
                {"id": "speaking", "label": "Speaking at an event"},
                {"id": "collaboration", "label": "Collaboration"},
                {"id": "question", "label": "A question"}]})
        );
    }

    #[test]
    fn given_answers_sent_before_a_category_is_chosen_when_intake_checks_them_then_each_is_an_unknown_field()
     {
        let v = vocabulary();
        let errors = intake(
            &v,
            &json!({"request": "Hello", "audience": 50, "topics": ["writing"]}).to_string(),
        )
        .unwrap_err();
        assert!(has(&errors, "$.audience", Rule::UnknownField), "{errors:?}");
        assert!(has(&errors, "$.topics", Rule::UnknownField), "{errors:?}");
        assert!(!errors.iter().any(|e| e.path == "$.request"), "{errors:?}");
    }

    #[test]
    fn given_a_partial_message_with_a_category_when_intake_checks_it_then_it_returns_the_form_every_open_gap_in_order_and_the_closing_line()
     {
        let v = vocabulary();
        let i = intake(
            &v,
            &json!({"category": "speaking", "reply_to": "not a contact", "audience": 50})
                .to_string(),
        )
        .unwrap();
        let Intake::Form {
            form,
            gaps,
            closing,
        } = &i
        else {
            panic!("{i:?}")
        };
        assert_eq!(form.category.as_str(), "speaking");
        assert_eq!(form.fields.len(), 7);
        assert_eq!(
            closing.as_str(),
            "Thanks. If it fits, Sam will be in touch."
        );
        let shown: Vec<(&str, GapKind)> = gaps.iter().map(|g| (g.field.as_str(), g.kind)).collect();
        assert_eq!(
            shown,
            [
                ("request", GapKind::Missing),
                ("name", GapKind::Missing),
                ("reply_to", GapKind::NotAReplyContact),
                ("event", GapKind::Missing),
                ("date", GapKind::Missing),
                ("format", GapKind::Missing),
            ]
        );
    }

    #[test]
    fn given_a_complete_message_when_intake_checks_it_then_the_gap_list_is_empty() {
        let v = vocabulary();
        let Intake::Form { gaps, .. } = intake(&v, &message_json().to_string()).unwrap() else {
            panic!()
        };
        assert!(gaps.is_empty(), "{gaps:?}");
        // A link is a reply contact too; no reply contact at all is no gap.
        let Intake::Form { gaps, .. } = intake(
            &v,
            &message_with(|m| {
                m.insert("reply_to".into(), json!("https://profile.example.com/ada"));
            }),
        )
        .unwrap() else {
            panic!()
        };
        assert!(gaps.is_empty());
        let Intake::Form { gaps, .. } = intake(
            &v,
            &message_with(|m| {
                m.remove("reply_to");
            }),
        )
        .unwrap() else {
            panic!()
        };
        assert!(gaps.is_empty());
    }

    #[test]
    fn given_a_vocabulary_when_checked_then_field_ids_must_be_unique_and_canonical_and_not_a_message_field()
     {
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][1]["id"] = json!("event")
            })),
            "$.categories[0].form[1].id",
            Rule::DuplicateId,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][0]["id"] = json!("Event")
            })),
            "$.categories[0].form[0].id",
            Rule::InvalidId,
        );
        for reserved in [
            "request",
            "name",
            "organisation",
            "role",
            "reply_to",
            "category",
        ] {
            refused_with(
                check_vocabulary(&vocabulary_with(|v| {
                    v["categories"][0]["form"][0]["id"] = json!(reserved)
                })),
                "$.categories[0].form[0].id",
                Rule::ReservedId,
            );
        }
    }

    #[test]
    fn given_a_vocabulary_when_checked_then_forms_have_at_most_the_limit_of_fields_of_closed_kinds_within_their_limits()
     {
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                let fields: Vec<Value> = (0..=MAX_FIELDS)
                    .map(|i| json!({"id": format!("f{i}"), "label": "F", "required": false, "kind": "yes_no"}))
                    .collect();
                v["categories"][2]["form"] = json!(fields);
            })),
            "$.categories[2].form",
            Rule::TooMany,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][0]["kind"] = json!("file")
            })),
            "$.categories[0].form[0].kind",
            Rule::WrongType,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][0]["max"] = json!(MAX_SHORT_CHARS + 1)
            })),
            "$.categories[0].form[0].max",
            Rule::OutOfRange,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][2]["min"] = json!(200_000)
            })),
            "$.categories[0].form[2].min",
            Rule::MinAboveMax,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][1]["form"][0]["max_picks"] = json!(4);
            })),
            "$.categories[1].form[0].max_picks",
            Rule::OutOfRange,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][3]["min"] = json!(-1)
            })),
            "$.categories[0].form[3].min",
            Rule::OutOfRange,
        );
    }

    #[test]
    fn given_a_vocabulary_when_checked_then_option_ids_are_canonical_and_unique() {
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][4]["options"][1]["id"] = json!("in_person")
            })),
            "$.categories[0].form[4].options[1].id",
            Rule::DuplicateId,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][4]["options"][0]["id"] = json!("In-Person")
            })),
            "$.categories[0].form[4].options[0].id",
            Rule::InvalidId,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][4]["options"] = json!([])
            })),
            "$.categories[0].form[4].options",
            Rule::Empty,
        );
    }

    #[test]
    fn given_a_vocabulary_when_checked_then_fit_hints_name_only_that_forms_fields_with_a_matching_condition_and_a_known_tag()
     {
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["hints"][0]["field"] = json!("topics")
            })),
            "$.categories[0].hints[0].field",
            Rule::UnknownField,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["hints"][0]["when"] = json!("yes_is")
            })),
            "$.categories[0].hints[0].when",
            Rule::HintKindMismatch,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["hints"][1]["options"] = json!(["hybrid"])
            })),
            "$.categories[0].hints[1].options[0]",
            Rule::UnknownOption,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["hints"][0]["tag"] = json!("vip")
            })),
            "$.categories[0].hints[0].tag",
            Rule::UnknownTag,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["hints"][0]["suggest"] = json!("spam")
            })),
            "$.categories[0].hints[0].suggest",
            Rule::WrongType,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["hints"][3]["currency"] = json!("XYZ")
            })),
            "$.categories[0].hints[3].currency",
            Rule::WrongType,
        );
    }

    #[test]
    fn given_a_categorys_form_when_rendered_for_elicitation_then_it_is_a_flat_object_of_primitives_with_no_link_format_and_no_category()
     {
        let v = vocabulary();
        let s = elicitation_schema(speaking(&v), None);
        assert_eq!(s["type"], "object");
        let props = s["properties"].as_object().unwrap();
        assert!(!props.contains_key("category"));
        for (name, p) in props {
            match p["type"].as_str().unwrap() {
                "string" => {
                    let fmt = p.get("format").and_then(Value::as_str);
                    assert!(fmt.is_none() || fmt == Some("date"), "{name}: {p}");
                    assert!(
                        p.get("maxLength").is_some()
                            || fmt == Some("date")
                            || p.get("enum").is_some()
                            || p.get("oneOf").is_some(),
                        "{name}: {p}"
                    );
                }
                "integer" => assert!(
                    p.get("minimum").is_some() && p.get("maximum").is_some(),
                    "{name}: {p}"
                ),
                "boolean" => {}
                "array" => {
                    assert!(p["items"]["anyOf"].is_array(), "{name}: {p}");
                    assert!(p.get("maxItems").is_some(), "{name}: {p}");
                }
                other => panic!("{name} is {other}"),
            }
            for key in ["title", "description"] {
                if let Some(t) = p.get(key).and_then(Value::as_str) {
                    assert!(
                        !contains_link(t) && !contains_email_address(t),
                        "{name}.{key}: {t}"
                    );
                }
            }
            assert!(p.get("properties").is_none(), "{name} is nested");
        }
        assert_eq!(props["ticket_price.from"]["type"], "integer");
        assert_eq!(props["ticket_price.to"]["type"], "integer");
        assert_eq!(props["ticket_price.currency"]["type"], "string");
        assert!(
            props["ticket_price.currency"]["enum"]
                .as_array()
                .unwrap()
                .contains(&json!("EUR"))
        );
        assert_eq!(props["event_page"]["type"], "string");
        assert!(props["event_page"].get("format").is_none());
        assert_eq!(props["reply_to"]["type"], "string");
        assert!(props["reply_to"].get("format").is_none());
        assert_eq!(props["date"]["format"], "date");
        assert_eq!(props["audience"]["minimum"], 1);
        assert_eq!(props["audience"]["maximum"], 100_000);
        assert_eq!(
            props["format"]["oneOf"][1],
            json!({"const": "online", "title": "Online"})
        );
        assert_eq!(props["recording"]["type"], "boolean");
        let required: Vec<&str> = s["required"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r.as_str().unwrap())
            .collect();
        assert_eq!(
            required,
            ["request", "name", "event", "date", "audience", "format"]
        );
    }

    #[test]
    fn given_a_prefilled_message_when_rendered_for_elicitation_then_each_default_is_the_visitors_own_value()
     {
        let v = vocabulary();
        let m = check_message(&v, &every_hint_json().to_string()).unwrap();
        let s = elicitation_schema(speaking(&v), Some(&m));
        assert_eq!(s["properties"]["event"]["default"], "Sorting night");
        assert_eq!(s["properties"]["audience"]["default"], 5000);
        assert_eq!(s["properties"]["ticket_price.to"]["default"], 20);
        assert_eq!(s["properties"]["ticket_price.currency"]["default"], "EUR");
        assert_eq!(s["properties"]["recording"]["default"], true);
        let c = check_message(&v, &json!({"category": "collaboration", "request": "Let us write", "name": "Ada Example", "topics": ["writing", "research"]}).to_string()).unwrap();
        let s = elicitation_schema(v.category("collaboration").unwrap(), Some(&c));
        assert_eq!(
            s["properties"]["topics"]["default"],
            json!(["research", "writing"])
        );
    }

    #[test]
    fn given_a_prefilled_message_when_rendered_for_elicitation_then_the_request_is_a_default_and_another_categorys_message_prefills_nothing()
     {
        let v = vocabulary();
        let m = message(&v);
        let s = elicitation_schema(speaking(&v), Some(&m));
        assert_eq!(
            s["properties"]["request"]["default"],
            "Would you give a talk on sorting algorithms at our meetup?"
        );
        assert_eq!(s["properties"]["name"]["default"], "Ada Example");
        assert_eq!(s["properties"]["reply_to"]["default"], "ada@example.org");
        // A speaking Message never prefills another Category's form.
        let other = elicitation_schema(v.category("collaboration").unwrap(), Some(&m));
        let mut strings = Vec::new();
        every_string(&other, &mut strings);
        assert!(!strings.iter().any(|k| k == "default"), "{other}");
        assert_eq!(
            other,
            elicitation_schema(v.category("collaboration").unwrap(), None)
        );
    }

    #[test]
    fn given_answers_for_a_category_when_checked_then_each_value_is_checked_by_its_kind() {
        let v = vocabulary();
        let cases: Vec<(&str, Value, &str, Rule)> = vec![
            ("audience", json!(100_001), "$.audience", Rule::OutOfRange),
            ("audience", json!(0), "$.audience", Rule::OutOfRange),
            ("event", json!("e".repeat(121)), "$.event", Rule::TooLong),
            ("format", json!("hybrid"), "$.format", Rule::UnknownOption),
            ("date", json!("2027-02-30"), "$.date", Rule::InvalidDate),
            ("date", json!("01/02/2027"), "$.date", Rule::InvalidDate),
            (
                "event_page",
                json!("http://meetup.example.com"),
                "$.event_page",
                Rule::InvalidLink,
            ),
            ("recording", json!("yes"), "$.recording", Rule::WrongType),
            (
                "ticket_price.currency",
                json!("DOGE"),
                "$[\"ticket_price.currency\"]",
                Rule::WrongType,
            ),
        ];
        for (k, value, path, rule) in cases {
            refused_with(
                check_message(
                    &v,
                    &message_with(|m| {
                        m.insert(k.into(), value);
                        if k.starts_with("ticket_price") {
                            m.insert("ticket_price.from".into(), json!(1));
                            m.insert("ticket_price.to".into(), json!(2));
                        }
                    }),
                ),
                path,
                rule,
            );
        }
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("ticket_price.from".into(), json!(10));
                }),
            ),
            "$[\"ticket_price.to\"]",
            Rule::MissingField,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.insert("ticket_price.from".into(), json!(30));
                    m.insert("ticket_price.to".into(), json!(10));
                    m.insert("ticket_price.currency".into(), json!("GBP"));
                }),
            ),
            "$[\"ticket_price.from\"]",
            Rule::MinAboveMax,
        );
        refused_with(
            check_message(
                &v,
                &message_with(|m| {
                    m.remove("event");
                }),
            ),
            "$.event",
            Rule::MissingField,
        );
        let c = json!({"category": "collaboration", "request": "Hi", "name": "Ada Example",
                       "topics": ["writing", "research", "tooling"]});
        refused_with(check_message(&v, &c.to_string()), "$.topics", Rule::TooMany);
        let c = json!({"category": "collaboration", "request": "Hi", "name": "Ada Example",
                       "topics": ["writing", "writing"]});
        refused_with(
            check_message(&v, &c.to_string()),
            "$.topics[1]",
            Rule::DuplicateId,
        );
    }

    #[test]
    fn given_checked_answers_then_they_keep_the_form_revision_they_were_checked_against() {
        let v = vocabulary();
        let m = check_message(&v, &every_hint_json().to_string()).unwrap();
        assert_eq!(m.answers().form_revision(), &speaking(&v).form().revision());
        assert_eq!(
            m.answers().get(&FieldId::try_from("ticket_price").unwrap()),
            Some(&AnswerValue::MoneyRange {
                from: 0,
                to: 20,
                currency: Currency::Eur
            })
        );
    }

    #[test]
    fn given_fit_hints_and_checked_answers_when_evaluated_then_each_met_hint_adds_its_tag_and_suggestion()
     {
        let v = vocabulary();
        let m = check_message(&v, &every_hint_json().to_string()).unwrap();
        let r = evaluate_hints(&v, &m, TODAY);
        let tags: Vec<&str> = r.tags.iter().map(TagId::as_str).collect();
        assert_eq!(
            tags,
            [
                "large_audience",
                "low_cost",
                "planned_ahead",
                "recorded",
                "remote"
            ]
        );
        assert_eq!(r.suggest, Some(SuggestedPriority::High));
        let plain = evaluate_hints(&v, &message(&v), TODAY);
        let tags: Vec<&str> = plain.tags.iter().map(TagId::as_str).collect();
        assert_eq!(tags, ["planned_ahead"]);
        assert_eq!(plain.suggest, Some(SuggestedPriority::Normal));
        // 14 days away exactly meets it; 13 does not.
        let soon = |date: &str| {
            let m = check_message(
                &v,
                &message_with(|m| {
                    m.insert("date".into(), json!(date));
                }),
            )
            .unwrap();
            evaluate_hints(&v, &m, TODAY).tags.len()
        };
        assert_eq!(soon("2027-01-15"), 1);
        assert_eq!(soon("2027-01-14"), 0);
    }

    #[test]
    fn given_a_money_hint_in_another_currency_when_evaluated_then_it_is_not_met() {
        let v = vocabulary();
        let mut j = every_hint_json();
        j["ticket_price.currency"] = json!("GBP");
        let m = check_message(&v, &j.to_string()).unwrap();
        let r = evaluate_hints(&v, &m, TODAY);
        assert!(!r.tags.iter().any(|t| t.as_str() == "low_cost"));
    }

    #[test]
    fn given_a_money_from_at_least_hint_when_evaluated_then_it_is_met_only_in_its_currency() {
        let v = check_vocabulary(&vocabulary_with(|v| {
            v["categories"][0]["hints"].as_array_mut().unwrap().push(
                json!({"field": "ticket_price", "when": "money_from_at_least",
                             "value": 15, "currency": "EUR", "tag": "curious"}),
            );
        }))
        .unwrap();
        let with = |from: i64, currency: &str| {
            let mut j = every_hint_json();
            j["ticket_price.from"] = json!(from);
            j["ticket_price.to"] = json!(40);
            j["ticket_price.currency"] = json!(currency);
            let m = check_message(&v, &j.to_string()).unwrap();
            evaluate_hints(&v, &m, TODAY)
                .tags
                .iter()
                .any(|t| t.as_str() == "curious")
        };
        assert!(with(15, "EUR"));
        assert!(with(30, "EUR"));
        assert!(!with(14, "EUR"));
        assert!(!with(15, "GBP"));
        assert!(!with(30, "USD"));
    }

    #[test]
    fn given_a_message_when_its_hints_are_evaluated_then_only_its_own_categorys_hints_apply() {
        let v = vocabulary();
        let research = check_message(
            &v,
            &json!({"category": "collaboration", "request": "Let us write", "name": "Ada Example",
                    "topics": ["research"]})
            .to_string(),
        )
        .unwrap();
        let r = evaluate_hints(&v, &research, TODAY);
        assert_eq!(
            r.tags.iter().map(TagId::as_str).collect::<Vec<_>>(),
            ["fits"]
        );
        assert_eq!(r.suggest, Some(SuggestedPriority::High));
        let speaking = check_message(&v, &every_hint_json().to_string()).unwrap();
        let r = evaluate_hints(&v, &speaking, TODAY);
        assert!(!r.tags.iter().any(|t| t.as_str() == "fits"), "{r:?}");
        assert!(
            r.tags.iter().any(|t| t.as_str() == "large_audience"),
            "{r:?}"
        );
        // A Vocabulary without the Message's Category applies no hints.
        let without = check_vocabulary(&vocabulary_with(|v| {
            v["categories"].as_array_mut().unwrap().remove(1);
        }))
        .unwrap();
        assert_eq!(
            evaluate_hints(&without, &research, TODAY),
            HintResult::default()
        );
    }

    #[test]
    fn given_the_model_picks_another_category_or_none_when_decided_then_the_visitors_chosen_categorys_hints_apply()
     {
        let v = vocabulary();
        let m = check_message(&v, &every_hint_json().to_string()).unwrap();
        let hints = evaluate_hints(&v, &m, TODAY);
        let other = check_suggestion(&v, &suggestion_json("question", &["curious"], "low", false));
        let d = decide(&other, &hints, verified(Standing::Recognised));
        assert_eq!(d.priority(), Priority::High);
        assert_eq!(d.category().as_str(), "speaking");
        assert_eq!(d.model_category().map(CategoryId::as_str), Some("question"));
        assert!(d.tags().iter().any(|t| t.as_str() == "curious"));
        assert!(d.tags().iter().any(|t| t.as_str() == "large_audience"));
        let untriaged = decide(&Triage::not_run(), &hints, verified(Standing::Recognised));
        assert_eq!(untriaged.priority(), Priority::High);
        assert_eq!(untriaged.model_category(), None);
        let same = decide(
            &suggested(&v, "low", false),
            &hints,
            verified(Standing::Recognised),
        );
        assert_eq!(same.model_category(), None);
    }

    #[test]
    fn given_a_complete_message_when_checked_then_fields_are_trimmed_text_is_kept_exactly_and_the_duplicate_key_is_normalised()
     {
        let v = vocabulary();
        let m = check_message(
            &v,
            &message_with(|m| {
                m.insert("request".into(), json!("  Would  you\n give A TALK?  "));
                m.insert("name".into(), json!("  Ada Example "));
            }),
        )
        .unwrap();
        assert_eq!(m.request().as_str(), "Would  you\n give A TALK?");
        assert_eq!(m.name().stated().as_str(), "Ada Example");
        assert_eq!(
            normalised_text(m.request().as_str()),
            "would you give a talk?"
        );
        let n = check_message(
            &v,
            &message_with(|m| {
                m.insert("request".into(), json!("would you give a talk?"));
            }),
        )
        .unwrap();
        let s = Sender::Verified(subject("s"));
        assert_eq!(duplicate_key(&s, &m), duplicate_key(&s, &n));
        assert_ne!(
            duplicate_key(&s, &m),
            duplicate_key(&Sender::Verified(subject("t")), &m)
        );
        assert_eq!(duplicate_key(&s, &m).as_str().len(), 64);
        let blank = check_message(
            &v,
            &message_with(|m| {
                m.insert("request".into(), json!("   "));
            }),
        );
        refused_with(blank, "$.request", Rule::Empty);
    }

    #[test]
    fn given_the_same_text_from_two_chat_sessions_when_checked_then_their_duplicate_keys_differ() {
        let v = vocabulary();
        let m = message(&v);
        assert_ne!(
            duplicate_key(&Sender::Chat(chat("a")), &m),
            duplicate_key(&Sender::Chat(chat("b")), &m)
        );
        assert_eq!(
            duplicate_key(&Sender::Chat(chat("a")), &m),
            duplicate_key(&Sender::Chat(chat("a")), &m)
        );
    }

    #[test]
    fn stated_name_organisation_and_role_are_typed_and_shown_as_stated() {
        let v = vocabulary();
        let m = message(&v);
        let name: &Stated<ShortText> = m.name();
        assert_eq!(name.stated().as_str(), "Ada Example");
        assert_eq!(
            m.organisation().unwrap().stated().as_str(),
            "Example Meetup"
        );
        assert_eq!(m.role().unwrap().stated().as_str(), "Organiser");
        let shown = serde_json::to_value(&m).unwrap();
        assert_eq!(shown["name"], json!({"stated": "Ada Example"}));
        assert_eq!(shown["organisation"], json!({"stated": "Example Meetup"}));
        assert_eq!(shown["role"], json!({"stated": "Organiser"}));
    }

    #[test]
    fn given_a_triage_suggestion_outside_the_vocabulary_or_its_limits_when_checked_then_the_message_is_untriaged()
     {
        let v = vocabulary();
        let ok = check_suggestion(
            &v,
            &suggestion_json("speaking", &["fits", "remote"], "high", false),
        );
        let Triage::Suggested { suggestion } = &ok else {
            panic!("{ok:?}")
        };
        assert_eq!(suggestion.priority(), SuggestedPriority::High);
        let tags: Vec<&str> = suggestion.tags().iter().map(TagId::as_str).collect();
        assert_eq!(tags, ["fits", "remote"]);
        let too_many: Vec<&str> = [
            "fits",
            "remote",
            "curious",
            "recorded",
            "low_cost",
            "planned_ahead",
            "large_audience",
            "fits",
            "remote",
        ]
        .to_vec();
        let cases = vec![
            (
                "category",
                suggestion_json("billing", &[], "high", false),
                "$.category",
            ),
            (
                "tag",
                suggestion_json("speaking", &["vip"], "high", false),
                "$.tags[0]",
            ),
            (
                "priority",
                suggestion_json("speaking", &[], "critical", false),
                "$.priority",
            ),
            (
                "too many tags",
                suggestion_json("speaking", &too_many, "high", false),
                "$.tags",
            ),
            (
                "unknown field",
                json!({"category": "speaking", "tags": [], "priority": "high", "spam": false,
                                     "summary": "ok", "notify": "now"})
                .to_string(),
                "$.notify",
            ),
            (
                "summary",
                json!({"category": "speaking", "tags": [], "priority": "high", "spam": false,
                               "summary": "s".repeat(MAX_SUMMARY_CHARS + 1)})
                .to_string(),
                "$.summary",
            ),
            ("not json", "Sure! Here is the JSON:".to_owned(), "$"),
        ];
        for (what, json, path) in cases {
            let t = check_suggestion(&v, &json);
            let Triage::Untriaged { why, problems } = &t else {
                panic!("{what}: {t:?}")
            };
            assert_eq!(*why, UntriagedWhy::SchemaMiss, "{what}");
            assert!(
                problems.iter().any(|p| p.path == path),
                "{what}: {problems:?}"
            );
        }
    }

    #[test]
    fn given_a_suggestion_or_none_and_the_facts_when_decided_then_the_one_rule_applies_in_order_with_reasons()
     {
        let v = vocabulary();
        // 1. base: the suggestion's Priority.
        let d = decide(
            &suggested(&v, "low", false),
            &hint(None),
            verified(Standing::Known),
        );
        assert_eq!(d.priority(), Priority::Low);
        assert!(d.reasons().is_empty(), "{:?}", d.reasons());
        // 1. base: Normal when Untriaged.
        let d = decide(&Triage::not_run(), &hint(None), verified(Standing::Known));
        assert_eq!(d.priority(), Priority::Normal);
        assert_eq!(
            d.reasons(),
            vec![Reason::Untriaged {
                why: UntriagedWhy::NotRun
            }]
        );
        // 2. raised to the highest met hint.
        let d = decide(
            &suggested(&v, "low", false),
            &hint(Some(SuggestedPriority::High)),
            verified(Standing::Known),
        );
        assert_eq!(d.priority(), Priority::High);
        assert_eq!(
            d.reasons(),
            vec![Reason::RaisedByFitHint { to: Priority::High }]
        );
        // A lower hint never lowers.
        let d = decide(
            &suggested(&v, "high", false),
            &hint(Some(SuggestedPriority::Low)),
            verified(Standing::Known),
        );
        assert_eq!(d.priority(), Priority::High);
        // 3. lowered to the cap, and the reason names the cap.
        let d = decide(
            &suggested(&v, "low", false),
            &hint(Some(SuggestedPriority::Urgent)),
            verified(Standing::Recognised),
        );
        assert_eq!(d.priority(), Priority::High);
        assert_eq!(
            d.reasons(),
            vec![
                Reason::RaisedByFitHint {
                    to: Priority::Urgent
                },
                Reason::Capped {
                    cap: Cap {
                        priority: Priority::High,
                        by: CapBy::RecognisedSender
                    }
                }
            ]
        );
        // 4. spam flag.
        let d = decide(
            &suggested(&v, "urgent", true),
            &hint(None),
            verified(Standing::Known),
        );
        assert_eq!(d.priority(), Priority::Spam);
        assert_eq!(d.reasons(), vec![Reason::SpamFlag]);
        // 5. Blocked.
        let d = decide(
            &suggested(&v, "low", false),
            &hint(None),
            verified(Standing::Blocked),
        );
        assert_eq!(d.priority(), Priority::Spam);
        assert_eq!(
            d.reasons(),
            vec![Reason::Capped {
                cap: Cap {
                    priority: Priority::Spam,
                    by: CapBy::BlockedSender
                }
            }]
        );
        // Tags: the suggestion's and the hints'.
        let d = decide(
            &suggested(&v, "low", false),
            &HintResult {
                tags: vec![TagId::try_from("remote").unwrap()],
                suggest: None,
            },
            verified(Standing::Known),
        );
        let tags: Vec<&str> = d.tags().iter().map(TagId::as_str).collect();
        assert_eq!(tags, ["fits", "remote"]);
    }

    #[test]
    fn the_default_caps_hold_and_the_first_time_cap_may_be_raised_to_high_never_urgent() {
        let normal = PolicyConfig::default();
        let cap = |facts, config: &PolicyConfig| priority_cap(facts, config).priority;
        assert_eq!(cap(verified(Standing::Known), &normal), Priority::Urgent);
        assert_eq!(cap(verified(Standing::Recognised), &normal), Priority::High);
        assert_eq!(
            cap(verified(Standing::FirstTime), &normal),
            Priority::Normal
        );
        assert_eq!(cap(Facts::Chat, &normal), Priority::Normal);
        assert_eq!(cap(verified(Standing::Blocked), &normal), Priority::Spam);
        let high = high_config();
        assert_eq!(cap(verified(Standing::FirstTime), &high), Priority::High);
        assert_eq!(cap(Facts::Chat, &high), Priority::Normal);
        assert_eq!(cap(verified(Standing::Blocked), &high), Priority::Spam);
        assert_eq!(
            check_policy_config(r#"{"first_time_cap":"normal"}"#),
            Ok(normal)
        );
        refused_with(
            check_policy_config(r#"{"first_time_cap":"urgent"}"#),
            "$.first_time_cap",
            Rule::WrongType,
        );
        refused_with(
            check_policy_config(r#"{"first_time_cap":"high","chat_cap":"high"}"#),
            "$.chat_cap",
            Rule::UnknownField,
        );
    }

    #[test]
    fn given_a_confirmed_message_when_its_cap_is_decided_then_confirmation_changes_nothing() {
        let v = vocabulary();
        let mut reply = message_json();
        reply.as_object_mut().unwrap().remove("category");
        let confirmed = check_elicited_reply(&v, &chosen(), &reply.to_string()).unwrap();
        let direct = message(&v);
        assert_eq!(confirmed, direct);
        for standing in [
            Standing::FirstTime,
            Standing::Recognised,
            Standing::Known,
            Standing::Blocked,
        ] {
            let triage = suggested(&v, "urgent", false);
            let a = decide(
                &triage,
                &evaluate_hints(&v, &confirmed, TODAY),
                verified(standing),
            );
            let b = decide(
                &triage,
                &evaluate_hints(&v, &direct, TODAY),
                verified(standing),
            );
            assert_eq!(a, b);
            assert_eq!(
                priority_cap(verified(standing), &PolicyConfig::default()),
                a.cap()
            );
        }
    }

    #[test]
    fn given_a_category_default_suggestion_above_the_senders_cap_when_decided_then_the_priority_is_still_at_most_the_cap()
     {
        let v = vocabulary();
        let collab = v.category("collaboration").unwrap();
        assert_eq!(collab.default_suggestion(), SuggestedPriority::Urgent);
        let d = decide_priority(
            &Triage::not_run(),
            &HintResult::default(),
            verified(Standing::FirstTime),
            &PolicyConfig::default(),
            collab.id(),
        );
        assert_eq!(d.priority(), Priority::Normal);
    }

    #[test]
    fn given_the_spam_flag_when_decided_then_it_can_lower_to_spam_and_never_raise() {
        let v = vocabulary();
        for p in ["low", "normal", "high", "urgent"] {
            for standing in [
                Standing::FirstTime,
                Standing::Recognised,
                Standing::Known,
                Standing::Blocked,
            ] {
                let without = decide(&suggested(&v, p, false), &hint(None), verified(standing));
                let with = decide(&suggested(&v, p, true), &hint(None), verified(standing));
                assert_eq!(with.priority(), Priority::Spam);
                assert!(with.priority() <= without.priority());
            }
        }
    }

    #[test]
    fn given_an_untriaged_message_when_decided_then_it_is_normal_raised_by_any_met_hint_at_most_the_cap()
     {
        let none = Triage::not_run();
        assert_eq!(
            decide(&none, &hint(None), verified(Standing::Known)).priority(),
            Priority::Normal
        );
        assert_eq!(
            decide(
                &none,
                &hint(Some(SuggestedPriority::Low)),
                verified(Standing::Known)
            )
            .priority(),
            Priority::Normal
        );
        assert_eq!(
            decide(
                &none,
                &hint(Some(SuggestedPriority::High)),
                verified(Standing::Recognised)
            )
            .priority(),
            Priority::High
        );
        assert_eq!(
            decide(
                &none,
                &hint(Some(SuggestedPriority::Urgent)),
                verified(Standing::Recognised)
            )
            .priority(),
            Priority::High
        );
        assert_eq!(
            decide(
                &none,
                &hint(Some(SuggestedPriority::High)),
                verified(Standing::FirstTime)
            )
            .priority(),
            Priority::Normal
        );
        assert_eq!(
            decide(&none, &hint(Some(SuggestedPriority::High)), Facts::Chat).priority(),
            Priority::Normal
        );
    }

    #[test]
    fn given_a_priority_the_time_the_digest_minute_the_prior_record_and_the_flood_state_when_planned_then_each_priority_gets_its_pace()
     {
        let c = notify_config();
        let calm = FloodState::default();
        let fresh = NotifyState::default();
        let next_digest = Minute((20_819 + 1) * 1_440 + 480);
        let plan = |p| plan_notification(p, NOW, &calm, &fresh, &c);
        assert_eq!(plan(Priority::Urgent).kind, PlanKind::Immediate);
        assert_eq!(plan(Priority::High).kind, PlanKind::Immediate);
        assert_eq!(
            plan(Priority::Normal).kind,
            PlanKind::Digest { at: next_digest }
        );
        assert_eq!(plan(Priority::Normal).reason, PlanReason::Normal);
        assert_eq!(plan(Priority::Low).kind, PlanKind::InboxOnly);
        assert_eq!(plan(Priority::Spam).kind, PlanKind::Nothing);
        // Before the Digest minute: today's Digest. At it: this one.
        let early = Minute(20_819 * 1_440 + 100);
        assert_eq!(
            plan_notification(Priority::Normal, early, &calm, &fresh, &c).kind,
            PlanKind::Digest {
                at: Minute(20_819 * 1_440 + 480)
            }
        );
        let on_time = Minute(20_819 * 1_440 + 480);
        assert_eq!(
            plan_notification(Priority::Normal, on_time, &calm, &fresh, &c).kind,
            PlanKind::Digest { at: on_time }
        );
        // Already notified: nothing, whatever the Priority.
        let done = NotifyState {
            already: Some(Planned::Immediate),
            urgent_sent_today: 0,
        };
        for p in Priority::ALL {
            let plan = plan_notification(p, NOW, &calm, &done, &c);
            assert_eq!(plan.kind, PlanKind::Nothing);
            assert_eq!(plan.reason, PlanReason::AlreadyNotified);
        }
        // Flood mode only moves an immediate email into the Digest.
        let flood = FloodState {
            on: true,
            alert_sent: true,
        };
        let urgent = plan_notification(Priority::Urgent, NOW, &flood, &fresh, &c);
        assert_eq!(urgent.kind, PlanKind::Digest { at: next_digest });
        assert_eq!(urgent.reason, PlanReason::FloodMode);
        assert_eq!(
            plan_notification(Priority::Normal, NOW, &flood, &fresh, &c).reason,
            PlanReason::Normal
        );
        assert_eq!(plan(Priority::High).planned(), Some(Planned::Immediate));
        assert_eq!(plan(Priority::Low).planned(), None);
    }

    #[test]
    fn given_arrivals_over_the_flood_threshold_when_planned_then_flood_mode_is_on_with_one_alert_until_below_the_release_threshold()
     {
        let c = notify_config();
        let s = FloodState::default();
        let step = flood_step(s, 5, &c);
        assert!(!step.state.on, "at the threshold is not above it");
        let step = flood_step(s, 6, &c);
        assert!(step.state.on);
        assert_eq!(step.alert, Some(FloodAlert));
        let again = flood_step(step.state, 9, &c);
        assert!(again.state.on);
        assert_eq!(again.alert, None);
        let holding = flood_step(again.state, 2, &c);
        assert!(holding.state.on, "at the release threshold it holds");
        let off = flood_step(holding.state, 1, &c);
        assert_eq!(off.state, FloodState::default());
        assert_eq!(off.alert, None);
        let second = flood_step(off.state, 7, &c);
        assert_eq!(
            second.alert,
            Some(FloodAlert),
            "a new flood gets its own alert"
        );
    }

    #[test]
    fn given_the_urgent_daily_cap_reached_when_another_urgent_arrives_then_it_joins_the_digest_and_high_is_never_demoted()
     {
        let c = notify_config();
        let calm = FloodState::default();
        let at_cap = NotifyState {
            already: None,
            urgent_sent_today: 2,
        };
        let urgent = plan_notification(Priority::Urgent, NOW, &calm, &at_cap, &c);
        assert!(matches!(urgent.kind, PlanKind::Digest { .. }));
        assert_eq!(urgent.reason, PlanReason::UrgentDailyCap);
        let high = plan_notification(Priority::High, NOW, &calm, &at_cap, &c);
        assert_eq!(high.kind, PlanKind::Immediate);
        let below = NotifyState {
            already: None,
            urgent_sent_today: 1,
        };
        assert_eq!(
            plan_notification(Priority::Urgent, NOW, &calm, &below, &c).kind,
            PlanKind::Immediate
        );
        let zero = check_notify_config(
            &json!({"flood_on": 5, "flood_off": 2, "urgent_daily_cap": 0, "digest_minute": 480})
                .to_string(),
        )
        .unwrap();
        let first = plan_notification(Priority::Urgent, NOW, &calm, &NotifyState::default(), &zero);
        assert_eq!(first.reason, PlanReason::UrgentDailyCap);
    }

    #[test]
    fn given_a_messages_state_and_dates_when_the_retention_schedule_runs_then_it_keeps_or_deletes()
    {
        let arrived = Day(20_000);
        assert_eq!(
            retention(false, arrived, None, Day(20_365)),
            Retention::Keep
        );
        assert_eq!(
            retention(false, arrived, None, Day(20_366)),
            Retention::Delete
        );
        assert_eq!(
            retention(false, arrived, Some(Day(20_010)), Day(20_190)),
            Retention::Keep
        );
        assert_eq!(
            retention(false, arrived, Some(Day(20_010)), Day(20_191)),
            Retention::Delete
        );
        assert_eq!(retention(true, arrived, None, Day(20_030)), Retention::Keep);
        assert_eq!(
            retention(true, arrived, None, Day(20_031)),
            Retention::Delete
        );
        // Spam wins over handled.
        assert_eq!(
            retention(true, arrived, Some(Day(20_010)), Day(20_031)),
            Retention::Delete
        );
        // A clock behind the arrival keeps it.
        assert_eq!(retention(true, arrived, None, Day(19_000)), Retention::Keep);
        assert_eq!(
            (HANDLED_KEEP_DAYS, UNHANDLED_KEEP_DAYS, SPAM_KEEP_DAYS),
            (Days(180), Days(365), Days(30))
        );
    }

    #[test]
    fn given_a_vocabulary_document_when_checked_then_it_needs_one_to_the_limit_of_categories_unique_lower_case_ids_labels_and_a_default()
     {
        let v = vocabulary();
        assert_eq!(v.categories().len(), 3);
        assert_eq!(v.tags().len(), 7);
        refused_with(
            check_vocabulary(&vocabulary_with(|v| v["categories"] = json!([]))),
            "$.categories",
            Rule::Empty,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][1]["id"] = json!("speaking")
            })),
            "$.categories[1].id",
            Rule::DuplicateId,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][1]["id"] = json!("Collaboration")
            })),
            "$.categories[1].id",
            Rule::InvalidId,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][1]["label"] = json!("c".repeat(MAX_LABEL_CHARS + 1))
            })),
            "$.categories[1].label",
            Rule::TooLong,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["categories"][1]
                    .as_object_mut()
                    .unwrap()
                    .remove("default_suggestion");
            })),
            "$.categories[1].default_suggestion",
            Rule::MissingField,
        );
        refused_with(
            check_vocabulary(&vocabulary_with(|v| {
                v["tags"][1]["id"] = json!("large_audience")
            })),
            "$.tags[1].id",
            Rule::DuplicateId,
        );
        // Every problem, each with its path.
        let e = check_vocabulary(&vocabulary_with(|v| {
            v["categories"][0]["label"] = json!("");
            v["categories"][2]["closing"] = json!("x".repeat(MAX_CLOSING_CHARS + 1));
        }))
        .unwrap_err();
        assert!(has(&e, "$.categories[0].label", Rule::Empty), "{e:?}");
        assert!(has(&e, "$.categories[2].closing", Rule::TooLong), "{e:?}");
    }

    #[test]
    fn given_a_message_accepted_through_elicitation_possibly_edited_when_checked_then_it_goes_through_check_message_again()
     {
        let v = vocabulary();
        let mut edited = message_json();
        let obj = edited.as_object_mut().unwrap();
        obj.remove("category");
        obj.insert("audience".into(), json!(80));
        obj.insert("request".into(), json!("Edited by the person"));
        let m = check_elicited_reply(&v, &chosen(), &edited.to_string()).unwrap();
        assert_eq!(m.request().as_str(), "Edited by the person");
        let mut direct = edited.clone();
        direct["category"] = json!("speaking");
        assert_eq!(m, check_message(&v, &direct.to_string()).unwrap());
        let mut bad = edited.clone();
        bad["audience"] = json!(0);
        let mut bad_direct = bad.clone();
        bad_direct["category"] = json!("speaking");
        assert_eq!(
            check_elicited_reply(&v, &chosen(), &bad.to_string()).unwrap_err(),
            check_message(&v, &bad_direct.to_string()).unwrap_err()
        );
    }

    #[test]
    fn given_a_request_state_when_issued_and_checked_then_it_binds_sender_category_form_message_nonce_and_expiry()
     {
        let v = vocabulary();
        let m = message(&v);
        let s = Sender::Verified(subject("s"));
        let claim = claim_for(&v, s.clone(), &m, 4);
        let bytes = claim.to_bytes();
        let expected = expected_for(&v, s.clone(), &m);
        assert_eq!(
            check_claim(&bytes, &expected, NOW, Minutes(30), false),
            Ok(claim.clone())
        );
        let other_message = check_message(
            &v,
            &message_with(|m| {
                m.insert("request".into(), json!("Something else"));
            }),
        )
        .unwrap();
        let cases = vec![
            (
                Expected {
                    sender: Sender::Verified(subject("t")),
                    ..expected.clone()
                },
                ClaimRefusal::OtherSender,
            ),
            (
                Expected {
                    sender: Sender::Chat(chat("s")),
                    ..expected.clone()
                },
                ClaimRefusal::OtherSender,
            ),
            (
                Expected {
                    category: CategoryId::try_from("question").unwrap(),
                    ..expected.clone()
                },
                ClaimRefusal::OtherCategory,
            ),
            (
                Expected {
                    message_hash: other_message.hash(),
                    ..expected.clone()
                },
                ClaimRefusal::OtherMessage,
            ),
        ];
        for (e, refusal) in cases {
            assert_eq!(
                check_claim(&bytes, &e, NOW, Minutes(30), false),
                Err(refusal)
            );
        }
        assert_eq!(
            check_claim(&bytes, &expected, Minute(NOW.0 + 11), Minutes(30), false),
            Err(ClaimRefusal::Expired)
        );
        assert_eq!(
            check_claim(&bytes, &expected, Minute(NOW.0 + 10), Minutes(30), false),
            Ok(claim.clone())
        );
        assert_eq!(
            check_claim(&bytes, &expected, Minute(NOW.0 - 6), Minutes(30), false),
            Err(ClaimRefusal::IssuedInFuture)
        );
        assert_eq!(
            check_claim(&bytes, &expected, NOW, Minutes(14), false),
            Err(ClaimRefusal::LifetimeTooLong)
        );
        assert_eq!(
            check_claim(&bytes, &expected, NOW, Minutes(15), false),
            Ok(claim.clone())
        );
        assert_eq!(
            check_claim(b"{}", &expected, NOW, Minutes(30), false),
            Err(ClaimRefusal::Malformed)
        );
        let mut tampered = bytes.clone();
        tampered.push(b' ');
        tampered.insert(0, b'[');
        assert_eq!(
            check_claim(&tampered, &expected, NOW, Minutes(30), false),
            Err(ClaimRefusal::Malformed)
        );
    }

    #[test]
    fn given_a_configured_claim_lifetime_above_one_day_when_checked_then_the_one_day_ceiling_holds()
    {
        let v = vocabulary();
        let m = message(&v);
        let s = Sender::Verified(subject("s"));
        let expected = expected_for(&v, s.clone(), &m);
        let issued = Minute(NOW.0 - 5);
        let lasting = |minutes: u64| ConfirmClaim {
            issued,
            expires: Minute(issued.0 + minutes),
            ..claim_for(&v, s.clone(), &m, 7)
        };
        assert_eq!(MAX_CLAIM_LIFETIME, Minutes(MINUTES_PER_DAY));
        for configured in [
            Minutes(MINUTES_PER_DAY + 1),
            Minutes(10_000),
            Minutes(u64::MAX),
        ] {
            let day = lasting(MINUTES_PER_DAY);
            assert_eq!(
                check_claim(&day.to_bytes(), &expected, NOW, configured, false),
                Ok(day)
            );
            assert_eq!(
                check_claim(
                    &lasting(MINUTES_PER_DAY + 1).to_bytes(),
                    &expected,
                    NOW,
                    configured,
                    false
                ),
                Err(ClaimRefusal::LifetimeTooLong)
            );
        }
    }

    #[test]
    fn given_original_arguments_retried_with_keys_reordered_when_hashed_then_they_still_match_and_changed_ones_do_not()
     {
        let v = vocabulary();
        let original = message(&v);
        let mut pairs: Vec<(String, Value)> = message_json()
            .as_object()
            .unwrap()
            .clone()
            .into_iter()
            .collect();
        pairs.reverse();
        let reordered = format!(
            "{{ {} }}",
            pairs
                .iter()
                .map(|(k, v)| format!("{:?} :  {}", k, v))
                .collect::<Vec<_>>()
                .join(" ,\n ")
        );
        let retried = check_message(&v, &reordered).unwrap();
        assert_eq!(retried.hash(), original.hash());
        assert_eq!(original.hash().as_str().len(), 64);
        let changed = check_message(
            &v,
            &message_with(|m| {
                m.insert("audience".into(), json!(121));
            }),
        )
        .unwrap();
        assert_ne!(changed.hash(), original.hash());
        let s = Sender::Verified(subject("s"));
        let claim = claim_for(&v, s.clone(), &original, 6);
        assert_eq!(
            check_claim(
                &claim.to_bytes(),
                &expected_for(&v, s.clone(), &retried),
                NOW,
                Minutes(30),
                false
            ),
            Ok(claim.clone())
        );
        assert_eq!(
            check_claim(
                &claim.to_bytes(),
                &expected_for(&v, s, &changed),
                NOW,
                Minutes(30),
                false
            ),
            Err(ClaimRefusal::OtherMessage)
        );
    }

    #[test]
    fn given_text_for_an_email_when_rendered_for_the_owner_then_links_and_addresses_are_defanged_controls_removed_and_length_capped()
     {
        assert_eq!(
            defang("see https://example.com/x now", 100, false),
            "see hxxps[:]//example[.]com/x now"
        );
        assert_eq!(
            defang("mail ada@example.org", 100, false),
            "mail ada[at]example[.]org"
        );
        assert_eq!(
            defang("visit example.com today", 100, false),
            "visit example[.]com today"
        );
        assert_eq!(defang("a\u{0007}b\u{202E}c\nd", 100, false), "abcd");
        assert_eq!(defang("a\nb", 100, true), "a\nb");
        assert_eq!(defang("e.g. 3.5 items", 100, false), "e.g. 3.5 items");
        assert_eq!(defang(&"x".repeat(50), 10, false).chars().count(), 10);
        let v = vocabulary();
        let m = check_message(
            &v,
            &message_with(|m| {
                m.insert(
                    "request".into(),
                    json!(format!("Hi see https://example.com {}", "y".repeat(3_900))),
                );
                m.insert(
                    "event_page".into(),
                    json!("https://meetup.example.com/sorting"),
                );
            }),
        )
        .unwrap();
        let triage = Triage::not_run();
        let d = decide(&triage, &hint(None), Facts::Chat);
        let reference = MessageRef::from_random([2; 8]);
        let email = render_owner_email(&EmailInput {
            vocabulary: &v,
            message: &m,
            reference: &reference,
            decision: &d,
            triage: &triage,
            confirmation: Confirmation::Confirmed,
        });
        assert_eq!(email.subject, "New Normal Message: Speaking at an event");
        assert!(email.body.chars().count() <= MAX_EMAIL_BODY_CHARS);
        assert!(!email.body.contains("https://"), "{}", email.body);
        assert!(!email.body.contains('\u{0007}'));
        assert!(email.body.contains(reference.as_str()));
        assert!(
            email.body.contains("Name (stated): Ada Example"),
            "{}",
            email.body
        );
        assert!(
            email.body.contains("Organisation (stated): Example Meetup"),
            "{}",
            email.body
        );
        assert!(
            email
                .body
                .contains("Reply contact (unverified): ada[at]example[.]org"),
            "{}",
            email.body
        );
        assert!(
            email
                .body
                .contains("Event page: hxxps[:]//meetup[.]example[.]com/sorting"),
            "{}",
            email.body
        );
        assert!(
            email.body.contains("Sender: chat visitor (unverified)"),
            "{}",
            email.body
        );
        assert!(email.body.contains("Untriaged"), "{}", email.body);
        assert!(
            !email.body.contains(&"y".repeat(MAX_EMAIL_REQUEST_CHARS)),
            "request start only"
        );
    }

    #[test]
    fn every_threshold_cap_and_window_is_config_and_the_config_is_checked() {
        refused_with(
            check_notify_config(&json!({"flood_on": 5, "flood_off": 6, "urgent_daily_cap": 2, "digest_minute": 480}).to_string()),
            "$.flood_off",
            Rule::ReleaseAboveFlood,
        );
        refused_with(
            check_notify_config(&json!({"flood_on": 5, "flood_off": 2, "urgent_daily_cap": 2, "digest_minute": 1440}).to_string()),
            "$.digest_minute",
            Rule::OutOfRange,
        );
        refused_with(
            check_notify_config(
                &json!({"flood_on": 5, "flood_off": 2, "urgent_daily_cap": 2}).to_string(),
            ),
            "$.digest_minute",
            Rule::MissingField,
        );
        assert!(
            check_notify_config(
                &json!({"flood_on": 5, "flood_off": 5, "urgent_daily_cap": 2, "digest_minute": 0})
                    .to_string()
            )
            .is_ok()
        );
        // Two configs, two behaviours: nothing is a constant in code.
        let loose = check_notify_config(
            &json!({"flood_on": 50, "flood_off": 20, "urgent_daily_cap": 9, "digest_minute": 1000})
                .to_string(),
        )
        .unwrap();
        assert!(!flood_step(FloodState::default(), 6, &loose).state.on);
        assert!(
            flood_step(FloodState::default(), 6, &notify_config())
                .state
                .on
        );
        let busy = NotifyState {
            already: None,
            urgent_sent_today: 2,
        };
        assert_eq!(
            plan_notification(Priority::Urgent, NOW, &FloodState::default(), &busy, &loose).kind,
            PlanKind::Immediate
        );
        assert_eq!(
            plan_notification(
                Priority::Normal,
                NOW,
                &FloodState::default(),
                &NotifyState::default(),
                &loose
            )
            .kind,
            PlanKind::Digest {
                at: Minute(20_819 * 1_440 + 1000)
            }
        );
    }

    #[test]
    fn given_a_category_and_a_message_ref_when_the_acknowledgement_is_built_then_it_depends_on_nothing_else()
     {
        let v = vocabulary();
        let reference = MessageRef::from_random([0xAB; 8]);
        let ack = acknowledgement(speaking(&v), &reference);
        assert_eq!(ack.reference, reference);
        assert_eq!(ack.delivered, DELIVERED);
        assert_eq!(
            ack.closing.as_str(),
            "Thanks. If it fits, Sam will be in touch."
        );
        let q = acknowledgement(v.category("question").unwrap(), &reference);
        assert_eq!(q.closing.as_str(), "Thanks for asking.");
        assert!(!DELIVERED.is_empty());
    }

    #[test]
    fn message_refs_are_an_prefix_and_13_crockford_characters_from_8_bytes() {
        let r = MessageRef::from_random([0; 8]);
        assert_eq!(r.as_str(), "AN-0000000000000");
        let r = MessageRef::from_random([0xFF; 8]);
        assert_eq!(r.as_str(), "AN-FZZZZZZZZZZZZ");
        assert_eq!(MessageRef::try_from(r.as_str()).unwrap(), r);
        assert!(MessageRef::try_from("AN-GZZZZZZZZZZZZ").is_err());
        assert!(MessageRef::try_from("AN-0000000000O00").is_err());
    }

    #[test]
    fn public_views_hold_no_fit_hints_and_no_default_suggestion() {
        let v = vocabulary();
        let shown = serde_json::to_value(public_form(speaking(&v))).unwrap();
        assert!(shown.get("hints").is_none());
        assert!(shown.get("default_suggestion").is_none());
        assert_eq!(shown["fields"].as_array().unwrap().len(), 7);
        assert_eq!(
            shown["revision"],
            json!(speaking(&v).form().revision().as_str())
        );
    }
}

#[cfg(test)]
mod properties {
    use super::support::*;
    use proptest::prelude::*;

    fn any_facts() -> impl Strategy<Value = Facts> {
        prop_oneof![
            Just(Facts::Chat),
            Just(verified(Standing::FirstTime)),
            Just(verified(Standing::Recognised)),
            Just(verified(Standing::Known)),
            Just(verified(Standing::Blocked)),
        ]
    }

    fn any_suggested() -> impl Strategy<Value = Option<SuggestedPriority>> {
        prop::option::of(prop::sample::select(SuggestedPriority::ALL.to_vec()))
    }

    fn any_triage_json() -> impl Strategy<Value = String> {
        (
            prop::sample::select(vec!["speaking", "collaboration", "question", "billing"]),
            prop::sample::select(vec!["spam", "low", "normal", "high", "urgent", "critical"]),
            any::<bool>(),
            prop::collection::vec(prop::sample::select(vec!["fits", "remote", "vip"]), 0..3),
        )
            .prop_map(|(c, p, spam, tags)| {
                let mut tags = tags;
                tags.sort();
                tags.dedup();
                suggestion_json(c, &tags, p, spam)
            })
    }

    fn any_config() -> impl Strategy<Value = PolicyConfig> {
        prop_oneof![Just(PolicyConfig::default()), Just(high_config())]
    }

    #[derive(Debug, Clone)]
    enum Event {
        Arrive { priority: Priority, retries: u8 },
        Window(u32),
    }

    fn any_event() -> impl Strategy<Value = Event> {
        prop_oneof![
            (prop::sample::select(Priority::ALL.to_vec()), 0u8..4)
                .prop_map(|(priority, retries)| Event::Arrive { priority, retries }),
            (0u32..20).prop_map(Event::Window),
        ]
    }

    proptest! {
        #[test]
        fn the_priority_in_effect_never_exceeds_the_cap(
            json in any_triage_json(),
            hint_level in any_suggested(),
            facts in any_facts(),
            config in any_config(),
        ) {
            let v = vocabulary();
            let triage = check_suggestion(&v, &json);
            let d = decide_priority(&triage, &hint(hint_level), facts, &config, &chosen());
            let cap = priority_cap(facts, &config);
            prop_assert!(d.priority() <= cap.priority);
            prop_assert_eq!(d.cap(), cap);
            if facts == Facts::Chat {
                prop_assert!(d.priority() <= Priority::Normal);
            }
            if facts == verified(Standing::Blocked) {
                prop_assert_eq!(d.priority(), Priority::Spam);
            }
            if d.priority() == Priority::Spam {
                let flagged = matches!(&triage, Triage::Suggested { suggestion } if suggestion.spam());
                prop_assert!(flagged || facts == verified(Standing::Blocked));
            }
        }

        #[test]
        fn check_message_accepts_only_field_ids_the_chosen_form_defines(
            key in "[a-z_.]{1,40}",
            category in prop::sample::select(vec!["speaking", "collaboration", "question"]),
        ) {
            let v = vocabulary();
            let form = v.category(category).unwrap().form();
            let mut j = json!({"category": category, "request": "Hi", "name": "Ada Example"});
            j[key.as_str()] = json!("value");
            let r = check_message(&v, &j.to_string());
            let base = ["category", "request", "name", "organisation", "role", "reply_to"];
            let defined = form.field(&key).is_some()
                || key.rsplit_once('.').is_some_and(|(id, part)| {
                    ["from", "to", "currency"].contains(&part)
                        && form.field(id).is_some_and(|f| matches!(f.kind, FieldKind::MoneyRange { .. }))
                });
            if !defined && !base.contains(&key.as_str()) {
                let e = r.unwrap_err();
                prop_assert!(e.iter().any(|e| e.rule == Rule::UnknownField), "{:?}", e);
            }
            if let Ok(m) = check_message(&v, &j.to_string()) {
                for id in m.answers().values().keys() {
                    prop_assert!(form.field(id.as_str()).is_some());
                }
            }
        }

        #[test]
        fn no_sequence_of_suggestions_from_non_known_senders_produces_an_urgent_notification(
            jsons in prop::collection::vec(any_triage_json(), 1..20),
            hints in prop::collection::vec(any_suggested(), 1..20),
            facts in prop::sample::select(vec![
                Facts::Chat,
                verified(Standing::FirstTime),
                verified(Standing::Recognised),
                verified(Standing::Blocked),
            ]),
            config in any_config(),
        ) {
            let v = vocabulary();
            let c = notify_config();
            let mut sent = 0;
            for (json, h) in jsons.iter().zip(hints.iter().cycle()) {
                let d = decide_priority(&check_suggestion(&v, json), &hint(*h), facts, &config, &chosen());
                prop_assert!(d.priority() < Priority::Urgent);
                let state = NotifyState { already: None, urgent_sent_today: sent };
                let plan = plan_notification(d.priority(), NOW, &FloodState::default(), &state, &c);
                prop_assert!(!(plan.kind == PlanKind::Immediate && d.priority() == Priority::Urgent));
                if plan.kind == PlanKind::Immediate && d.priority() == Priority::Urgent {
                    sent += 1;
                }
            }
        }

        #[test]
        fn over_any_sequence_of_calls_with_retries_nothing_is_notified_twice_one_flood_alert_per_flood_and_spam_gets_nothing(
            events in prop::collection::vec(any_event(), 1..60),
        ) {
            let c = notify_config();
            let mut flood = FloodState::default();
            let mut alerts_this_flood = 0;
            let mut urgent_sent = 0;
            let mut now = NOW;
            for event in events {
                now = Minute(now.0 + 7);
                match event {
                    Event::Window(arrivals) => {
                        let was_on = flood.on;
                        let step = flood_step(flood, arrivals, &c);
                        if was_on && !step.state.on {
                            alerts_this_flood = 0;
                        }
                        if step.alert.is_some() {
                            alerts_this_flood += 1;
                            prop_assert!(step.state.on);
                        }
                        prop_assert!(alerts_this_flood <= 1);
                        flood = step.state;
                    }
                    Event::Arrive { priority, retries } => {
                        let mut record: Option<Planned> = None;
                        let mut planned = 0;
                        for _ in 0..=retries {
                            let state = NotifyState { already: record, urgent_sent_today: urgent_sent };
                            let plan = plan_notification(priority, now, &flood, &state, &c);
                            if priority == Priority::Spam {
                                prop_assert_eq!(plan.kind, PlanKind::Nothing);
                            }
                            if let Some(p) = plan.planned() {
                                planned += 1;
                                record = Some(p);
                                if p == Planned::Immediate && priority == Priority::Urgent {
                                    urgent_sent += 1;
                                }
                            }
                        }
                        prop_assert!(planned <= 1);
                    }
                }
            }
        }

        #[test]
        fn no_fit_hint_threshold_appears_in_any_serialised_visitor_facing_output(
            threshold in 1_000_000i64..9_999_999,
            money in 1_000_000i64..9_999_999,
            // Days avoid the fixture's own numbers (the year 2027).
            days in 2_100u16..3_600,
            request in "[a-z][a-z ]{0,29}",
        ) {
            let v = check_vocabulary(&vocabulary_with(|v| {
                v["categories"][0]["form"][2]["max"] = json!(10_000_000_000i64);
                v["categories"][0]["form"][3]["max"] = json!(10_000_000_000i64);
                v["categories"][0]["hints"][0]["value"] = json!(threshold);
                v["categories"][0]["hints"][2]["days"] = json!(days);
                v["categories"][0]["hints"][3]["value"] = json!(money);
            }))
            .unwrap();
            let needles = [threshold.to_string(), money.to_string(), days.to_string()];
            let m = check_message(&v, &message_with(|m| {
                m.insert("request".into(), json!(request));
            }))
            .unwrap();
            let refused = check_message(&v, &message_with(|m| {
                m.insert("audience".into(), json!(-5));
            }))
            .unwrap_err();
            let outputs = [
                serde_json::to_value(intake(&v, "{}").unwrap()).unwrap(),
                serde_json::to_value(intake(&v, &message_json().to_string()).unwrap()).unwrap(),
                elicitation_schema(speaking(&v), Some(&m)),
                serde_json::to_value(acknowledgement(speaking(&v), &MessageRef::from_random([4; 8]))).unwrap(),
                serde_json::to_value(refused).unwrap(),
            ];
            for o in &outputs {
                let mut strings = Vec::new();
                every_string(o, &mut strings);
                // Compare whole numbers, so a larger limit such as
                // 10000000000 doesn't read as holding 1000000.
                for s in strings {
                    for run in s.split(|c: char| !c.is_ascii_digit()) {
                        prop_assert!(!needles.iter().any(|n| n == run), "{} in {}", run, o);
                    }
                }
            }
        }

        #[test]
        fn duplicate_keys_never_depend_on_field_order_or_whitespace_outside_text(
            order in Just(()).prop_perturb(|_, mut rng| {
                let mut keys: Vec<String> = message_json().as_object().unwrap().keys().cloned().collect();
                for i in (1..keys.len()).rev() {
                    let j = usize::try_from(rng.next_u32()).unwrap() % (i + 1);
                    keys.swap(i, j);
                }
                keys
            }),
            space in "[ \n\t]{0,3}",
            inner in "[ \n]{1,3}",
        ) {
            let v = vocabulary();
            let original = message_json();
            let mut m = original.clone();
            m["request"] = json!(format!("Would{inner}you give a talk on sorting algorithms at our meetup?"));
            let body: Vec<String> = order
                .iter()
                .map(|k| format!("{space}{:?}{space}:{space}{}", k, m[k.as_str()]))
                .collect();
            let json = format!("{{{}}}", body.join(","));
            let a = check_message(&v, &json).unwrap();
            let b = check_message(&v, &original.to_string()).unwrap();
            let s = Sender::Verified(subject("s"));
            prop_assert_eq!(duplicate_key(&s, &a), duplicate_key(&s, &b));
        }

        #[test]
        fn no_checker_panics_on_any_input(text in ".{0,300}") {
            let v = vocabulary();
            let _ = check_vocabulary(&text);
            let _ = check_message(&v, &text);
            let _ = check_elicited_reply(&v, &chosen(), &text);
            let _ = intake(&v, &text);
            let _ = check_suggestion(&v, &text);
            let _ = check_policy_config(&text);
            let _ = check_notify_config(&text);
            let e = Expected {
                sender: Sender::Chat(chat("x")),
                category: chosen(),
                form_revision: speaking(&v).form().revision(),
                message_hash: message(&v).hash(),
            };
            let _ = check_claim(text.as_bytes(), &e, NOW, Minutes(30), false);
            let _ = defang(&text, 50, true);
        }

        #[test]
        fn no_checker_panics_on_mutated_valid_input(at in 0usize..2_000, byte in any::<u8>()) {
            let v = vocabulary();
            for doc in [vocabulary_json().to_string(), message_json().to_string(), suggestion_json("speaking", &["fits"], "high", false)] {
                let mut bytes = doc.into_bytes();
                let i = at % bytes.len();
                bytes[i] = byte;
                if let Ok(text) = String::from_utf8(bytes) {
                    let _ = check_vocabulary(&text);
                    let _ = check_message(&v, &text);
                    let _ = intake(&v, &text);
                    let _ = check_suggestion(&v, &text);
                }
            }
        }

        #[test]
        fn a_spam_message_is_only_ever_planned_nothing(
            on in any::<bool>(),
            alert_sent in any::<bool>(),
            sent in 0u32..5,
            minute in 0u64..10_000_000,
        ) {
            let plan = plan_notification(
                Priority::Spam,
                Minute(minute),
                &FloodState { on, alert_sent },
                &NotifyState { already: None, urgent_sent_today: sent },
                &notify_config(),
            );
            prop_assert_eq!(plan.kind, PlanKind::Nothing);
        }

        #[test]
        fn a_checked_messages_canonical_bytes_hash_the_same_however_the_json_was_written(
            audience in 1i64..100_000,
        ) {
            let v = vocabulary();
            let a = check_message(&v, &message_with(|m| { m.insert("audience".into(), json!(audience)); })).unwrap();
            let pretty = serde_json::to_string_pretty(&{
                let mut j = message_json();
                j["audience"] = json!(audience);
                j
            })
            .unwrap();
            let b = check_message(&v, &pretty).unwrap();
            prop_assert_eq!(a.canonical_bytes(), b.canonical_bytes());
            prop_assert_eq!(a.hash(), b.hash());
        }
    }
}
