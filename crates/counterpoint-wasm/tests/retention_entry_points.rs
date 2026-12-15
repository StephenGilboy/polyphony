//! The retention entry points (FER-0010): any input gives an envelope, and
//! anything that isn't a reading of the rows keeps the Subject.

#[cfg(test)]
mod retention_entry_points {
    use counterpoint_wasm::{
        forget_allowed, lapsed_grant_cutoff, retention_cutoff, subject_candidate_cutoff,
        subject_forgettable, subject_live_grant_cutoff,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const DAY: f64 = 86_400.0;
    const NOW: f64 = 1_900_000_000.0;
    // Synthetic SubjectIds, never anyone's.
    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    fn envelope(answer: &str) -> Value {
        serde_json::from_str(answer).unwrap()
    }

    fn value(answer: &str) -> Value {
        let v = envelope(answer);
        assert_eq!(v["ok"], json!(true), "{answer}");
        v["value"].clone()
    }

    fn judge(created: f64, granted: Vec<f64>, ended: Vec<f64>) -> Value {
        value(&subject_forgettable(
            VISITOR,
            Some(OWNER.to_owned()),
            created,
            granted,
            ended,
            NOW,
        ))
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(
            s in any::<String>(),
            o in any::<Option<String>>(),
            n in any::<f64>(),
            g in proptest::collection::vec(any::<f64>(), 0..4),
            e in proptest::collection::vec(any::<f64>(), 0..4),
        ) {
            for answer in [
                retention_cutoff(&s, n),
                lapsed_grant_cutoff(&s, n),
                subject_candidate_cutoff(n),
                subject_live_grant_cutoff(n),
                subject_forgettable(&s, o.clone(), n, g.clone(), e.clone(), n),
                forget_allowed(&s, o.clone()),
            ] {
                let v = envelope(&answer);
                prop_assert!(v["ok"].is_boolean(), "{}", answer);
            }
        }

        #[test]
        fn security_any_time_out_of_range_keeps_the_subject(
            bad in prop_oneof![Just(f64::NAN), Just(-2.0), Just(0.5), Just(f64::INFINITY), Just(1e300)],
            at in 0..4_usize,
        ) {
            let mut times = [0.0, 1.0, 2.0, NOW];
            times[at] = bad;
            let [created, granted, ended, now] = times;
            let answer = subject_forgettable(VISITOR, None, created, vec![granted], vec![ended], now);
            prop_assert_eq!(value(&answer), json!("Keep"));
        }
    }

    #[test]
    fn the_cutoffs_are_counterpoints() {
        assert_eq!(
            value(&retention_cutoff("sign_in_link", NOW)).as_f64(),
            Some(NOW - DAY)
        );
        assert_eq!(
            value(&retention_cutoff("audit_log", NOW)).as_f64(),
            Some(NOW - 366.0 * DAY)
        );
        assert_eq!(value(&retention_cutoff("email", NOW)), Value::Null);
        assert_eq!(
            value(&lapsed_grant_cutoff("retired_refresh_token", NOW)).as_f64(),
            Some(NOW - DAY - 90.0 * DAY)
        );
        assert_eq!(value(&lapsed_grant_cutoff("audit_log", NOW)), Value::Null);
        assert_eq!(
            value(&subject_live_grant_cutoff(NOW)).as_f64(),
            Some(NOW - 180.0 * DAY)
        );
        assert_eq!(
            value(&subject_candidate_cutoff(NOW)).as_f64(),
            Some(NOW - 90.0 * DAY)
        );
    }

    #[test]
    fn a_record_name_counterpoint_does_not_know_is_refused() {
        let v = envelope(&retention_cutoff("SignInLink", NOW));
        assert_eq!(v["ok"], json!(false));
        assert_eq!(v["error"]["type"], json!("InvalidName"));
    }

    #[test]
    fn a_grant_ended_long_ago_lets_the_visitor_go_and_a_recent_one_keeps_them() {
        let long_ago = judge(
            NOW - 121.0 * DAY,
            vec![NOW - 120.0 * DAY],
            vec![NOW - 119.0 * DAY],
        );
        assert_eq!(long_ago, json!("Forget"));
        let recent = judge(NOW - 121.0 * DAY, vec![NOW - 30.0 * DAY], vec![-1.0]);
        assert_eq!(recent, json!("Keep"));
    }

    #[test]
    fn security_grant_lists_of_different_lengths_keep_the_subject() {
        let v = judge(1.0, vec![2.0, 3.0], vec![4.0]);
        assert_eq!(v, json!("Keep"));
    }

    #[test]
    fn security_the_owner_is_never_forgotten_and_forget_me_refuses_them() {
        let v = value(&subject_forgettable(
            OWNER,
            Some(OWNER.to_owned()),
            1.0,
            vec![],
            vec![],
            NOW,
        ));
        assert_eq!(v, json!("Keep"));
        assert_eq!(
            value(&forget_allowed(OWNER, Some(OWNER.to_owned()))),
            json!("OwnerRefused")
        );
        assert_eq!(
            value(&forget_allowed(VISITOR, Some(OWNER.to_owned()))),
            json!("Allowed")
        );
    }

    #[test]
    fn an_id_that_is_not_a_subject_id_is_refused() {
        for answer in [
            forget_allowed("chat", None),
            subject_forgettable("x", None, 1.0, vec![], vec![], NOW),
            forget_allowed(VISITOR, Some(String::new())),
        ] {
            assert_eq!(envelope(&answer)["ok"], json!(false), "{answer}");
        }
    }
}
