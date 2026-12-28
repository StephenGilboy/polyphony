//! The Owner session's entry points (FER-0013): any input gives an envelope,
//! and a number or a name that isn't one fails closed.

#[cfg(test)]
mod owner_session_entry_points {
    use counterpoint_wasm::{
        check_confirmation, confirm_step, last_seen_due, owner_session_alive,
        owner_session_ends_at, use_step,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const T: f64 = 1_800_000_000.0;
    const DIGEST: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const KIND: &str = "lessons_review";

    fn value(envelope: &str) -> Value {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert_eq!(v["ok"], json!(true), "{envelope}");
        v["value"].clone()
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>(), a in any::<f64>(), b in any::<Option<f64>>(), c in any::<Option<f64>>(), alive in any::<bool>()) {
            for answer in [
                owner_session_alive(a, a, a, a, &s, b, c),
                confirm_step(&s, a, b, c, alive, a),
                use_step(&s, &s, a, b, c, alive, a),
            ] {
                let v: Value = serde_json::from_str(&answer).unwrap();
                prop_assert_eq!(&v["ok"], &json!(true), "{}", answer);
            }
            for answer in [owner_session_ends_at(a), last_seen_due(a, a), check_confirmation(&s, &s, &s)] {
                let v: Value = serde_json::from_str(&answer).unwrap();
                prop_assert!(v["ok"].is_boolean(), "{}", answer);
            }
        }
    }

    #[test]
    fn a_session_and_a_confirmation_read_as_counterpoint_reads_them() {
        assert_eq!(
            value(&owner_session_alive(T, T, 0.0, T + 5.0, "", None, None)),
            json!(true)
        );
        assert_eq!(value(&owner_session_ends_at(T)), json!(1_800_043_200u64));
        assert_eq!(value(&last_seen_due(T, T + 60.0)), json!(true));
        assert_eq!(
            value(&check_confirmation(
                KIND,
                DIGEST,
                r#"{"publish":7,"for_everyone":6,"turn_down":2}"#
            )),
            json!({
                "sentence": "Publish 7 Lessons, 6 of them for everyone. Turn down 2.",
                "return_path": "/your/lessons/done"
            })
        );
        assert_eq!(
            value(&confirm_step(KIND, T, None, None, true, T)),
            json!("Go")
        );
        assert_eq!(
            value(&confirm_step(KIND, T, Some(T), None, true, T)),
            json!("Already")
        );
        assert_eq!(
            value(&use_step(KIND, KIND, T, Some(T), None, true, T)),
            json!("Go")
        );
    }

    #[test]
    fn security_a_number_that_isnt_a_time_or_mark_fails_closed() {
        for bad in [f64::NAN, -1.0, T + 0.5, f64::INFINITY] {
            for (created, seen, mark, now) in [
                (bad, T, 0.0, T),
                (T, bad, 0.0, T),
                (T, T, bad, T),
                (T, T, 0.0, bad),
            ] {
                assert_eq!(
                    value(&owner_session_alive(
                        created, seen, mark, now, "", None, None
                    )),
                    json!(false)
                );
            }
            for (opened, confirmed, used, now) in [
                (bad, Some(T), None, T),
                (T, Some(bad), None, T),
                (T, Some(T), Some(bad), T),
                (T, Some(T), None, bad),
            ] {
                assert_eq!(
                    value(&use_step(KIND, KIND, opened, confirmed, used, true, now)),
                    json!("Refused")
                );
                assert_eq!(
                    value(&confirm_step(KIND, opened, confirmed, used, true, now)),
                    json!("Refused")
                );
            }
        }
        assert_eq!(
            value(&owner_session_alive(T, T, 0.0, T, "ON", None, None)),
            json!(false)
        );
    }

    #[test]
    fn security_a_confirmation_used_as_another_or_an_unlisted_kind_is_refused() {
        for (stored, asked) in [
            (KIND, "other"),
            ("other", KIND),
            ("other", "other"),
            (KIND, ""),
        ] {
            assert_eq!(
                value(&use_step(stored, asked, T, Some(T), None, true, T)),
                json!("Refused")
            );
        }
    }
}
