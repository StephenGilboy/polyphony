//! Lockdown's entry points (FER-0009): any input gives an envelope, and
//! anything that isn't a reading of the rows fails closed.

#[cfg(test)]
mod lockdown_entry_points {
    use counterpoint_wasm::{
        grant_alive, lockdown_allows, lockdown_mark, lockdown_state, may_grant, switch_lockdown,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const SINCE: f64 = 1_800_000_000.0;

    fn value(envelope: &str) -> Value {
        let v: Value = serde_json::from_str(envelope).unwrap();
        assert_eq!(v["ok"], json!(true), "{envelope}");
        v["value"].clone()
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>(), a in any::<Option<f64>>(), b in any::<Option<f64>>(), n in any::<f64>(), on in any::<bool>()) {
            for answer in [
                lockdown_state(&s, a, b),
                lockdown_allows(&s, a, b, &s),
                grant_alive(&s, a, b, n),
                lockdown_mark(&s, a, b),
                may_grant(&s, a, b, n),
                switch_lockdown(&s, a, b, on),
            ] {
                let v: Value = serde_json::from_str(&answer).unwrap();
                prop_assert_eq!(&v["ok"], &json!(true), "{}", answer);
            }
        }
    }

    #[test]
    fn the_rows_read_as_counterpoint_reads_them() {
        assert_eq!(
            value(&lockdown_state("", None, None)),
            json!({"kind": "Never"})
        );
        assert_eq!(
            value(&lockdown_state("on", Some(SINCE), Some(2.0))),
            json!({"kind": "On", "since": 1_800_000_000u64, "mark": 2})
        );
        assert_eq!(
            value(&lockdown_mark("off", Some(SINCE), Some(2.0))),
            json!(2)
        );
        assert_eq!(
            value(&lockdown_mark("on", Some(SINCE), Some(2.0))),
            Value::Null
        );
    }

    #[test]
    fn security_what_is_not_a_reading_fails_closed() {
        for (newest, since, mark) in [
            ("ON", Some(SINCE), Some(2.0)),
            ("off", Some(SINCE + 0.5), Some(2.0)),
            ("off", Some(-1.0), Some(2.0)),
            ("off", Some(SINCE), None),
            ("off", Some(f64::NAN), Some(2.0)),
            ("on", None, None),
        ] {
            assert_eq!(
                value(&lockdown_state(newest, since, mark)),
                json!({"kind": "Unknown"})
            );
            assert_eq!(
                value(&lockdown_allows(newest, since, mark, "Token")),
                json!("Locked")
            );
            assert_eq!(
                value(&grant_alive(newest, since, mark, SINCE + 9.0)),
                json!(false)
            );
        }
    }

    #[test]
    fn security_a_request_name_the_rules_dont_know_is_refused_under_lockdown() {
        assert_eq!(
            value(&lockdown_allows("on", Some(SINCE), Some(2.0), "token")),
            json!("Locked")
        );
        assert_eq!(
            value(&lockdown_allows("on", Some(SINCE), Some(2.0), "GrantsPage")),
            json!("Allow")
        );
    }

    #[test]
    fn a_time_or_mark_out_of_range_never_works() {
        assert_eq!(
            value(&grant_alive("off", Some(SINCE), Some(2.0), -5.0)),
            json!(false)
        );
        assert_eq!(
            value(&may_grant("off", Some(SINCE), Some(2.0), 2.5)),
            json!(false)
        );
        assert_eq!(
            value(&may_grant("off", Some(SINCE), Some(2.0), 2.0)),
            json!(true)
        );
    }
}
