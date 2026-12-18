//! antiphon-wasm after the send (ANT-0002 PR 1c): the confirmation claim
//! and its reply, the sender's own view of a Stored Message, and
//! retention. Stored values come back only through the core's strict
//! readers; errors name nothing from them.

#[cfg(test)]
mod support {
    pub use antiphon_core::{
        ConfirmClaim, Confirmation, Facts, HintResult, Minute, Nonce, PolicyConfig, Sender,
        Standing, Triage, check_message, check_suggestion, read_stored_message, store_message,
        store_triage,
    };
    pub use counterpoint::SubjectId;
    pub use serde_json::{Value, json};

    pub const VOCABULARY: &str =
        include_str!("../../../development/samples/antiphon-vocabulary.json");

    pub fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    pub fn value(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], true, "{envelope}");
        v["value"].clone()
    }

    pub fn error(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], false, "{envelope}");
        v["error"].clone()
    }

    pub fn vocabulary() -> antiphon_core::Vocabulary {
        antiphon_core::check_vocabulary(VOCABULARY).unwrap()
    }

    pub fn subject_id(c: &str) -> String {
        format!("{}w", c.repeat(42))
    }

    pub fn chat_id(c: &str) -> String {
        format!("{}A", c.repeat(42))
    }

    pub fn verified(c: &str) -> String {
        json!({"verified": subject_id(c)}).to_string()
    }

    pub fn chat(c: &str) -> String {
        json!({"chat": chat_id(c)}).to_string()
    }

    pub fn sender(c: &str) -> Sender {
        Sender::Verified(SubjectId::try_from(subject_id(c).as_str()).unwrap())
    }

    pub fn message_json(event: &str) -> Value {
        json!({
            "category": "speaking",
            "request": "Would you give a talk at our meetup?",
            "name": "Ada Example",
            "reply_to": "https://example.org/ada",
            "event": event,
            "date": "2027-02-01",
            "format": "in_person"
        })
    }

    pub fn message() -> String {
        message_json("Sorting night").to_string()
    }

    /// The reply a person accepted, edited: no `category` (the claim fixes it).
    pub fn reply() -> String {
        let mut v = message_json("Sorting night, part two");
        v.as_object_mut().unwrap().remove("category");
        v.to_string()
    }

    pub const NONCE: &str = "00112233445566778899aabbccddeeff";
    pub const NOW: f64 = 29_000_000.0;
    pub const LIFETIME: f64 = 30.0;

    pub fn stored_by(c: &str) -> Vec<u8> {
        let m = check_message(&vocabulary(), &message()).unwrap();
        store_message(&sender(c), Confirmation::Unconfirmed, &m)
    }

    pub fn text(bytes: &[u8]) -> String {
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    pub fn triage_for(stored: &[u8], spam: bool) -> Vec<u8> {
        let s = read_stored_message(stored).unwrap();
        let t = check_suggestion(
            &vocabulary(),
            &json!({"category": "speaking", "tags": [], "priority": "normal", "spam": spam,
                    "summary": "A talk"})
            .to_string(),
        );
        assert!(matches!(t, Triage::Suggested { .. }));
        let facts = Facts::Verified {
            standing: Standing::Known,
        };
        store_triage(
            &s,
            &t,
            &HintResult::default(),
            facts,
            &PolicyConfig::default(),
        )
        .unwrap()
        .1
    }
}

#[cfg(test)]
mod acceptance {
    use super::support::*;
    use antiphon_wasm::{accept_confirmed, confirm_request, my_message, retention};

    #[test]
    fn given_a_message_to_confirm_when_asked_then_the_claim_binds_sender_form_and_message_and_the_form_is_prefilled()
     {
        let v = vocabulary();
        let m = check_message(&v, &message()).unwrap();
        let got = value(&confirm_request(
            VOCABULARY,
            &message(),
            &verified("a"),
            NONCE,
            NOW,
            LIFETIME,
        ));
        let claim = ConfirmClaim {
            sender: sender("a"),
            category: m.category().clone(),
            form_revision: m.answers().form_revision().clone(),
            message_hash: m.hash(),
            nonce: Nonce([
                0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd,
                0xee, 0xff,
            ]),
            issued: Minute(29_000_000),
            expires: Minute(29_000_030),
        };
        assert_eq!(
            got["claim"].as_str().unwrap().as_bytes(),
            claim.to_bytes().as_slice()
        );
        let category = v.category("speaking").unwrap();
        assert_eq!(
            got["schema"],
            antiphon_core::elicitation_schema(category, Some(&m))
        );
    }

    #[test]
    fn given_a_verified_claim_and_an_edited_reply_when_accepted_then_the_reply_is_stored_confirmed()
    {
        let claim = value(&confirm_request(
            VOCABULARY,
            &message(),
            &verified("a"),
            NONCE,
            NOW,
            LIFETIME,
        ));
        let claim = claim["claim"].as_str().unwrap();
        let got = value(&accept_confirmed(
            VOCABULARY,
            claim,
            &message(),
            &reply(),
            &verified("a"),
            NOW + 5.0,
            false,
        ));
        let stored = read_stored_message(got["stored"].as_str().unwrap().as_bytes()).unwrap();
        assert_eq!(stored.confirmation(), Confirmation::Confirmed);
        assert_eq!(stored.sender(), &sender("a"));
        let edited = antiphon_core::check_elicited_reply(
            &vocabulary(),
            stored.message().category(),
            &reply(),
        )
        .unwrap();
        assert!(stored.message() == &edited);
        assert_eq!(got["hash"], edited.hash().as_str());
    }

    #[test]
    fn given_a_claim_that_doesnt_fit_the_retried_call_when_accepted_then_the_cores_refusal_comes_back()
     {
        let claim = value(&confirm_request(
            VOCABULARY,
            &message(),
            &verified("a"),
            NONCE,
            NOW,
            LIFETIME,
        ));
        let claim = claim["claim"].as_str().unwrap();
        let other = message_json("Another night").to_string();
        let changed = VOCABULARY.replacen("\"Event name\"", "\"Event title\"", 1);
        assert_ne!(
            changed, VOCABULARY,
            "the sample has an Event name label to change"
        );
        for (why, out) in [
            (
                "used_nonce",
                accept_confirmed(
                    VOCABULARY,
                    claim,
                    &message(),
                    &reply(),
                    &verified("a"),
                    NOW,
                    true,
                ),
            ),
            (
                "expired",
                accept_confirmed(
                    VOCABULARY,
                    claim,
                    &message(),
                    &reply(),
                    &verified("a"),
                    NOW + 31.0,
                    false,
                ),
            ),
            (
                "issued_in_future",
                accept_confirmed(
                    VOCABULARY,
                    claim,
                    &message(),
                    &reply(),
                    &verified("a"),
                    NOW - 1.0,
                    false,
                ),
            ),
            (
                "other_sender",
                accept_confirmed(
                    VOCABULARY,
                    claim,
                    &message(),
                    &reply(),
                    &verified("b"),
                    NOW,
                    false,
                ),
            ),
            (
                "other_sender",
                accept_confirmed(
                    VOCABULARY,
                    claim,
                    &message(),
                    &reply(),
                    &chat("a"),
                    NOW,
                    false,
                ),
            ),
            (
                "other_message",
                accept_confirmed(
                    VOCABULARY,
                    claim,
                    &other,
                    &reply(),
                    &verified("a"),
                    NOW,
                    false,
                ),
            ),
            (
                "form_changed",
                accept_confirmed(
                    &changed,
                    claim,
                    &message(),
                    &reply(),
                    &verified("a"),
                    NOW,
                    false,
                ),
            ),
            (
                "malformed",
                accept_confirmed(
                    VOCABULARY,
                    "{}",
                    &message(),
                    &reply(),
                    &verified("a"),
                    NOW,
                    false,
                ),
            ),
        ] {
            assert_eq!(
                error(&out),
                json!({"type": "ClaimRefused", "detail": {"why": why}}),
                "{why}"
            );
        }
    }

    #[test]
    fn given_the_sender_when_they_read_their_message_then_they_see_it_and_never_an_id() {
        let stored = stored_by("a");
        let got = value(&my_message(&text(&stored), &verified("a")));
        let s = read_stored_message(&stored).unwrap();
        assert_eq!(
            got,
            json!({"confirmation": "unconfirmed", "message": s.message()})
        );
        assert!(!got.to_string().contains(&subject_id("a")));
    }

    #[test]
    fn given_anyone_else_when_they_read_a_message_then_not_yours() {
        let stored = text(&stored_by("a"));
        for caller in [verified("b"), chat("a")] {
            assert_eq!(
                error(&my_message(&stored, &caller)),
                json!({"type": "NotYours"})
            );
        }
    }

    #[test]
    fn given_a_message_when_retention_runs_then_spam_goes_at_30_days_and_others_by_the_schedule() {
        let stored = stored_by("a");
        let s = text(&stored);
        let spam = text(&triage_for(&stored, true));
        let normal = text(&triage_for(&stored, false));
        let untriaged = {
            let m = read_stored_message(&stored).unwrap();
            let f = Facts::Verified {
                standing: Standing::Known,
            };
            text(
                &store_triage(
                    &m,
                    &Triage::not_run(),
                    &HintResult::default(),
                    f,
                    &PolicyConfig::default(),
                )
                .unwrap()
                .1,
            )
        };
        let day = 20_000.0;
        assert_eq!(
            value(&retention(&s, &spam, day, None, day + 31.0)),
            json!("delete")
        );
        assert_eq!(
            value(&retention(&s, &spam, day, None, day + 30.0)),
            json!("keep")
        );
        assert_eq!(
            value(&retention(&s, &normal, day, None, day + 31.0)),
            json!("keep")
        );
        assert_eq!(
            value(&retention(&s, &untriaged, day, None, day + 31.0)),
            json!("keep")
        );
        assert_eq!(
            value(&retention(&s, &normal, day, Some(day + 1.0), day + 182.0)),
            json!("delete")
        );
        assert_eq!(
            value(&retention(&s, &normal, day, None, day + 366.0)),
            json!("delete")
        );
    }
}

#[cfg(test)]
mod security {
    use super::support::*;
    use antiphon_core::limits::{
        MAX_CLAIM_BYTES, MAX_MESSAGE_BYTES, MAX_STORED_MESSAGE_BYTES, MAX_STORED_TRIAGE_BYTES,
    };
    use antiphon_wasm::{
        accept_confirmed, confirm_request, limits, my_message, oversized, retention,
    };
    use proptest::prelude::*;

    fn cap(entry: &str, argument: &str) -> usize {
        usize::try_from(parse(&limits())["bytes"][entry][argument].as_u64().unwrap()).unwrap()
    }

    fn padded(text: &str, len: usize) -> String {
        format!("{text}{}", " ".repeat(len - text.len()))
    }

    /// A stored value that fails its reader, or is over its cap, is
    /// `StoredInvalid` naming the argument and nothing from it.
    #[test]
    fn given_stored_bytes_that_fail_their_reader_then_stored_invalid_with_nothing_from_them() {
        let stored = stored_by("a");
        let s = text(&stored);
        let other = {
            let m = check_message(&vocabulary(), &message_json("Another").to_string()).unwrap();
            text(&store_message(&sender("a"), Confirmation::Unconfirmed, &m))
        };
        let triage = text(&triage_for(&stored, false));
        let pretty = serde_json::to_string_pretty(&parse(&s)).unwrap();
        let marked = s.replacen("Ada Example", "zq-marker", 1);
        for (out, argument) in [
            (my_message(&pretty, &verified("a")), "stored"),
            (
                my_message(&marked.replacen('{', "{ ", 1), &verified("a")),
                "stored",
            ),
            (
                my_message(&padded(&s, MAX_STORED_MESSAGE_BYTES + 1), &verified("a")),
                "stored",
            ),
            (retention(&pretty, &triage, 1.0, None, 2.0), "stored"),
            (retention(&s, "{}", 1.0, None, 2.0), "triage"),
            (retention(&other, &triage, 1.0, None, 2.0), "triage"),
            (
                retention(
                    &s,
                    &padded(&triage, MAX_STORED_TRIAGE_BYTES + 1),
                    1.0,
                    None,
                    2.0,
                ),
                "triage",
            ),
        ] {
            assert_eq!(
                error(&out),
                json!({"type": "StoredInvalid", "detail": {"argument": argument}}),
                "{out}"
            );
            assert!(!out.contains("zq-marker") && !out.contains("Ada"), "{out}");
        }
    }

    #[test]
    fn given_numbers_that_arent_whole_days_or_minutes_then_invalid_number_naming_the_argument() {
        let s = text(&stored_by("a"));
        let t = text(&triage_for(&stored_by("a"), false));
        for bad in [
            f64::NAN,
            f64::INFINITY,
            -1.0,
            1.5,
            9_007_199_254_740_992.0,
            5e15,
        ] {
            for (out, argument) in [
                (retention(&s, &t, bad, None, 2.0), "arrived"),
                (retention(&s, &t, 1.0, Some(bad), 2.0), "handled"),
                (retention(&s, &t, 1.0, None, bad), "today"),
                (
                    confirm_request(VOCABULARY, &message(), &verified("a"), NONCE, bad, LIFETIME),
                    "now",
                ),
                (
                    confirm_request(VOCABULARY, &message(), &verified("a"), NONCE, NOW, bad),
                    "lifetime",
                ),
                (
                    accept_confirmed(
                        VOCABULARY,
                        "{}",
                        &message(),
                        &reply(),
                        &verified("a"),
                        bad,
                        false,
                    ),
                    "now",
                ),
            ] {
                assert_eq!(
                    error(&out),
                    json!({"type": "InvalidNumber", "detail": {"argument": argument}}),
                    "{bad} {argument}"
                );
            }
        }
    }

    #[test]
    fn given_a_claim_lifetime_over_the_cores_maximum_then_it_is_refused_when_issued() {
        let max = f64::from(u32::try_from(antiphon_core::limits::MAX_CLAIM_LIFETIME.0).unwrap());
        assert_eq!(
            parse(&confirm_request(
                VOCABULARY,
                &message(),
                &verified("a"),
                NONCE,
                NOW,
                max
            ))["ok"],
            true
        );
        assert_eq!(
            error(&confirm_request(
                VOCABULARY,
                &message(),
                &verified("a"),
                NONCE,
                NOW,
                max + 1.0
            )),
            json!({"type": "InvalidNumber", "detail": {"argument": "lifetime"}})
        );
    }

    #[test]
    fn given_a_nonce_that_isnt_32_lower_case_hex_then_invalid_nonce() {
        for bad in [
            "",
            "00112233445566778899AABBCCDDEEFF",
            "0011223344556677",
            "zz112233445566778899aabbccddeeff",
        ] {
            assert_eq!(
                error(&confirm_request(
                    VOCABULARY,
                    &message(),
                    &verified("a"),
                    bad,
                    NOW,
                    LIFETIME
                )),
                json!({"type": "InvalidNonce"})
            );
        }
    }

    #[test]
    fn given_a_reply_the_core_refuses_then_its_problems_come_back_naming_the_reply() {
        let claim = value(&confirm_request(
            VOCABULARY,
            &message(),
            &verified("a"),
            NONCE,
            NOW,
            LIFETIME,
        ));
        let claim = claim["claim"].as_str().unwrap();
        let bad = json!({"request": "Hi"}).to_string();
        let core = antiphon_core::check_elicited_reply(
            &vocabulary(),
            &antiphon_core::CategoryId::try_from("speaking").unwrap(),
            &bad,
        )
        .unwrap_err();
        assert_eq!(
            error(&accept_confirmed(
                VOCABULARY,
                claim,
                &message(),
                &bad,
                &verified("a"),
                NOW,
                false
            )),
            json!({"type": "Refused", "detail": {"argument": "reply", "problems": core}})
        );
    }

    #[test]
    fn given_input_at_and_one_byte_over_each_new_cap_then_oversized_gives_the_same_answer() {
        assert_eq!(cap("my_message", "stored"), MAX_STORED_MESSAGE_BYTES);
        assert_eq!(cap("retention", "triage"), MAX_STORED_TRIAGE_BYTES);
        assert_eq!(cap("accept_confirmed", "verified_claim"), MAX_CLAIM_BYTES);
        assert_eq!(cap("accept_confirmed", "reply"), MAX_MESSAGE_BYTES);
        assert_eq!(cap("confirm_request", "nonce"), NONCE.len());
        let s = text(&stored_by("a"));
        let t = text(&triage_for(&stored_by("a"), false));
        let claim = value(&confirm_request(
            VOCABULARY,
            &message(),
            &verified("a"),
            NONCE,
            NOW,
            LIFETIME,
        ));
        let claim = claim["claim"].as_str().unwrap().to_owned();
        let m = message();
        for (entry, argument, at, over) in [
            (
                "my_message",
                "stored",
                my_message(&s, &verified("a")),
                my_message(&padded(&s, MAX_STORED_MESSAGE_BYTES + 1), &verified("a")),
            ),
            (
                "my_message",
                "caller",
                my_message(&s, &verified("a")),
                my_message(&s, &padded(&verified("a"), cap("my_message", "caller") + 1)),
            ),
            (
                "retention",
                "stored",
                retention(&s, &t, 1.0, None, 2.0),
                retention(
                    &padded(&s, MAX_STORED_MESSAGE_BYTES + 1),
                    &t,
                    1.0,
                    None,
                    2.0,
                ),
            ),
            (
                "retention",
                "triage",
                retention(&s, &t, 1.0, None, 2.0),
                retention(&s, &padded(&t, MAX_STORED_TRIAGE_BYTES + 1), 1.0, None, 2.0),
            ),
            (
                "confirm_request",
                "message",
                confirm_request(
                    VOCABULARY,
                    &padded(&m, MAX_MESSAGE_BYTES),
                    &verified("a"),
                    NONCE,
                    NOW,
                    LIFETIME,
                ),
                confirm_request(
                    VOCABULARY,
                    &padded(&m, MAX_MESSAGE_BYTES + 1),
                    &verified("a"),
                    NONCE,
                    NOW,
                    LIFETIME,
                ),
            ),
            (
                "confirm_request",
                "nonce",
                confirm_request(VOCABULARY, &m, &verified("a"), NONCE, NOW, LIFETIME),
                confirm_request(
                    VOCABULARY,
                    &m,
                    &verified("a"),
                    &format!("{NONCE}0"),
                    NOW,
                    LIFETIME,
                ),
            ),
            (
                "accept_confirmed",
                "verified_claim",
                accept_confirmed(VOCABULARY, &claim, &m, &reply(), &verified("a"), NOW, false),
                accept_confirmed(
                    VOCABULARY,
                    &padded(&claim, MAX_CLAIM_BYTES + 1),
                    &m,
                    &reply(),
                    &verified("a"),
                    NOW,
                    false,
                ),
            ),
            (
                "accept_confirmed",
                "reply",
                accept_confirmed(
                    VOCABULARY,
                    &claim,
                    &m,
                    &padded(&reply(), MAX_MESSAGE_BYTES),
                    &verified("a"),
                    NOW,
                    false,
                ),
                accept_confirmed(
                    VOCABULARY,
                    &claim,
                    &m,
                    &padded(&reply(), MAX_MESSAGE_BYTES + 1),
                    &verified("a"),
                    NOW,
                    false,
                ),
            ),
        ] {
            assert_eq!(
                parse(&at)["ok"],
                true,
                "{entry}.{argument} at its cap: {at}"
            );
            assert_eq!(
                over,
                oversized(entry, argument),
                "{entry}.{argument} over its cap"
            );
        }
    }

    fn envelope(text: &str) -> bool {
        serde_json::from_str::<Value>(text).is_ok_and(|v| v["ok"].is_boolean())
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        /// Any text in any argument, any number: an envelope, never a panic.
        #[test]
        fn any_text_or_number_into_any_export_gives_an_envelope(s in any::<String>(), n in any::<f64>(), b in any::<bool>()) {
            let st = text(&stored_by("a"));
            let t = text(&triage_for(&stored_by("a"), false));
            let m = message();
            let v = verified("a");
            for out in [
                my_message(&s, &v), my_message(&st, &s),
                retention(&s, &t, 1.0, None, 2.0), retention(&st, &s, 1.0, None, 2.0),
                retention(&st, &t, n, Some(n), n),
                confirm_request(&s, &m, &v, NONCE, NOW, LIFETIME), confirm_request(VOCABULARY, &s, &v, NONCE, NOW, LIFETIME),
                confirm_request(VOCABULARY, &m, &s, NONCE, NOW, LIFETIME), confirm_request(VOCABULARY, &m, &v, &s, n, n),
                accept_confirmed(VOCABULARY, &s, &m, &s, &v, n, b),
                accept_confirmed(&s, &s, &s, &s, &s, NOW, b),
            ] {
                prop_assert!(envelope(&out), "{}", out);
            }
        }
    }
}
