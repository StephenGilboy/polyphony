//! FER-0001: the lifetime and Subject kind entry points, run natively. Each
//! answers with Counterpoint's envelope; lifetimes travel as JSON text and
//! are checked by `Lifetimes::from_config` on every call, and a refusal
//! never echoes the input.

#[cfg(test)]
mod lifetime_entry_points {
    use counterpoint_wasm::{
        access_token_lifetime, check_lifetimes, grant_expires_at, grant_lifetime, may_refresh,
        owner_subject, sign_in_link_state, subject_kind,
    };
    use serde_json::{Value, json};

    const L: &str =
        r#"{"sign_in_link":420,"access_token":1800,"grant_visitor":864000,"grant_owner":432000}"#;
    const NOW: f64 = 1_765_000_000.0;
    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    fn parse(envelope: &str) -> Value {
        serde_json::from_str(envelope).unwrap()
    }

    fn ok(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], json!(true), "{envelope}");
        v["value"].clone()
    }

    fn err(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], json!(false), "{envelope}");
        v["error"].clone()
    }

    #[test]
    fn check_lifetimes_answers_the_checked_fields() {
        assert_eq!(
            ok(&check_lifetimes(L)),
            json!({"sign_in_link":420,"access_token":1800,"grant_visitor":864000,"grant_owner":432000})
        );
    }

    #[test]
    fn check_lifetimes_names_the_setting_and_reason_and_never_echoes_the_value() {
        let bad = r#"{"sign_in_link":420,"access_token":987654,"grant_visitor":864000,"grant_owner":432000}"#;
        let answer = check_lifetimes(bad);
        assert_eq!(
            err(&answer),
            json!({"type":"InvalidLifetime","detail":{"setting":"access_token","reason":"AboveCeiling"}})
        );
        assert!(!answer.contains("987654"));
        let junk = check_lifetimes("{\"secret-marker\":1");
        assert_eq!(
            err(&junk),
            json!({"type":"InvalidLifetime","detail":{"setting":"lifetimes","reason":"Malformed"}})
        );
        assert!(!junk.contains("secret-marker"));
    }

    #[test]
    fn sign_in_link_state_answers_usable_used_or_expired() {
        assert_eq!(
            ok(&sign_in_link_state(NOW, false, NOW + 419.0, L)),
            json!("Usable")
        );
        assert_eq!(
            ok(&sign_in_link_state(NOW, false, NOW + 420.0, L)),
            json!("Expired")
        );
        assert_eq!(ok(&sign_in_link_state(NOW, true, NOW, L)), json!("Used"));
        assert_eq!(
            ok(&sign_in_link_state(NOW + 1.0, false, NOW, L)),
            json!("Expired")
        );
    }

    #[test]
    fn a_time_that_is_not_whole_or_out_of_range_is_refused() {
        for t in [-1.0, 0.5, f64::NAN, f64::INFINITY, 9_007_199_254_740_992.0] {
            assert_eq!(
                err(&sign_in_link_state(t, false, NOW, L))["type"],
                json!("TimeOutOfRange")
            );
            assert_eq!(err(&may_refresh(t, NOW))["type"], json!("TimeOutOfRange"));
            assert_eq!(
                err(&access_token_lifetime(NOW, t, L))["type"],
                json!("TimeOutOfRange")
            );
        }
    }

    #[test]
    fn grant_lifetime_and_expiry_follow_the_subject_kind() {
        assert_eq!(ok(&grant_lifetime("Visitor", L)), json!(864_000));
        assert_eq!(ok(&grant_lifetime("Owner", L)), json!(432_000));
        assert_eq!(
            ok(&grant_expires_at(NOW, "Owner", L)),
            json!(1_765_432_000_u64)
        );
        let bad = grant_lifetime("owner", L);
        assert_eq!(err(&bad)["type"], json!("InvalidName"));
    }

    #[test]
    fn access_token_lifetime_is_cut_to_the_grant_and_none_under_the_floor() {
        assert_eq!(
            ok(&access_token_lifetime(NOW + 864_000.0, NOW, L)),
            json!(1800)
        );
        assert_eq!(ok(&access_token_lifetime(NOW + 100.0, NOW, L)), json!(100));
        assert_eq!(ok(&access_token_lifetime(NOW + 59.0, NOW, L)), Value::Null);
        assert_eq!(ok(&may_refresh(NOW + 59.0, NOW)), json!(false));
        assert_eq!(ok(&may_refresh(NOW + 60.0, NOW)), json!(true));
    }

    #[test]
    fn subject_kind_is_owner_only_for_the_configured_owner() {
        assert_eq!(
            ok(&subject_kind(OWNER, Some(OWNER.to_owned()))),
            json!("Owner")
        );
        assert_eq!(
            ok(&subject_kind(VISITOR, Some(OWNER.to_owned()))),
            json!("Visitor")
        );
        assert_eq!(ok(&subject_kind(OWNER, None)), json!("Visitor"));
        // The chat Subject is no SubjectId: refused, never a kind.
        assert_eq!(
            err(&subject_kind("chat", Some(OWNER.to_owned())))["type"],
            json!("InvalidOpaqueId")
        );
        assert_eq!(
            err(&subject_kind(VISITOR, Some(String::new())))["type"],
            json!("InvalidOpaqueId")
        );
    }

    #[test]
    fn owner_subject_accepts_a_subject_id_and_refuses_chat_empty_or_malformed_by_length_only() {
        assert_eq!(ok(&owner_subject(OWNER)), json!(OWNER));
        for bad in [
            "chat",
            "",
            "not a subject id",
            "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMark=",
        ] {
            let answer = owner_subject(bad);
            let e = err(&answer);
            assert_eq!(e["type"], json!("InvalidOpaqueId"), "{bad}");
            assert_eq!(e["detail"]["kind"], json!("OwnerSubject"), "{bad}");
            if !bad.is_empty() {
                assert!(!answer.contains(bad), "{answer}");
            }
        }
    }
}
