//! The mailed code's entry points (FER-0019): any input gives an envelope,
//! and a row, a number or a name that isn't one makes nothing.

#[cfg(test)]
mod owner_inbox_entry_points {
    use counterpoint_wasm::{
        display_inbox_code, held_request_state, inbox_try, needs_inbox, normalise_inbox_code,
        owner_proof, request_began,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const T: f64 = 1_800_000_000.0;
    const FP: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn envelope(answer: &str) -> Value {
        serde_json::from_str(answer).unwrap()
    }

    fn state(row: &Value) -> Value {
        let v = envelope(&held_request_state(
            &row.to_string(),
            Some(FP.to_owned()),
            T,
            "",
            None,
            None,
        ));
        assert_eq!(v["ok"], json!(true));
        v["value"].clone()
    }

    proptest! {
        #[test]
        fn any_input_gives_an_envelope_and_nothing_panics(s in any::<String>(), k in any::<Option<String>>(), n in any::<f64>(), o in any::<Option<f64>>(), b in any::<bool>()) {
            for answer in [
                needs_inbox(&s, k.clone()),
                owner_proof(&s),
                request_began(&s),
                held_request_state(&s, k, n, &s, o, o),
                inbox_try(n, b),
                normalise_inbox_code(&s),
                display_inbox_code(&s),
            ] {
                prop_assert!(envelope(&answer)["ok"].is_boolean(), "{}", answer);
            }
        }
    }

    #[test]
    fn given_a_broken_row_then_it_is_over() {
        let row = json!({ "created_at": T as u64, "used": false, "tries": 0, "mark": 0, "fingerprint": FP });
        assert_eq!(state(&row), json!("Open"));
        for (field, bad) in [
            ("created_at", json!(-1)),
            ("created_at", json!(0.5)),
            ("used", json!(null)),
            ("tries", json!(256)),
            ("mark", json!("0")),
            ("more", json!(1)),
        ] {
            let mut broken = row.clone();
            broken[field] = bad;
            assert_eq!(state(&broken), json!("Used"), "{field}");
        }
        assert_eq!(state(&json!([])), json!("Used"));
    }

    #[test]
    fn given_a_count_that_is_no_whole_number_then_the_right_code_makes_nothing() {
        for bad in [f64::NAN, -1.0, 0.5] {
            assert_eq!(envelope(&inbox_try(bad, true))["ok"], json!(false));
        }
        assert_eq!(
            envelope(&inbox_try(1_000.0, true))["value"],
            json!({ "kind": "End" })
        );
    }
}
