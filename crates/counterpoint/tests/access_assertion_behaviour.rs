//! Cloudflare Access assertions (CAD-0002, FU-152): taking the token apart,
//! choosing the team key, and every check after the signature. The
//! signature itself is Web Crypto's; these tests build tokens with an
//! arbitrary 256-byte signature, since nothing here judges it. Security
//! scenarios first (D-35).

#[cfg(test)]
mod access_assertion {
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
    use counterpoint::{
        ACCESS_CLOCK_SKEW_SECS, AccessIdentity, AccessRefusal, CounterpointError,
        MAX_ACCESS_ASSERTION_BYTES, MAX_ACCESS_KEYS_BYTES, UnixSeconds, access_key_for,
        check_access_assertion, split_access_assertion,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const TEAM: &str = "https://team.example.test";
    const AUD: &str = "aud-tag-0123456789abcdef";
    const NOW: u64 = 1_765_000_000;
    const KID: &str = "a1b2c3d4e5f6";

    fn now() -> UnixSeconds {
        UnixSeconds::try_from(NOW).unwrap()
    }

    fn segment(v: &Value) -> String {
        B64.encode(serde_json::to_vec(v).unwrap())
    }

    fn token_with(header: &Value, claims: &Value) -> String {
        format!(
            "{}.{}.{}",
            segment(header),
            segment(claims),
            B64.encode([7u8; 256])
        )
    }

    fn header() -> Value {
        json!({"alg": "RS256", "kid": KID, "typ": "JWT"})
    }

    fn service_claims() -> Value {
        json!({
            "aud": [AUD],
            "iss": TEAM,
            "exp": NOW + 300,
            "nbf": NOW - 10,
            "iat": NOW - 10,
            "common_name": "0123abcd.access",
            "sub": "",
            "type": "app",
        })
    }

    fn user_claims() -> Value {
        json!({
            "aud": AUD,
            "iss": TEAM,
            "exp": NOW + 300,
            "iat": NOW - 10,
            "email": "someone@example.test",
            "sub": "user-1",
        })
    }

    fn check(claims: &Value) -> Result<AccessIdentity, CounterpointError> {
        let parts = split_access_assertion(&token_with(&header(), claims))?;
        check_access_assertion(&parts, TEAM, AUD, now())
    }

    fn refused(r: AccessRefusal) -> Result<AccessIdentity, CounterpointError> {
        Err(CounterpointError::AccessAssertionRefused(r))
    }

    fn with(mut claims: Value, key: &str, value: Value) -> Value {
        claims[key] = value;
        claims
    }

    fn without(mut claims: Value, key: &str) -> Value {
        claims.as_object_mut().unwrap().remove(key);
        claims
    }

    fn modulus(bytes: usize) -> String {
        let mut n = vec![0xc3u8; bytes];
        n[0] = 0xd1;
        B64.encode(n)
    }

    fn jwks(keys: Value) -> String {
        json!({"keys": keys, "public_cert": {"kid": KID, "cert": "x"}}).to_string()
    }

    fn rsa_key(kid: &str) -> Value {
        json!({"kid": kid, "kty": "RSA", "alg": "RS256", "use": "sig", "e": "AQAB", "n": modulus(256)})
    }

    // ------------------------------------------------------------ security

    #[test]
    fn security_given_an_alg_of_none_hs256_or_anything_but_rs256_then_the_assertion_is_refused() {
        for alg in [
            json!("none"),
            json!("HS256"),
            json!("RS512"),
            json!("rs256"),
            json!(null),
        ] {
            let h = json!({"alg": alg, "kid": KID});
            assert_eq!(
                split_access_assertion(&token_with(&h, &service_claims())),
                Err(AccessRefusal::Algorithm.into()),
                "{alg}"
            );
        }
        let no_alg = json!({"kid": KID});
        assert_eq!(
            split_access_assertion(&token_with(&no_alg, &service_claims())),
            Err(AccessRefusal::Algorithm.into())
        );
    }

    #[test]
    fn security_given_an_unsigned_or_malformed_token_then_it_is_refused_before_any_claim_is_read() {
        let good = token_with(&header(), &service_claims());
        let (h, rest) = good.split_once('.').unwrap();
        let (p, _) = rest.split_once('.').unwrap();
        for bad in [
            String::new(),
            format!("{h}.{p}"),
            format!("{h}.{p}."),
            format!("{h}.{p}.{}", B64.encode([1u8; 64])),
            format!("{h}.{p}.{}.x", B64.encode([1u8; 256])),
            format!("{h}=.{p}.{}", B64.encode([1u8; 256])),
            format!("{h}.{p}.{}", B64.encode([1u8; 256]).replace('A', "+")),
            format!(
                "{}.{p}.{}",
                segment(&json!({"alg": "RS256"})),
                B64.encode([1u8; 256])
            ),
            format!(
                "{}.{p}.{}",
                segment(&json!({"alg": "RS256", "kid": KID, "crit": ["exp"]})),
                B64.encode([1u8; 256])
            ),
            format!(
                "{}.{p}.{}",
                segment(&json!({"alg": "RS256", "kid": "a b"})),
                B64.encode([1u8; 256])
            ),
            format!(
                "{h}.{}.{}",
                segment(&json!(["not", "an", "object"])),
                B64.encode([1u8; 256])
            ),
            format!("{h}.{}.{}", B64.encode(b"not json"), B64.encode([1u8; 256])),
        ] {
            let r = split_access_assertion(&bad);
            assert!(
                matches!(
                    r,
                    Err(CounterpointError::AccessAssertionRefused(
                        AccessRefusal::Malformed
                    ))
                ),
                "{bad:?}: {r:?}"
            );
        }
    }

    #[test]
    fn security_given_an_oversized_token_then_it_is_refused_by_length_without_parsing() {
        let big = "a".repeat(MAX_ACCESS_ASSERTION_BYTES + 1);
        assert_eq!(
            split_access_assertion(&big),
            Err(CounterpointError::AccessAssertionTooLarge { len: big.len() })
        );
    }

    #[test]
    fn security_given_a_wrong_issuer_then_it_is_refused() {
        for iss in [
            "https://other.example.test",
            "https://team.example.test/",
            "",
            "http://team.example.test",
        ] {
            assert_eq!(
                check(&with(service_claims(), "iss", json!(iss))),
                refused(AccessRefusal::WrongIssuer),
                "{iss}"
            );
        }
        assert_eq!(
            check(&without(service_claims(), "iss")),
            refused(AccessRefusal::WrongIssuer)
        );
    }

    #[test]
    fn security_given_a_wrong_audience_then_it_is_refused() {
        for aud in [
            json!("other"),
            json!([]),
            json!(["other", "x"]),
            json!(format!("{AUD} ")),
        ] {
            assert_eq!(
                check(&with(service_claims(), "aud", aud.clone())),
                refused(AccessRefusal::WrongAudience),
                "{aud}"
            );
        }
        assert_eq!(
            check(&without(service_claims(), "aud")),
            refused(AccessRefusal::WrongAudience)
        );
        assert_eq!(
            check(&with(service_claims(), "aud", json!([AUD, 7]))),
            refused(AccessRefusal::Malformed)
        );
    }

    #[test]
    fn security_given_an_expired_assertion_then_it_is_refused_from_its_expiry_on() {
        assert_eq!(
            check(&with(service_claims(), "exp", json!(NOW))),
            refused(AccessRefusal::Expired)
        );
        assert_eq!(
            check(&with(service_claims(), "exp", json!(NOW - 1))),
            refused(AccessRefusal::Expired)
        );
        assert!(check(&with(service_claims(), "exp", json!(NOW + 1))).is_ok());
        assert_eq!(
            check(&without(service_claims(), "exp")),
            refused(AccessRefusal::Malformed)
        );
        assert_eq!(
            check(&with(service_claims(), "exp", json!("soon"))),
            refused(AccessRefusal::Malformed)
        );
        assert_eq!(
            check(&with(service_claims(), "exp", json!(1.5))),
            refused(AccessRefusal::Malformed)
        );
    }

    #[test]
    fn security_given_an_assertion_not_yet_valid_or_issued_in_the_future_beyond_the_skew_then_it_is_refused()
     {
        let at = NOW + ACCESS_CLOCK_SKEW_SECS;
        assert!(check(&with(service_claims(), "nbf", json!(at))).is_ok());
        assert_eq!(
            check(&with(service_claims(), "nbf", json!(at + 1))),
            refused(AccessRefusal::NotYetValid)
        );
        assert!(check(&with(service_claims(), "iat", json!(at))).is_ok());
        assert_eq!(
            check(&with(service_claims(), "iat", json!(at + 1))),
            refused(AccessRefusal::IssuedInFuture)
        );
    }

    #[test]
    fn security_given_both_a_service_token_and_an_email_or_neither_then_no_identity_is_admitted() {
        let both = with(service_claims(), "email", json!("someone@example.test"));
        assert_eq!(check(&both), refused(AccessRefusal::NoIdentity));
        let neither = without(service_claims(), "common_name");
        assert_eq!(check(&neither), refused(AccessRefusal::NoIdentity));
        let odd = with(service_claims(), "common_name", json!("id with spaces"));
        assert_eq!(check(&odd), refused(AccessRefusal::NoIdentity));
        let ctrl = with(user_claims(), "email", json!("a@b\n.test"));
        assert_eq!(check(&ctrl), refused(AccessRefusal::NoIdentity));
    }

    #[test]
    fn security_given_a_refusal_then_its_error_carries_no_claim_value() {
        let secret = "sentinel-claim-value";
        let claims = with(
            with(service_claims(), "iss", json!(secret)),
            "common_name",
            json!(secret),
        );
        let e = check(&claims).unwrap_err();
        assert!(!format!("{e:?} {e} {}", serde_json::to_string(&e).unwrap()).contains(secret));
        let parts = split_access_assertion(&token_with(&header(), &service_claims())).unwrap();
        assert!(!format!("{parts:?}").contains("common_name"));
    }

    #[test]
    fn security_given_a_team_key_set_then_only_one_unambiguous_rs256_public_key_is_chosen() {
        let set = jwks(json!([rsa_key("other"), rsa_key(KID)]));
        let key = access_key_for(&set, KID).unwrap();
        assert_eq!((key.kid.as_str(), key.e.as_str()), (KID, "AQAB"));
        assert_eq!(key.n, modulus(256));
        assert_eq!(
            access_key_for(&set, "missing"),
            Err(AccessRefusal::UnknownKey.into())
        );
        assert_eq!(
            access_key_for(&jwks(json!([rsa_key(KID), rsa_key(KID)])), KID),
            Err(AccessRefusal::AmbiguousKey.into())
        );
        let bad = |k: Value| access_key_for(&jwks(json!([k])), KID);
        let base = rsa_key(KID);
        for (member, value) in [
            ("kty", json!("EC")),
            ("alg", json!("HS256")),
            ("use", json!("enc")),
            ("e", json!("Aw")),
            ("n", json!(modulus(128))),
            ("n", json!(modulus(1024))),
            ("n", json!(format!("AA{}", &modulus(256)[2..]))),
            ("d", json!("private")),
        ] {
            let mut k = base.clone();
            k[member] = value;
            assert_eq!(bad(k), Err(AccessRefusal::BadKey.into()), "{member}");
        }
        for set in ["", "[]", "{}", r#"{"keys": {}}"#, r#"{"keys": [1]}"#] {
            assert_eq!(
                access_key_for(set, KID),
                Err(AccessRefusal::MalformedKeys.into()),
                "{set}"
            );
        }
        let big = "a".repeat(MAX_ACCESS_KEYS_BYTES + 1);
        assert_eq!(
            access_key_for(&big, KID),
            Err(CounterpointError::AccessKeysTooLarge { len: big.len() })
        );
    }

    proptest! {
        #[test]
        fn security_any_change_to_the_issuer_audience_or_a_time_across_its_boundary_is_refused(
            shift in 1u64..100_000,
            suffix in "[a-z0-9]{1,8}",
        ) {
            prop_assert_eq!(check(&with(service_claims(), "iss", json!(format!("{TEAM}{suffix}")))), refused(AccessRefusal::WrongIssuer));
            prop_assert_eq!(check(&with(service_claims(), "aud", json!([format!("{AUD}{suffix}")]))), refused(AccessRefusal::WrongAudience));
            prop_assert_eq!(check(&with(service_claims(), "exp", json!(NOW.saturating_sub(shift - 1)))), refused(AccessRefusal::Expired));
            prop_assert_eq!(check(&with(service_claims(), "nbf", json!(NOW + ACCESS_CLOCK_SKEW_SECS + shift))), refused(AccessRefusal::NotYetValid));
            prop_assert_eq!(check(&with(service_claims(), "iat", json!(NOW + ACCESS_CLOCK_SKEW_SECS + shift))), refused(AccessRefusal::IssuedInFuture));
        }
    }

    // ---------------------------------------------------------- acceptance

    #[test]
    fn given_a_service_token_assertion_then_its_client_id_is_the_identity() {
        assert_eq!(
            check(&service_claims()),
            Ok(AccessIdentity::ServiceToken {
                client_id: "0123abcd.access".to_owned()
            })
        );
    }

    #[test]
    fn given_a_user_assertion_then_the_email_is_the_identity() {
        assert_eq!(
            check(&user_claims()),
            Ok(AccessIdentity::User {
                email: "someone@example.test".to_owned()
            })
        );
    }

    #[test]
    fn given_a_token_then_split_gives_web_crypto_the_kid_the_signed_text_and_the_signature() {
        let token = token_with(&header(), &service_claims());
        let parts = split_access_assertion(&token).unwrap();
        assert_eq!(parts.kid(), KID);
        assert_eq!(parts.signature(), &[7u8; 256][..]);
        let (signed, _) = token.rsplit_once('.').unwrap();
        assert_eq!(parts.signing_input(), signed);
    }

    #[test]
    fn given_an_identity_then_it_serializes_with_its_kind() {
        let id = AccessIdentity::ServiceToken {
            client_id: "c.access".to_owned(),
        };
        assert_eq!(
            serde_json::to_value(&id).unwrap(),
            json!({"kind": "ServiceToken", "client_id": "c.access"})
        );
        let e = CounterpointError::AccessAssertionRefused(AccessRefusal::Expired);
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            json!({"type": "AccessAssertionRefused", "detail": "Expired"})
        );
    }
}
