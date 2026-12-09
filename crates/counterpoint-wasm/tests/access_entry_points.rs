//! CAD-0002: the Access assertion entry points, run natively. Each answers
//! with Counterpoint's envelope; the post-signature check splits the token
//! again itself, so the payload it checks is the one Web Crypto verified.

#[cfg(test)]
mod access_entry_points {
    use counterpoint_wasm::{access_key_for, check_access_assertion, split_access_assertion};
    use serde_json::{Value, json};

    const TEAM: &str = "https://team.example.test";
    const AUD: &str = "aud-tag";
    const NOW: f64 = 1_765_000_000.0;

    /// Unpadded base64url (the crate has no base64 dependency of its own).
    fn b64(bytes: impl AsRef<[u8]>) -> String {
        const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut out = String::new();
        for chunk in bytes.as_ref().chunks(3) {
            let b = [
                chunk[0],
                *chunk.get(1).unwrap_or(&0),
                *chunk.get(2).unwrap_or(&0),
            ];
            let v = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
            for i in 0..=chunk.len() {
                out.push(char::from(A[((v >> (18 - 6 * i)) & 63) as usize]));
            }
        }
        out
    }

    fn parse(envelope: &str) -> Value {
        serde_json::from_str(envelope).unwrap()
    }

    fn token(alg: &str, claims: &Value) -> String {
        let h = b64(json!({"alg": alg, "kid": "k1"}).to_string());
        let p = b64(claims.to_string());
        format!("{h}.{p}.{}", b64([9u8; 256]))
    }

    fn claims() -> Value {
        json!({"iss": TEAM, "aud": [AUD], "exp": 1_765_000_300u64, "common_name": "c.access"})
    }

    #[test]
    fn security_given_an_hs256_token_then_split_refuses_it_by_reason_only() {
        assert_eq!(
            parse(&split_access_assertion(&token("HS256", &claims()))),
            json!({"ok": false, "error": {"type": "AccessAssertionRefused", "detail": "Algorithm"}})
        );
    }

    #[test]
    fn security_given_a_non_whole_or_negative_time_then_the_check_refuses() {
        for now in [NOW + 0.5, -1.0, f64::NAN] {
            assert_eq!(
                parse(&check_access_assertion(
                    &token("RS256", &claims()),
                    TEAM,
                    AUD,
                    now
                ))["error"]["type"],
                "TimeOutOfRange"
            );
        }
    }

    #[test]
    fn given_a_token_then_split_gives_the_kid_signed_text_and_signature_bytes() {
        let t = token("RS256", &claims());
        let v = parse(&split_access_assertion(&t));
        assert_eq!(v["value"]["kid"], "k1");
        assert_eq!(v["value"]["signing_input"], t.rsplit_once('.').unwrap().0);
        assert_eq!(v["value"]["signature"].as_array().unwrap().len(), 256);
    }

    #[test]
    fn given_a_valid_service_token_then_the_check_names_its_client_id() {
        assert_eq!(
            parse(&check_access_assertion(
                &token("RS256", &claims()),
                TEAM,
                AUD,
                NOW
            )),
            json!({"ok": true, "value": {"kind": "ServiceToken", "client_id": "c.access"}})
        );
    }

    #[test]
    fn given_the_team_keys_then_the_key_for_a_kid_comes_back_as_n_and_e() {
        let mut n = vec![0xc1u8; 256];
        n[0] = 0xd3;
        let n = b64(n);
        let set = json!({"keys": [{"kid": "k1", "kty": "RSA", "e": "AQAB", "n": n}]}).to_string();
        assert_eq!(
            parse(&access_key_for(&set, "k1")),
            json!({"ok": true, "value": {"kid": "k1", "n": n, "e": "AQAB"}})
        );
        assert_eq!(
            parse(&access_key_for(&set, "k2"))["error"]["detail"],
            "UnknownKey"
        );
    }
}
