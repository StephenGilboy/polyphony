//! The Owner session's entry points (FER-0013): any input gives an envelope,
//! and a number or a name that isn't one fails closed.

#[cfg(test)]
mod owner_session_entry_points {
    use counterpoint_wasm::{last_seen_due, owner_session_alive, owner_session_ends_at};
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const T: f64 = 1_800_000_000.0;

    fn value(envelope: &str) -> Value {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert_eq!(v["ok"], json!(true), "{envelope}");
        v["value"].clone()
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>(), a in any::<f64>(), b in any::<Option<f64>>(), c in any::<Option<f64>>()) {
            let v: Value = serde_json::from_str(&owner_session_alive(a, a, a, a, &s, b, c)).unwrap();
            prop_assert_eq!(&v["ok"], &json!(true));
            for answer in [owner_session_ends_at(a), last_seen_due(a, a)] {
                let v: Value = serde_json::from_str(&answer).unwrap();
                prop_assert!(v["ok"].is_boolean(), "{}", answer);
            }
        }
    }

    #[test]
    fn a_session_reads_as_counterpoint_reads_it() {
        assert_eq!(
            value(&owner_session_alive(T, T, 0.0, T + 5.0, "", None, None)),
            json!(true)
        );
        assert_eq!(value(&owner_session_ends_at(T)), json!(1_800_043_200u64));
        assert_eq!(value(&last_seen_due(T, T + 60.0)), json!(true));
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
        }
        assert_eq!(
            value(&owner_session_alive(T, T, 0.0, T, "ON", None, None)),
            json!(false)
        );
    }
}
