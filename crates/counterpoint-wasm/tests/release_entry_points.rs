//! The Release file's entry point (KIT-0001): the native judge's own answer,
//! as an envelope, for any bytes.

#[cfg(test)]
mod release_entry_points {
    use counterpoint::{MAX_RELEASE_BYTES, Release};
    use counterpoint_wasm::check_release;
    use proptest::prelude::*;
    use serde_json::{Value, json};

    fn envelope(answer: &str) -> Value {
        serde_json::from_str(answer).unwrap()
    }

    #[test]
    fn given_a_file_over_the_bound_when_checked_then_the_error_names_its_length() {
        assert_eq!(
            envelope(&check_release(&vec![b' '; MAX_RELEASE_BYTES + 1])),
            json!({"ok": false, "error": {
                "type": "ReleaseTooLarge", "detail": {"len": MAX_RELEASE_BYTES + 1}
            }})
        );
    }

    proptest! {
        #[test]
        fn any_bytes_give_the_native_refusal_as_an_envelope(
            start in prop::sample::select(vec![&b""[..], b"{\"format\":1,", b"\xef\xbb\xbf{"]),
            rest in prop::collection::vec(any::<u8>(), 0..200),
        ) {
            let bytes = [start, &rest].concat();
            let expected = match Release::read(&bytes) {
                Ok(release) => json!({"ok": true, "value": release}),
                Err(error) => json!({"ok": false, "error": error}),
            };
            prop_assert_eq!(envelope(&check_release(&bytes)), expected);
        }
    }
}
