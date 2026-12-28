//! Behaviour of Scope claims, their signing and their verification
//! (CTR-0002): one or more tests per acceptance line in `acceptance`, the
//! security lines (attacker scenarios) in `security`, and property tests in
//! `properties`. The security line "unverified claims passed to
//! authorize_call do not compile" is a `compile_fail` doc test on
//! `authorize_call`.
//!
//! Keys come from fixed seeds inside this file; the library holds none.

use counterpoint::edge::check_signed_payload;
use counterpoint::{
    CallDigest, CallTexts, ClaimsFields, CounterpointError, GrantId, Issuer, KeyId,
    MAX_SIGNED_CLAIMS_BYTES, MotifId, NamedCall, RequestId, Scope, ScopeClaims, ScopeSet,
    SignedClaims, SigningKey, Subject, SubjectId, ToolName, ToolSpec, UnixSeconds, VerifiedClaims,
    VerifyingKeySet, assemble, authorize_call, sign, signing_input, split, verify,
};

// ------------------------------------------------------------------ helpers

// Helpers sit in cfg(test) modules so the workspace lints treat them as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use ed25519_dalek::Signer;

    pub(crate) const ISSUER: &str = "https://example.test/mcp";
    pub(crate) const NOW: u64 = 1_765_000_000;
    pub(crate) const SUBJECT: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    pub(crate) const GRANT: &str = "grant-1";
    pub(crate) const REQUEST: &str = "req-1";

    pub(crate) fn issuer(s: &str) -> Issuer {
        Issuer::try_from(s).unwrap()
    }

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn kid(s: &str) -> KeyId {
        KeyId::try_from(s).unwrap()
    }

    pub(crate) fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| scope(s)).collect()
    }

    /// The digest of the texts every call in this file is sent with:
    /// arguments `{}` alone (`named_call.rs` has the cases that differ).
    pub(crate) fn digest() -> CallDigest {
        CallTexts {
            arguments: "{}",
            capabilities: None,
            request_state: None,
            input_responses: None,
        }
        .digest()
        .unwrap()
    }

    pub(crate) fn call_to(tool: &str) -> NamedCall {
        NamedCall {
            sha256: digest(),
            tool: ToolName::try_from(tool).unwrap(),
        }
    }

    /// `authorize_call` for a Motif that received the texts of [`digest`].
    pub(crate) fn authorized(
        name: &str,
        required: &str,
        verified: &VerifiedClaims,
    ) -> Result<(), CounterpointError> {
        authorize_call(&tool(name, required), verified, Some(&digest()))
    }

    /// Verified claims for a call to `name`, with `scope_items`, from the
    /// fixture's key at NOW.
    pub(crate) fn verified_call(name: &str, scope_items: &[&str]) -> VerifiedClaims {
        let audience = ToolName::try_from(name).unwrap().motif().clone();
        let claims = ScopeClaims::new(ClaimsFields {
            issuer: issuer(ISSUER),
            audience: audience.clone(),
            call: call_to(name),
            subject: Subject::Verified(SubjectId::try_from(SUBJECT).unwrap()),
            grant: GrantId::try_from(GRANT).unwrap(),
            scopes: scopes(scope_items),
            issued_at: secs(NOW),
            expires_at: secs(NOW + 30),
            request: RequestId::try_from(REQUEST).unwrap(),
        })
        .unwrap();
        verify(
            &sign(&claims, &key("k1", 1)),
            fixture_set(),
            &audience,
            secs(NOW),
        )
        .unwrap()
    }

    /// Claims as `ScopeClaims::new` judges them, for a call to the
    /// audience's Tool `say`.
    pub(crate) fn try_claims(
        issuer_url: &str,
        audience: &str,
        scope_items: &[&str],
        issued_at: u64,
        expires_at: u64,
        request: &str,
    ) -> Result<ScopeClaims, CounterpointError> {
        ScopeClaims::new(ClaimsFields {
            issuer: issuer(issuer_url),
            audience: motif(audience),
            call: call_to(&format!("{audience}.say")),
            subject: Subject::Verified(SubjectId::try_from(SUBJECT).unwrap()),
            grant: GrantId::try_from(GRANT).unwrap(),
            scopes: scopes(scope_items),
            issued_at: secs(issued_at),
            expires_at: secs(expires_at),
            request: RequestId::try_from(request).unwrap(),
        })
    }

    /// Valid claims for `audience`, issued at `issued_at` for 30 seconds.
    pub(crate) fn claims_at(audience: &str, scope_items: &[&str], issued_at: u64) -> ScopeClaims {
        try_claims(
            ISSUER,
            audience,
            scope_items,
            issued_at,
            issued_at + 30,
            REQUEST,
        )
        .unwrap()
    }

    /// The fixture: claims for the echo Motif, issued at NOW for 30 seconds.
    pub(crate) fn claims() -> ScopeClaims {
        claims_at("echo", &["echo:read"], NOW)
    }

    pub(crate) fn key(id: &str, seed: u8) -> SigningKey {
        SigningKey::from_bytes(kid(id), &[seed; 32])
    }

    pub(crate) fn key_set_for(issuer_url: &str, keys: &[&SigningKey]) -> VerifyingKeySet {
        let pairs: Vec<(KeyId, [u8; 32])> = keys
            .iter()
            .map(|k| (k.id().clone(), k.verifying_key()))
            .collect();
        VerifyingKeySet::from_pairs(issuer(issuer_url), &pairs).unwrap()
    }

    pub(crate) fn key_set(keys: &[&SigningKey]) -> VerifyingKeySet {
        key_set_for(ISSUER, keys)
    }

    pub(crate) fn pairs_result(
        pairs: &[(&str, [u8; 32])],
    ) -> Result<VerifyingKeySet, CounterpointError> {
        let pairs: Vec<(KeyId, [u8; 32])> = pairs.iter().map(|(id, b)| (kid(id), *b)).collect();
        VerifyingKeySet::from_pairs(issuer(ISSUER), &pairs)
    }

    pub(crate) fn b64(bytes: &[u8]) -> String {
        URL_SAFE_NO_PAD.encode(bytes)
    }

    pub(crate) fn unb64(s: &str) -> Vec<u8> {
        URL_SAFE_NO_PAD.decode(s).unwrap()
    }

    /// The dalek key with this seed: an outside signer, standing in for Web
    /// Crypto at the edge.
    pub(crate) fn dalek(seed: u8) -> ed25519_dalek::SigningKey {
        ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
    }

    /// `input` and a valid signature over it by the key with this seed.
    pub(crate) fn sign_text(input: &str, seed: u8) -> SignedClaims {
        let signature = dalek(seed).sign(input.as_bytes()).to_bytes();
        SignedClaims::from_wire(format!("{input}.{}", b64(&signature)))
    }

    /// Any payload bytes, validly signed under `kid` by the key with `seed`.
    pub(crate) fn sign_payload(kid: &str, payload: &[u8], seed: u8) -> SignedClaims {
        sign_text(&format!("scope-claims-v1.{kid}.{}", b64(payload)), seed)
    }

    /// The canonical JSON payload of `signed`.
    pub(crate) fn payload_of(signed: &SignedClaims) -> String {
        let segment = signed.as_str().split('.').nth(2).unwrap();
        String::from_utf8(unb64(segment)).unwrap()
    }

    /// The fixture's payload as a JSON value, for editing.
    pub(crate) fn payload_value() -> serde_json::Map<String, serde_json::Value> {
        let signed = sign(&claims(), &key("k1", 1));
        serde_json::from_str(&payload_of(&signed)).unwrap()
    }

    /// The fixture's key set: k1 (seed 1) for ISSUER, built once.
    pub(crate) fn fixture_set() -> &'static VerifyingKeySet {
        static SET: std::sync::OnceLock<VerifyingKeySet> = std::sync::OnceLock::new();
        SET.get_or_init(|| key_set(&[&key("k1", 1)]))
    }

    /// Verifies against the fixture's key set for echo at NOW.
    pub(crate) fn verify_fixture(
        signed: &SignedClaims,
    ) -> Result<VerifiedClaims, CounterpointError> {
        verify(signed, fixture_set(), &motif("echo"), secs(NOW))
    }

    /// The same checks through the edge path: split, then the payload checks.
    pub(crate) fn edge_fixture(signed: &SignedClaims) -> Result<VerifiedClaims, CounterpointError> {
        let parts = split(signed)?;
        check_signed_payload(&parts, fixture_set(), &motif("echo"), secs(NOW))
    }

    pub(crate) fn tool(name: &str, required: &str) -> ToolSpec {
        ToolSpec::new(
            counterpoint::ToolName::try_from(name).unwrap(),
            "A tool.".to_owned(),
            serde_json::json!({"type": "object"}),
            scope(required),
        )
        .unwrap()
    }

    pub(crate) fn malformed(e: &Result<VerifiedClaims, CounterpointError>) -> bool {
        matches!(e, Err(CounterpointError::MalformedClaims(_)))
    }

    // Points of small order, as 32-byte encodings.
    /// The identity point (0, 1).
    pub(crate) const IDENTITY: [u8; 32] = {
        let mut b = [0u8; 32];
        b[0] = 1;
        b
    };
    /// (sqrt(-1), 0), of order 4.
    pub(crate) const ORDER_4: [u8; 32] = [0u8; 32];
    /// A point of order 8.
    pub(crate) const ORDER_8: [u8; 32] = [
        0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f, 0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10, 0x67,
        0x0f, 0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6, 0x4e, 0xc7, 0xfd, 0x77, 0x92, 0xac,
        0x03, 0x7a,
    ];
    /// y = p (non-canonical: reduces to y = 0).
    pub(crate) const NON_CANONICAL_Y: [u8; 32] = [
        0xed, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0x7f,
    ];
    /// The identity with the sign bit set (x = 0 cannot be negative).
    pub(crate) const NEGATIVE_ZERO_X: [u8; 32] = {
        let mut b = IDENTITY;
        b[31] = 0x80;
        b
    };
    /// The base point B.
    pub(crate) const BASEPOINT: [u8; 32] = [
        0x58, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66,
        0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x66,
        0x66, 0x66,
    ];
    /// The group order L, little-endian.
    pub(crate) const L: [u8; 32] = [
        0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde,
        0x14, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x10,
    ];

    /// An honest key plus a point of order 4: canonical, not of small order,
    /// but not torsion-free.
    pub(crate) fn mixed_order_key(seed: u8) -> [u8; 32] {
        let honest = dalek(seed).verifying_key().to_edwards();
        let torsion = ed25519_dalek::VerifyingKey::from_bytes(&ORDER_4)
            .unwrap()
            .to_edwards();
        (honest + torsion).compress().to_bytes()
    }

    /// `a + b` for 256-bit little-endian numbers (no overflow for S + L).
    pub(crate) fn add_le(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
        let mut out = [0u8; 32];
        let mut carry = 0u16;
        for i in 0..32 {
            let sum = u16::from(a[i]) + u16::from(b[i]) + carry;
            out[i] = (sum & 0xff) as u8;
            carry = sum >> 8;
        }
        out
    }

    /// Reduces a 512-bit little-endian number in whatever scalar type `zero`
    /// has, by Horner's rule (keeps the test free of a direct curve crate).
    /// `_like` only names the type.
    pub(crate) fn reduce_wide<S>(bytes: &[u8], _like: S) -> S
    where
        S: From<u64> + std::ops::Mul<Output = S> + std::ops::Add<Output = S> + Copy,
    {
        let base = S::from(256);
        bytes
            .iter()
            .rev()
            .fold(S::from(0), |acc, b| acc * base + S::from(u64::from(*b)))
    }

    /// A signature over `message` by the key with this seed whose R is the
    /// identity (a small-order point): s = k * a, so the cofactorless
    /// equation [s]B = R + [k]A holds. A strict verifier refuses it.
    pub(crate) fn small_order_r_signature(message: &[u8], seed: u8) -> [u8; 64] {
        use sha2::Digest;
        let key = dalek(seed);
        let a = key.to_scalar();
        let public = key.verifying_key().to_bytes();
        let mut hasher = sha2::Sha512::new();
        hasher.update(IDENTITY);
        hasher.update(public);
        hasher.update(message);
        let hash = hasher.finalize();
        let k = reduce_wide(&hash, a);
        let s = (k * a).to_bytes();
        let mut signature = [0u8; 64];
        signature[..32].copy_from_slice(&IDENTITY);
        signature[32..].copy_from_slice(&s);
        signature
    }

    /// The signing input text and signature segment of `signed`.
    pub(crate) fn input_and_signature(signed: &SignedClaims) -> (String, [u8; 64]) {
        let (input, sig) = signed.as_str().rsplit_once('.').unwrap();
        let sig: [u8; 64] = unb64(sig).try_into().unwrap();
        (input.to_owned(), sig)
    }

    pub(crate) fn with_signature(input: &str, signature: &[u8; 64]) -> SignedClaims {
        SignedClaims::from_wire(format!("{input}.{}", b64(signature)))
    }

    /// Text that must never appear in a log line about these claims.
    pub(crate) fn secrets() -> Vec<String> {
        vec![SUBJECT.to_owned(), GRANT.to_owned()]
    }
}

// ------------------------------------------------------------- acceptance

#[cfg(test)]
mod acceptance {
    use super::*;
    use ed25519_dalek::Signer;

    // "a claim signed with a key verifies with the matching public key and
    // returns the same ScopeClaims"
    #[test]
    fn given_claims_signed_with_a_key_when_verified_with_its_public_key_then_the_same_claims_come_back()
     {
        let k1 = key("k1", 1);
        let signed = sign(&claims(), &k1);
        let verified = verify(&signed, &key_set(&[&k1]), &motif("echo"), secs(NOW)).unwrap();
        assert_eq!(verified.claims(), &claims());
        assert_eq!(verified.into_claims(), claims());
    }

    #[test]
    fn given_a_key_set_holding_several_keys_when_claims_signed_by_any_of_them_are_verified_then_they_pass()
     {
        let (k1, k2) = (key("k1", 1), key("k2", 2));
        let set = key_set(&[&k1, &k2]);
        for k in [&k1, &k2] {
            let signed = sign(&claims(), k);
            assert!(verify(&signed, &set, &motif("echo"), secs(NOW)).is_ok());
        }
    }

    // "changing any byte of the payload or signature makes verification fail"
    // (exhaustive over one claim here; the property test covers any claims)
    #[test]
    fn given_signed_claims_when_any_single_character_is_changed_then_verification_fails() {
        let signed = sign(&claims(), &key("k1", 1)).as_str().to_owned();
        for (i, original) in signed.char_indices() {
            for replacement in ['A', 'B', '.'] {
                if replacement == original {
                    continue;
                }
                let mut tampered = signed.clone();
                tampered.replace_range(i..=i, &replacement.to_string());
                let result = verify_fixture(&SignedClaims::from_wire(tampered));
                assert!(result.is_err(), "position {i} -> {replacement:?} verified");
            }
        }
    }

    // "verification fails when the claim's key id is not in the verifier's key set"
    #[test]
    fn given_claims_signed_with_a_key_the_verifier_does_not_hold_when_verified_then_unknown_key() {
        let signed = sign(&claims(), &key("k2", 2));
        assert_eq!(
            verify_fixture(&signed),
            Err(CounterpointError::UnknownKey(kid("k2")))
        );
    }

    // "verification fails when the claims' issuer is not the issuer the key
    // set was built for"
    #[test]
    fn given_claims_from_another_issuer_signed_with_a_trusted_key_when_verified_then_wrong_issuer()
    {
        let k1 = key("k1", 1);
        let other = try_claims(
            "https://other.example.test/mcp",
            "echo",
            &["echo:read"],
            NOW,
            NOW + 30,
            REQUEST,
        )
        .unwrap();
        let signed = sign(&other, &k1);
        assert_eq!(verify_fixture(&signed), Err(CounterpointError::WrongIssuer));
    }

    #[test]
    fn given_an_issuer_differing_only_by_case_or_a_trailing_slash_when_verified_then_wrong_issuer()
    {
        let k1 = key("k1", 1);
        for url in [
            "https://example.test/mcp/",
            "https://example.test/MCP",
            "https://example.test",
        ] {
            let other = try_claims(url, "echo", &["echo:read"], NOW, NOW + 30, REQUEST).unwrap();
            assert_eq!(
                verify_fixture(&sign(&other, &k1)),
                Err(CounterpointError::WrongIssuer),
                "{url}"
            );
        }
    }

    // "verification fails when the audience is a different Motif"
    #[test]
    fn given_claims_for_another_motif_when_verified_then_wrong_audience() {
        let signed = sign(&claims_at("tonic", &["tonic:read"], NOW), &key("k1", 1));
        assert_eq!(
            verify_fixture(&signed),
            Err(CounterpointError::WrongAudience {
                expected: motif("echo"),
                got: motif("tonic"),
            })
        );
    }

    // "verification fails when now is at or after expires_at, and when
    // issued_at is more than 5 seconds after now"
    #[test]
    fn given_claims_when_verified_at_expires_at_or_later_then_expired_and_one_second_before_they_pass()
     {
        let k1 = key("k1", 1);
        let set = key_set(&[&k1]);
        let signed = sign(&claims(), &k1); // expires at NOW + 30
        let at = |t: u64| verify(&signed, &set, &motif("echo"), secs(t));
        assert!(at(NOW + 29).is_ok());
        assert_eq!(at(NOW + 30), Err(CounterpointError::Expired));
        assert_eq!(at(NOW + 31), Err(CounterpointError::Expired));
        assert_eq!(at(NOW + 1_000_000), Err(CounterpointError::Expired));
    }

    #[test]
    fn given_claims_issued_in_the_future_when_verified_then_five_seconds_of_skew_pass_and_six_do_not()
     {
        let k1 = key("k1", 1);
        let set = key_set(&[&k1]);
        for (skew, ok) in [(0, true), (5, true), (6, false), (25, false)] {
            let signed = sign(&claims_at("echo", &["echo:read"], NOW + skew), &k1);
            let result = verify(&signed, &set, &motif("echo"), secs(NOW));
            if ok {
                assert!(result.is_ok(), "skew {skew}");
            } else {
                assert_eq!(
                    result,
                    Err(CounterpointError::IssuedInFuture),
                    "skew {skew}"
                );
            }
        }
    }

    // "ScopeClaims::new refuses a lifetime longer than 60 seconds or not above
    // zero, an empty Scope set, a Scope of another Motif than the audience,
    // and claims too large to sign"
    #[test]
    fn given_lifetimes_when_claims_are_built_then_one_to_sixty_seconds_pass_and_others_are_refused()
    {
        let build = |issued: u64, expires: u64| {
            try_claims(ISSUER, "echo", &["echo:read"], issued, expires, REQUEST)
        };
        assert!(build(NOW, NOW + 1).is_ok());
        assert!(build(NOW, NOW + ScopeClaims::MAX_LIFETIME_SECS).is_ok());
        assert_eq!(ScopeClaims::MAX_LIFETIME_SECS, 60);
        assert_eq!(
            build(NOW, NOW + 61).unwrap_err(),
            CounterpointError::LifetimeTooLong
        );
        assert_eq!(
            build(NOW, NOW).unwrap_err(),
            CounterpointError::EmptyLifetime
        );
        assert_eq!(
            build(NOW, NOW - 1).unwrap_err(),
            CounterpointError::EmptyLifetime
        );
        assert_eq!(
            build(NOW + 30, 0).unwrap_err(),
            CounterpointError::EmptyLifetime
        );
    }

    #[test]
    fn given_an_empty_scope_set_when_claims_are_built_then_no_scopes() {
        let result = try_claims(ISSUER, "echo", &[], NOW, NOW + 30, REQUEST);
        assert_eq!(result.unwrap_err(), CounterpointError::NoScopes);
    }

    #[test]
    fn given_a_scope_of_another_motif_when_claims_are_built_then_scope_outside_audience() {
        let result = try_claims(
            ISSUER,
            "echo",
            &["echo:read", "tonic:read"],
            NOW,
            NOW + 30,
            REQUEST,
        );
        assert_eq!(
            result.unwrap_err(),
            CounterpointError::ScopeOutsideAudience(scope("tonic:read"))
        );
    }

    #[test]
    fn given_ever_more_scopes_when_claims_are_built_then_the_largest_accepted_still_signs_within_the_limit_with_the_longest_key_id()
     {
        let longest_kid = "k".repeat(32);
        let verb = |i: usize| format!("v{i:031}"); // 32 characters, the longest verb
        let mut items: Vec<String> = Vec::new();
        let mut last_ok = None;
        for i in 0..200 {
            items.push(format!("echo:{}", verb(i)));
            let refs: Vec<&str> = items.iter().map(String::as_str).collect();
            let issuer_url = format!("https://{}.test/{}", "a".repeat(60), "p".repeat(53));
            match try_claims(&issuer_url, "echo", &refs, NOW, NOW + 60, &"r".repeat(64)) {
                Ok(c) => last_ok = Some(c),
                Err(CounterpointError::ClaimsTooLarge { len }) => {
                    assert!(len > MAX_SIGNED_CLAIMS_BYTES, "{len}");
                    break;
                }
                Err(e) => panic!("unexpected {e:?}"),
            }
        }
        let largest = last_ok.unwrap();
        assert!(largest.scopes().len() > 10, "the limit is far too low");
        assert!(largest.scopes().len() < 200, "never refused");
        let k = key(&longest_kid, 1);
        let signed = sign(&largest, &k);
        assert!(signed.as_str().len() <= MAX_SIGNED_CLAIMS_BYTES);
        assert!(
            signed.as_str().len() > MAX_SIGNED_CLAIMS_BYTES - 100,
            "bound is loose"
        );
        let issuer_url = largest.issuer().as_str().to_owned();
        let set = key_set_for(&issuer_url, &[&k]);
        assert!(verify(&signed, &set, &motif("echo"), secs(NOW)).is_ok());
    }

    #[test]
    fn given_claims_when_read_back_then_every_getter_returns_what_was_given() {
        let c = claims();
        assert_eq!(c.issuer().as_str(), ISSUER);
        assert_eq!(c.audience(), &motif("echo"));
        assert_eq!(c.subject().as_str(), SUBJECT);
        assert_eq!(c.grant().as_str(), GRANT);
        assert_eq!(c.scopes(), &scopes(&["echo:read"]));
        assert_eq!(c.issued_at(), secs(NOW));
        assert_eq!(c.expires_at(), secs(NOW + 30));
        assert_eq!(c.request().as_str(), REQUEST);
        assert_eq!(secs(NOW).get(), NOW);
    }

    // "the signed encoding is deterministic ... and the payload is the claims'
    // JSON with keys in sorted order and no whitespace, pinned by an exact
    // byte fixture"
    #[test]
    fn given_the_same_claims_and_key_when_signed_twice_then_the_bytes_are_identical() {
        let k1 = key("k1", 1);
        assert_eq!(sign(&claims(), &k1), sign(&claims(), &k1));
        assert_eq!(
            sign(&claims(), &k1),
            sign(&claims(), &key("k1", 1)),
            "a second key from the same seed"
        );
    }

    #[test]
    fn given_the_fixture_claims_when_signed_then_the_payload_and_signing_input_match_the_pinned_bytes()
     {
        let payload = concat!(
            r#"{"audience":"echo","call":{"#,
            r#""sha256":"98ee13bce9750b748b4eaaab06540232aa660a25a3115128502d235c3b05ef85","#,
            r#""tool":"echo.say"},"expires_at":1765000030,"grant":"grant-1","#,
            r#""issued_at":1765000000,"issuer":"https://example.test/mcp","#,
            r#""request":"req-1","scopes":["echo:read"],"#,
            r#""subject":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}"#
        );
        // base64url of `payload`, computed outside Rust.
        let encoded = "eyJhdWRpZW5jZSI6ImVjaG8iLCJjYWxsIjp7InNoYTI1NiI6Ijk4ZWUxM2JjZTk3NTBiNzQ4YjRlYWFhYjA2NTQwMjMyYWE2NjBhMjVhMzExNTEyODUwMmQyMzVjM2IwNWVmODUiLCJ0b29sIjoiZWNoby5zYXkifSwiZXhwaXJlc19hdCI6MTc2NTAwMDAzMCwiZ3JhbnQiOiJncmFudC0xIiwiaXNzdWVkX2F0IjoxNzY1MDAwMDAwLCJpc3N1ZXIiOiJodHRwczovL2V4YW1wbGUudGVzdC9tY3AiLCJyZXF1ZXN0IjoicmVxLTEiLCJzY29wZXMiOlsiZWNobzpyZWFkIl0sInN1YmplY3QiOiJBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBIn0";
        assert_eq!(b64(payload.as_bytes()), encoded);
        let input = format!("scope-claims-v1.k1.{encoded}");
        assert_eq!(
            signing_input(&claims(), &kid("k1")).as_bytes(),
            input.as_bytes()
        );
        let signed = sign(&claims(), &key("k1", 1));
        assert_eq!(payload_of(&signed), payload);
        let signature = dalek(1).sign(input.as_bytes()).to_bytes();
        assert_eq!(signed.as_str(), format!("{input}.{}", b64(&signature)));
        let (_, sig_segment) = signed.as_str().rsplit_once('.').unwrap();
        assert_eq!(sig_segment.len(), 86);
    }

    // "authorize_call fails when the claims do not allow the Tool's required
    // Scope, or when the Tool belongs to another Motif than the claims'
    // audience; it accepts only verified claims" (the last part is the
    // compile_fail doc test on authorize_call)
    #[test]
    fn given_verified_claims_allowing_the_tools_scope_when_authorized_then_ok() {
        let verified = verify_fixture(&sign(&claims(), &key("k1", 1))).unwrap();
        assert_eq!(authorized("echo.say", "echo:read", &verified), Ok(()));
    }

    // ... naming the Scope when it is Public (D-196) ...
    #[test]
    fn given_verified_claims_without_the_tools_public_scope_when_authorized_then_scope_not_granted()
    {
        let verified = verified_call("fugue.reply", &["fugue:read"]);
        assert_eq!(
            authorized("fugue.reply", "fugue:respond", &verified),
            Err(CounterpointError::ScopeNotGranted(scope("fugue:respond")))
        );
    }

    // ... and otherwise answering UnknownTool, as Cadence does (CTR-0005,
    // D-196: "Given a token without a Private Tool's Scope, when the Motif
    // checks verified claims with authorize_call, then it answers
    // UnknownTool, the same as Cadence").
    #[test]
    fn given_verified_claims_without_a_non_public_scope_when_authorized_then_unknown_tool() {
        let verified = verify_fixture(&sign(&claims(), &key("k1", 1))).unwrap();
        for required in ["echo:write", "echo:read_all", "echo:rea"] {
            assert_eq!(
                authorized("echo.say", required, &verified),
                Err(CounterpointError::UnknownTool(
                    counterpoint::ToolName::try_from("echo.say").unwrap()
                )),
                "{required}"
            );
        }
        for (name, required) in [
            ("fugue.edit", "fugue:write"),
            ("fugue.inbox", "fugue:read_private"),
        ] {
            let verified = verified_call(name, &["fugue:read", "fugue:respond"]);
            assert_eq!(
                authorized(name, required, &verified),
                Err(CounterpointError::UnknownTool(
                    counterpoint::ToolName::try_from(name).unwrap()
                )),
                "{required}"
            );
        }
    }

    // FUG-0019, D-463: a page call's claims pass both verify paths; the same
    // signed payload for a verified Subject, or with a Scope beside, doesn't.
    #[test]
    fn given_validly_signed_page_claims_when_verified_then_only_the_one_shape_passes() {
        let check = |subject: &str, held: &[&str]| {
            let mut v = payload_value();
            v.insert("audience".into(), "fugue".into());
            v["call"]["tool"] = "fugue.shared_draft".into();
            v.insert("grant".into(), "page".into());
            v.insert("scopes".into(), serde_json::json!(held));
            v.insert("subject".into(), subject.into());
            let text = serde_json::to_string(&v).unwrap();
            let signed = sign_payload("k1", text.as_bytes(), 1);
            let full = verify(&signed, fixture_set(), &motif("fugue"), secs(NOW));
            let parts = split(&signed).unwrap();
            let edge = check_signed_payload(&parts, fixture_set(), &motif("fugue"), secs(NOW));
            assert_eq!(full, edge);
            full
        };
        let page = check("chat", &["fugue:preview"]).unwrap();
        assert_eq!(
            authorized("fugue.shared_draft", "fugue:preview", &page),
            Ok(())
        );
        // Claims without it learn nothing: the answer of an unknown Tool.
        let read = check("chat", &["fugue:read"]).unwrap();
        assert_eq!(
            authorized("fugue.shared_draft", "fugue:preview", &read),
            Err(CounterpointError::UnknownTool(
                ToolName::try_from("fugue.shared_draft").unwrap()
            ))
        );
        for (subject, held) in [
            (SUBJECT, vec!["fugue:preview"]),
            (SUBJECT, vec!["fugue:preview", "fugue:write"]),
            ("chat", vec!["fugue:preview", "fugue:read"]),
        ] {
            assert_eq!(
                check(subject, &held),
                Err(CounterpointError::ScopesNotGrantable(scope(
                    "fugue:preview"
                ))),
                "{subject} {held:?}"
            );
        }
        // Nor does the page Grant let the chat Subject hold anything else.
        for other in ["fugue:read_private", "fugue:write", "fugue:previews"] {
            assert_eq!(
                check("chat", &[other]),
                Err(CounterpointError::ScopesNotGrantable(scope(other))),
                "{other}"
            );
        }
    }

    // CAD-0014, D-429: the same for the Owner's pages. A verified Subject on
    // their Grant with one Scope of theirs passes both verify paths, and opens
    // that Scope's Tool alone.
    #[test]
    fn given_validly_signed_owner_page_claims_when_verified_then_only_the_one_shape_passes() {
        let check = |subject: &str, grant: &str, held: &[&str]| {
            let mut v = payload_value();
            v.insert("audience".into(), "repertoire".into());
            v["call"]["tool"] = "repertoire.review_pile".into();
            v.insert("grant".into(), grant.into());
            v.insert("scopes".into(), serde_json::json!(held));
            v.insert("subject".into(), subject.into());
            let text = serde_json::to_string(&v).unwrap();
            let signed = sign_payload("k1", text.as_bytes(), 1);
            let audience = motif("repertoire");
            let full = verify(&signed, fixture_set(), &audience, secs(NOW));
            let parts = split(&signed).unwrap();
            let edge = check_signed_payload(&parts, fixture_set(), &audience, secs(NOW));
            assert_eq!(full, edge);
            full
        };
        let review = "repertoire:review";
        let pile = "repertoire.review_pile";
        let page = check(SUBJECT, "owner-page", &[review]).unwrap();
        assert_eq!(authorized(pile, review, &page), Ok(()));
        // The Owner's agents' Scope doesn't open it, nor the page's the other.
        let agent = check(SUBJECT, "grant-1", &["repertoire:curate"]).unwrap();
        for (required, held) in [(review, &agent), ("repertoire:confirmed", &page)] {
            assert_eq!(
                authorized(pile, required, held),
                Err(CounterpointError::UnknownTool(
                    ToolName::try_from(pile).unwrap()
                )),
                "{required}"
            );
        }
        for (subject, grant, held) in [
            ("chat", "owner-page", vec![review]),
            ("chat", "page", vec![review]),
            (SUBJECT, "page", vec![review]),
            (SUBJECT, "grant-1", vec![review]),
            (SUBJECT, "owner-page", vec!["repertoire:curate", review]),
        ] {
            assert_eq!(
                check(subject, grant, &held),
                Err(CounterpointError::ScopesNotGrantable(scope(review))),
                "{subject} {grant} {held:?}"
            );
        }
    }

    // CTR-0005, D-198: claims carry a Subject, a SubjectId or exactly chat,
    // and a verified Subject's canonical bytes are unchanged.
    #[test]
    fn given_claims_for_the_chat_subject_when_signed_and_verified_then_their_subject_is_chat() {
        let chat = ScopeClaims::new(ClaimsFields {
            issuer: issuer(ISSUER),
            audience: motif("echo"),
            call: call_to("echo.say"),
            subject: Subject::chat(),
            grant: GrantId::try_from(GRANT).unwrap(),
            scopes: scopes(&["echo:read"]),
            issued_at: secs(NOW),
            expires_at: secs(NOW + 30),
            request: RequestId::try_from(REQUEST).unwrap(),
        })
        .unwrap();
        let verified = verify_fixture(&sign(&chat, &key("k1", 1))).unwrap();
        assert!(verified.claims().subject().is_chat());
        assert_eq!(verified.claims().subject().verified(), None);
        let json = serde_json::to_string(&chat).unwrap();
        assert!(json.contains(r#""subject":"chat""#), "{json}");
    }

    // CTR-0005 code review round 1: "Given Scope claims whose Subject is
    // chat and that hold a Scope beyond the Public scope set, when built,
    // deserialised or verified, then they are refused naming it". A validly
    // signed payload of such claims is refused by both verify paths.
    #[test]
    fn given_validly_signed_chat_claims_holding_more_than_public_scopes_when_verified_then_not_grantable()
     {
        for (audience, held, extra) in [
            ("echo", vec!["echo:read", "echo:write"], "echo:write"),
            (
                "arpeggio",
                vec!["arpeggio:read", "arpeggio:write"],
                "arpeggio:write",
            ),
            ("fugue", vec!["fugue:read_private"], "fugue:read_private"),
            // FUG-0019, D-463: the payload's Grant isn't the page's.
            ("fugue", vec!["fugue:preview"], "fugue:preview"),
        ] {
            let mut v = payload_value();
            v.insert("audience".into(), audience.into());
            v["call"]["tool"] = format!("{audience}.say").into();
            v.insert("scopes".into(), serde_json::json!(held));
            v.insert("subject".into(), "chat".into());
            let text = serde_json::to_string(&v).unwrap();
            let signed = sign_payload("k1", text.as_bytes(), 1);
            let refused = Err(CounterpointError::ScopesNotGrantable(scope(extra)));
            assert_eq!(
                verify(&signed, fixture_set(), &motif(audience), secs(NOW)),
                refused,
                "{extra}"
            );
            let parts = split(&signed).unwrap();
            assert_eq!(
                check_signed_payload(&parts, fixture_set(), &motif(audience), secs(NOW)),
                refused,
                "{extra}"
            );
        }
    }

    #[test]
    fn given_verified_claims_for_one_motif_when_a_tool_of_another_motif_is_authorized_then_wrong_audience()
     {
        let verified = verify_fixture(&sign(&claims(), &key("k1", 1))).unwrap();
        assert_eq!(
            authorized("tonic.read", "tonic:read", &verified),
            Err(CounterpointError::WrongAudience {
                expected: motif("tonic"),
                got: motif("echo"),
            })
        );
    }

    // "Debug output of a SigningKey never contains key material"
    #[test]
    fn given_a_signing_key_when_debug_formatted_then_only_its_id_shows() {
        let seed = [0x5au8; 32];
        let k = SigningKey::from_bytes(kid("k1"), &seed);
        let debug = format!("{k:?}");
        let pretty = format!("{k:#?}");
        assert_eq!(debug, r#"SigningKey { id: KeyId("k1"), .. }"#);
        let hex: String = seed.iter().map(|b| format!("{b:02x}")).collect();
        let public = k.verifying_key();
        let public_hex: String = public.iter().map(|b| format!("{b:02x}")).collect();
        for text in [&debug, &pretty] {
            for needle in [
                hex.as_str(),
                &hex.to_uppercase(),
                &b64(&seed),
                "90, 90",
                "0x5a",
            ] {
                assert!(!text.contains(needle), "{needle} in {text}");
            }
            assert!(!text.contains(&public_hex));
            assert!(!text.contains(&b64(&public)));
        }
    }

    // "signing_input returns exactly the bytes that sign covers, so an
    // outside Ed25519 signer produces a signature verify accepts"
    #[test]
    fn given_the_signing_input_when_an_outside_signer_signs_it_then_assemble_matches_sign_and_verify_accepts()
     {
        let input = signing_input(&claims(), &kid("k1"));
        let outside = dalek(1).sign(input.as_bytes()).to_bytes();
        let assembled = assemble(&input, &outside);
        assert_eq!(assembled, sign(&claims(), &key("k1", 1)));
        assert_eq!(verify_fixture(&assembled).unwrap().into_claims(), claims());
        let parts = split(&assembled).unwrap();
        assert_eq!(parts.signing_input(), &input);
        assert_eq!(parts.signature(), &outside);
        assert_eq!(parts.kid(), &kid("k1"));
    }

    // "check_signed_payload applies every verify check except the signature
    // itself, through the same code as verify, and exists only with the edge
    // feature, which is off by default"
    #[test]
    fn given_validly_signed_inputs_when_checked_at_the_edge_then_every_result_matches_verify() {
        let k1 = key("k1", 1);
        let mut cases: Vec<SignedClaims> = vec![
            sign(&claims(), &k1),
            sign(&claims_at("tonic", &["tonic:read"], NOW), &k1),
            sign(&claims_at("echo", &["echo:read"], NOW - 30), &k1),
            sign(&claims_at("echo", &["echo:read"], NOW + 6), &k1),
            sign(
                &try_claims(
                    "https://other.example.test/mcp",
                    "echo",
                    &["echo:read"],
                    NOW,
                    NOW + 30,
                    REQUEST,
                )
                .unwrap(),
                &k1,
            ),
            sign(&claims(), &key("k2", 2)),
        ];
        let mut edit = |f: &dyn Fn(&mut serde_json::Map<String, serde_json::Value>)| {
            let mut v = payload_value();
            f(&mut v);
            cases.push(sign_payload(
                "k1",
                serde_json::to_string(&v).unwrap().as_bytes(),
                1,
            ));
        };
        edit(&|v| {
            v.insert("alg".into(), "none".into());
        });
        edit(&|v| {
            v.remove("issuer");
        });
        edit(&|v| {
            v.insert("expires_at".into(), (NOW + 61).into());
        });
        edit(&|v| {
            v.insert("scopes".into(), serde_json::json!([]));
        });
        edit(&|v| {
            v.insert(
                "scopes".into(),
                serde_json::json!(["echo:read", "tonic:read"]),
            );
        });
        edit(&|v| {
            v.insert(
                "scopes".into(),
                serde_json::json!(["echo:write", "echo:read"]),
            );
        });
        edit(&|v| {
            v.insert("issued_at".into(), (1u64 << 53).into());
        });
        edit(&|v| {
            v.insert("subject".into(), "not a subject".into());
        });
        cases.push(sign_payload("k1", b"{}", 1));
        cases.push(sign_payload("k1", b"not json", 1));
        cases.push(sign_payload(
            "k1",
            payload_of(&sign(&claims(), &k1))
                .replace(",", ", ")
                .as_bytes(),
            1,
        ));
        let mut distinct = std::collections::BTreeSet::new();
        for signed in &cases {
            let native = verify_fixture(signed);
            assert_eq!(edge_fixture(signed), native, "{}", signed.as_str());
            distinct.insert(format!("{native:?}").chars().take(24).collect::<String>());
        }
        assert!(
            distinct.len() >= 8,
            "the table should reach many checks: {distinct:?}"
        );
    }

    #[test]
    fn given_a_bad_signature_when_checked_at_the_edge_then_only_verify_refuses_it() {
        let signed = sign(&claims(), &key("k1", 1));
        let (input, mut sig) = input_and_signature(&signed);
        sig[0] ^= 1;
        let forged = with_signature(&input, &sig);
        assert_eq!(
            verify_fixture(&forged),
            Err(CounterpointError::BadSignature)
        );
        // The edge checks everything but the signature, which the platform
        // verifies first.
        assert!(edge_fixture(&forged).is_ok());
    }

    #[test]
    fn the_edge_feature_is_not_on_by_default() {
        let manifest = include_str!("../Cargo.toml");
        let mut in_features = false;
        let mut saw_edge = false;
        for line in manifest.lines() {
            let line = line.trim();
            if line.starts_with('[') {
                in_features = line == "[features]";
                continue;
            }
            if in_features && line.starts_with("default") {
                assert!(!line.contains("edge"), "edge is a default feature: {line}");
            }
            if in_features && line.starts_with("edge") {
                saw_edge = true;
            }
        }
        assert!(saw_edge, "the edge feature is declared");
        assert!(!manifest.contains("default = [\"edge\""));
    }

    // "VerifyingKeySet refuses an empty list, a repeated key id, one key under
    // two ids, and any key that is non-canonical, of small order or not
    // torsion-free"
    #[test]
    fn given_an_empty_list_when_a_key_set_is_built_then_empty_key_set() {
        assert_eq!(pairs_result(&[]), Err(CounterpointError::EmptyKeySet));
    }

    #[test]
    fn given_a_repeated_key_id_or_one_key_under_two_ids_when_a_key_set_is_built_then_duplicate_key()
    {
        let (a, b) = (key("a", 1).verifying_key(), key("b", 2).verifying_key());
        assert_eq!(
            pairs_result(&[("a", a), ("a", b)]),
            Err(CounterpointError::DuplicateKey(kid("a")))
        );
        assert_eq!(
            pairs_result(&[("a", a), ("b", a)]),
            Err(CounterpointError::DuplicateKey(kid("b")))
        );
    }

    #[test]
    fn given_weak_or_non_canonical_keys_when_a_key_set_is_built_then_weak_verifying_key() {
        let cases = [
            ("identity", IDENTITY),
            ("order-4", ORDER_4),
            ("order-8", ORDER_8),
            ("non-canonical-y", NON_CANONICAL_Y),
            ("negative-zero-x", NEGATIVE_ZERO_X),
            ("mixed-order", mixed_order_key(3)),
        ];
        for (id, bytes) in cases {
            let honest = key("honest", 1).verifying_key();
            assert_eq!(
                pairs_result(&[("honest", honest), (id, bytes)]),
                Err(CounterpointError::WeakVerifyingKey(kid(id))),
                "{id}"
            );
        }
    }

    #[test]
    fn the_mixed_order_vector_is_canonical_and_not_of_small_order() {
        let bytes = mixed_order_key(3);
        let point = ed25519_dalek::VerifyingKey::from_bytes(&bytes).unwrap();
        assert!(!point.is_weak());
        assert_eq!(point.to_edwards().compress().to_bytes(), bytes);
        assert!(!point.to_edwards().is_torsion_free());
    }

    #[test]
    fn given_bytes_that_are_not_a_point_when_a_key_set_is_built_then_weak_verifying_key() {
        // y = 2 has no x on the curve.
        let mut bytes = [0u8; 32];
        bytes[0] = 2;
        assert!(ed25519_dalek::VerifyingKey::from_bytes(&bytes).is_err());
        assert_eq!(
            pairs_result(&[("bad", bytes)]),
            Err(CounterpointError::WeakVerifyingKey(kid("bad")))
        );
    }

    #[test]
    fn given_honest_keys_when_a_key_set_is_built_then_it_holds_them_under_their_issuer() {
        let (a, b) = (key("a", 1), key("b", 2));
        let set = key_set(&[&a, &b]);
        assert_eq!(set.issuer().as_str(), ISSUER);
        let ids: Vec<&KeyId> = set.key_ids().collect();
        assert_eq!(ids, vec![&kid("a"), &kid("b")]);
        let debug = format!("{set:?}");
        assert!(debug.contains("\"a\"") && debug.contains(ISSUER), "{debug}");
    }
}

// ---------------------------------------------------------------- security

#[cfg(test)]
mod security {
    use super::*;
    use ed25519_dalek::Verifier;

    // "Given an attacker swaps the key id for another key the verifier also
    // trusts, when the claims are verified, then the signature fails because
    // it covers the key id"
    #[test]
    fn given_an_attacker_swaps_the_key_id_for_another_trusted_key_when_verified_then_bad_signature()
    {
        let (k1, k2) = (key("k1", 1), key("k2", 2));
        let signed = sign(&claims(), &k1);
        let swapped = signed.as_str().replacen(".k1.", ".k2.", 1);
        let result = verify(
            &SignedClaims::from_wire(swapped),
            &key_set(&[&k1, &k2]),
            &motif("echo"),
            secs(NOW),
        );
        assert_eq!(result, Err(CounterpointError::BadSignature));
    }

    #[test]
    fn given_an_attacker_swaps_the_key_id_and_both_keys_share_a_secret_when_verified_then_bad_signature()
     {
        // Even the same key under a second id can't be reached by renaming:
        // the set refuses one key under two ids, and the id is signed.
        let k1 = key("k1", 1);
        let signed = sign(&claims(), &k1);
        let swapped = signed.as_str().replacen(".k1.", ".k3.", 1);
        let set = key_set(&[&k1, &key("k3", 3)]);
        assert_eq!(
            verify(
                &SignedClaims::from_wire(swapped),
                &set,
                &motif("echo"),
                secs(NOW)
            ),
            Err(CounterpointError::BadSignature)
        );
    }

    // "Given claims signed for one Motif, when they are replayed to another
    // Motif within their lifetime, then they are rejected as the wrong
    // audience"
    #[test]
    fn given_claims_signed_for_one_motif_when_replayed_to_another_then_wrong_audience() {
        let k1 = key("k1", 1);
        let signed = sign(&claims(), &k1); // for echo
        let result = verify(&signed, &key_set(&[&k1]), &motif("tonic"), secs(NOW + 1));
        assert_eq!(
            result,
            Err(CounterpointError::WrongAudience {
                expected: motif("tonic"),
                got: motif("echo"),
            })
        );
    }

    // "Given a signed claims string with an extra segment, an algorithm field,
    // any unknown or duplicate JSON key, or a type tag other than
    // scope-claims-v1, when it is verified, then it is rejected"
    #[test]
    fn given_an_extra_or_missing_segment_when_verified_then_malformed() {
        let signed = sign(&claims(), &key("k1", 1)).as_str().to_owned();
        let (input, sig) = signed.rsplit_once('.').unwrap();
        let without_tag = signed.replacen("scope-claims-v1.", "", 1);
        let shapes = [
            format!("{signed}.x"),
            format!("{input}.{sig}.{sig}"),
            format!("x.{signed}"),
            input.to_owned(),
            without_tag,
            format!("{signed}."),
            format!(".{signed}"),
            signed.replacen(".k1.", ".k1..", 1),
            String::new(),
            ".".to_owned(),
            "...".to_owned(),
        ];
        for shape in shapes {
            let result = verify_fixture(&SignedClaims::from_wire(shape.clone()));
            assert!(malformed(&result), "{shape:?}: {result:?}");
        }
    }

    #[test]
    fn given_another_type_tag_validly_signed_when_verified_then_malformed() {
        let payload = payload_of(&sign(&claims(), &key("k1", 1)));
        for tag in [
            "scope-claims-v2",
            "Scope-claims-v1",
            "scope-claims-v1 ",
            "jwt",
            "tonic-v1",
            "",
        ] {
            let input = format!("{tag}.k1.{}", b64(payload.as_bytes()));
            let result = verify_fixture(&sign_text(&input, 1));
            assert!(malformed(&result), "{tag:?}: {result:?}");
            assert_eq!(edge_fixture(&sign_text(&input, 1)), result);
        }
    }

    #[test]
    fn given_an_algorithm_field_or_an_unknown_key_validly_signed_when_verified_then_malformed() {
        for (field, value) in [
            ("alg", serde_json::json!("none")),
            ("alg", serde_json::json!("EdDSA")),
            ("typ", serde_json::json!("JWT")),
            ("kid", serde_json::json!("k2")),
            ("aud", serde_json::json!("tonic")),
            ("scope", serde_json::json!("tonic:read")),
        ] {
            let mut v = payload_value();
            v.insert(field.to_owned(), value);
            let text = serde_json::to_string(&v).unwrap();
            let result = verify_fixture(&sign_payload("k1", text.as_bytes(), 1));
            assert!(malformed(&result), "{field}: {result:?}");
        }
    }

    #[test]
    fn given_a_duplicate_json_key_validly_signed_when_verified_then_malformed() {
        let payload = payload_of(&sign(&claims(), &key("k1", 1)));
        let duplicated = [
            payload.replacen(
                r#""audience":"echo","#,
                r#""audience":"echo","audience":"echo","#,
                1,
            ),
            payload.replacen(
                r#""audience":"echo","#,
                r#""audience":"tonic","audience":"echo","#,
                1,
            ),
            payload.replacen(
                '}',
                r#","subject":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}"#,
                1,
            ),
        ];
        for text in duplicated {
            assert_ne!(text, payload);
            let result = verify_fixture(&sign_payload("k1", text.as_bytes(), 1));
            assert!(malformed(&result), "{text}: {result:?}");
        }
    }

    // "Given a valid payload re-encoded with padding or the standard base64
    // alphabet, when it is verified, then it is rejected as non-canonical"
    #[test]
    fn given_a_payload_re_encoded_with_padding_when_verified_then_rejected_even_if_validly_signed()
    {
        use base64::Engine;
        let signed = sign(&claims(), &key("k1", 1));
        let payload = payload_of(&signed);
        assert_ne!(payload.len() % 3, 0, "the fixture needs padding");
        let padded = base64::engine::general_purpose::URL_SAFE.encode(payload.as_bytes());
        assert!(padded.ends_with('='));
        let input = format!("scope-claims-v1.k1.{padded}");
        // Re-encoded without a fresh signature: refused.
        let (_, sig) = input_and_signature(&signed);
        assert!(verify_fixture(&with_signature(&input, &sig)).is_err());
        // Even validly signed by a trusted key: refused as non-canonical.
        assert!(malformed(&verify_fixture(&sign_text(&input, 1))));
        // A padded signature segment too.
        let padded_sig = format!(
            "{}.{}",
            signed.as_str().rsplit_once('.').unwrap().0,
            base64::engine::general_purpose::URL_SAFE.encode(sig)
        );
        assert!(malformed(&verify_fixture(&SignedClaims::from_wire(
            padded_sig
        ))));
    }

    #[test]
    fn given_a_payload_re_encoded_with_the_standard_alphabet_when_verified_then_rejected_even_if_validly_signed()
     {
        use base64::Engine;
        // ASCII JSON reaches base64url's - or _ only through `>`, `?`, `~` or
        // DEL as the third byte of a group: put a `~` in the issuer's path
        // and shift it until it lands there.
        let k1 = key("k1", 1);
        let (issuer_url, claims, encoded) = (0..3)
            .find_map(|n| {
                let url = format!("https://example.test/{}~", "a".repeat(n));
                let c = try_claims(&url, "echo", &["echo:read"], NOW, NOW + 30, REQUEST).unwrap();
                let segment = sign(&c, &k1).as_str().split('.').nth(2).unwrap().to_owned();
                (segment.contains('-') || segment.contains('_')).then_some((url, c, segment))
            })
            .unwrap();
        let standard = base64::engine::general_purpose::STANDARD_NO_PAD.encode(unb64(&encoded));
        assert_ne!(standard, encoded);
        let set = key_set_for(&issuer_url, &[&k1]);
        let check = |signed: &SignedClaims| verify(signed, &set, &motif("echo"), secs(NOW));
        let input = format!("scope-claims-v1.k1.{standard}");
        assert!(malformed(&check(&sign_text(&input, 1))));
        // The canonical form of the same claims passes.
        assert!(check(&sign(&claims, &k1)).is_ok());
    }

    #[test]
    fn given_non_zero_trailing_bits_in_the_payload_when_verified_then_rejected_even_if_validly_signed()
     {
        let request = "req-100";
        let claims = try_claims(ISSUER, "echo", &["echo:read"], NOW, NOW + 30, request).unwrap();
        let signed = sign(&claims, &key("k1", 1));
        let encoded = signed.as_str().split('.').nth(2).unwrap().to_owned();
        // 322 bytes: the last character carries 2 data bits and 4 spare bits.
        let last = encoded.chars().last().unwrap();
        assert_eq!(last, 'Q');
        let mut changed = encoded.clone();
        changed.pop();
        changed.push('R'); // same data bits, a spare bit set
        assert_eq!(unb64_lax(&changed), unb64(&encoded));
        let input = format!("scope-claims-v1.k1.{changed}");
        assert!(malformed(&verify_fixture(&sign_text(&input, 1))));
    }

    #[cfg(test)]
    fn unb64_lax(s: &str) -> Vec<u8> {
        use base64::Engine;
        let lax = base64::engine::GeneralPurpose::new(
            &base64::alphabet::URL_SAFE,
            base64::engine::general_purpose::NO_PAD.with_decode_allow_trailing_bits(true),
        );
        lax.decode(s).unwrap()
    }

    #[test]
    fn given_a_signature_segment_of_the_wrong_length_when_verified_then_malformed() {
        let signed = sign(&claims(), &key("k1", 1));
        let (input, sig) = input_and_signature(&signed);
        for bad in [
            format!("{input}.{}", b64(&sig[..63])),
            format!("{input}.{}A", b64(&sig)),
            format!("{input}.{}", b64(&[sig.as_slice(), &[0]].concat())),
            format!("{input}."),
        ] {
            assert!(
                malformed(&verify_fixture(&SignedClaims::from_wire(bad.clone()))),
                "{bad}"
            );
        }
    }

    // "Given a signature that only a non-strict Ed25519 check would accept
    // (small-order key, malleable signature), when it is verified, then it is
    // rejected"
    #[test]
    fn given_the_identity_key_and_r_equals_b_s_equals_one_when_a_key_set_is_built_then_it_is_refused()
     {
        // The vector: under the identity key, R = B, S = 1 satisfies the
        // cofactorless equation for any message, so a lax verifier accepts it.
        let mut forged = [0u8; 64];
        forged[..32].copy_from_slice(&BASEPOINT);
        forged[32] = 1;
        let identity = ed25519_dalek::VerifyingKey::from_bytes(&IDENTITY).unwrap();
        let signature = ed25519_dalek::Signature::from_bytes(&forged);
        assert!(identity.verify(b"any message at all", &signature).is_ok());
        assert!(
            identity
                .verify_strict(b"any message at all", &signature)
                .is_err()
        );
        // We never trust such a key in the first place.
        assert_eq!(
            pairs_result(&[("k1", IDENTITY)]),
            Err(CounterpointError::WeakVerifyingKey(kid("k1")))
        );
    }

    #[test]
    fn given_a_signature_with_a_small_order_r_under_a_trusted_key_when_verified_then_bad_signature()
    {
        let input = signing_input(&claims(), &kid("k1"));
        let signature = small_order_r_signature(input.as_bytes(), 1);
        // A lax (cofactorless, non-strict) verifier accepts it ...
        let lax = ed25519_dalek::Signature::from_bytes(&signature);
        assert!(
            dalek(1)
                .verifying_key()
                .verify(input.as_bytes(), &lax)
                .is_ok()
        );
        // ... and Counterpoint refuses it.
        let signed = assemble(&input, &signature);
        assert_eq!(
            verify_fixture(&signed),
            Err(CounterpointError::BadSignature)
        );
    }

    #[test]
    fn given_a_malleated_signature_with_s_plus_l_when_verified_then_bad_signature() {
        let signed = sign(&claims(), &key("k1", 1));
        let (input, sig) = input_and_signature(&signed);
        let s: [u8; 32] = sig[32..].try_into().unwrap();
        let mut malleated = sig;
        malleated[32..].copy_from_slice(&add_le(&s, &L));
        assert_ne!(malleated, sig);
        assert_eq!(
            verify_fixture(&with_signature(&input, &malleated)),
            Err(CounterpointError::BadSignature)
        );
    }

    // "Given a signed claims string longer than 4 KiB, when it is verified,
    // then it is rejected before any decoding"
    #[test]
    fn given_a_string_over_four_kib_when_verified_then_too_large_before_anything_else() {
        assert_eq!(MAX_SIGNED_CLAIMS_BYTES, 4096);
        // Malformed in every other way too: the size is what's reported.
        for over in ["x".repeat(4097), "é".repeat(2049), ".".repeat(100_000)] {
            let len = over.len();
            assert_eq!(
                verify_fixture(&SignedClaims::from_wire(over.clone())),
                Err(CounterpointError::ClaimsTooLarge { len })
            );
            assert_eq!(
                split(&SignedClaims::from_wire(over)).unwrap_err(),
                CounterpointError::ClaimsTooLarge { len }
            );
        }
        // At exactly the limit, the other checks run.
        let at_limit = "x".repeat(4096);
        assert!(malformed(&verify_fixture(&SignedClaims::from_wire(
            at_limit
        ))));
    }

    #[test]
    fn given_a_validly_signed_payload_padded_past_four_kib_when_verified_then_too_large() {
        let payload = payload_of(&sign(&claims(), &key("k1", 1)));
        let padded = payload.replacen('{', &format!("{{{}", " ".repeat(3200)), 1);
        let signed = sign_payload("k1", padded.as_bytes(), 1);
        let len = signed.as_str().len();
        assert!(len > 4096);
        assert_eq!(
            verify_fixture(&signed),
            Err(CounterpointError::ClaimsTooLarge { len })
        );
    }

    #[test]
    fn given_non_ascii_when_verified_then_malformed() {
        let signed = sign(&claims(), &key("k1", 1));
        let non_ascii = signed.as_str().replacen(".k1.", ".k\u{0131}.", 1);
        assert!(malformed(&verify_fixture(&SignedClaims::from_wire(
            non_ascii
        ))));
    }

    // "Given a Motif's key set is built from a small-order public key ...,
    // when the set is built, then it is refused, so neither native nor edge
    // verification can ever trust it"
    #[test]
    fn given_small_order_public_keys_when_a_key_set_is_built_then_each_is_refused() {
        for bytes in [IDENTITY, ORDER_4, ORDER_8] {
            assert!(
                ed25519_dalek::VerifyingKey::from_bytes(&bytes)
                    .unwrap()
                    .is_weak()
            );
            assert_eq!(
                pairs_result(&[("weak", bytes)]),
                Err(CounterpointError::WeakVerifyingKey(kid("weak")))
            );
        }
    }

    // "Given claims validly signed by staging's Cadence, when presented to the
    // production Motif with the same Motif id, then they are refused (unknown
    // key, or wrong issuer if the key id collides)"
    #[test]
    fn given_claims_signed_by_staging_when_presented_to_production_then_they_are_refused() {
        const STAGING: &str = "https://staging.example.test/mcp";
        let staging_key = key("k1", 1);
        let staging_claims =
            try_claims(STAGING, "echo", &["echo:read"], NOW, NOW + 30, REQUEST).unwrap();
        let signed = sign(&staging_claims, &staging_key);
        let at_production = |set: &VerifyingKeySet| verify(&signed, set, &motif("echo"), secs(NOW));
        // Staging accepts its own claims.
        assert!(at_production(&key_set_for(STAGING, &[&staging_key])).is_ok());
        // Production's own key under another id: unknown key.
        assert_eq!(
            at_production(&key_set(&[&key("prod-1", 9)])),
            Err(CounterpointError::UnknownKey(kid("k1")))
        );
        // Production's key under the same id: the signature fails.
        assert_eq!(
            at_production(&key_set(&[&key("k1", 9)])),
            Err(CounterpointError::BadSignature)
        );
        // Even if production were misconfigured with staging's public key,
        // the issuer the set is bound to refuses it.
        assert_eq!(
            at_production(&key_set(&[&staging_key])),
            Err(CounterpointError::WrongIssuer)
        );
    }

    // "Given a payload with the same claims but whitespace, reordered keys or
    // a unicode escape, validly signed with a trusted key, when verified, then
    // it is refused as non-canonical"
    #[test]
    fn given_non_canonical_json_of_the_same_claims_validly_signed_when_verified_then_malformed() {
        let payload = payload_of(&sign(&claims(), &key("k1", 1)));
        let reordered = {
            let v: serde_json::Value = serde_json::from_str(&payload).unwrap();
            let o = v.as_object().unwrap();
            let mut parts: Vec<String> = o
                .iter()
                .map(|(k, v)| format!("{}:{}", serde_json::to_string(k).unwrap(), v))
                .collect();
            parts.reverse();
            format!("{{{}}}", parts.join(","))
        };
        let variants = [
            format!(" {payload}"),
            format!("{payload}\n"),
            payload.replacen(':', ": ", 1),
            payload.replacen(',', " ,", 1),
            reordered,
            payload.replacen("echo", "\\u0065cho", 1),
            payload.replacen("\"grant-1\"", "\"grant\\u002d1\"", 1),
            payload.replacen(
                "https://example.test/mcp",
                "https:\\/\\/example.test\\/mcp",
                1,
            ),
            payload.replacen("1765000030", "1765000030.0", 1),
            payload.replacen("1765000030", "1.76500003e9", 1),
            payload.replacen("1765000000", "01765000000", 1),
        ];
        for text in variants {
            assert_ne!(text, payload);
            let result = verify_fixture(&sign_payload("k1", text.as_bytes(), 1));
            assert!(malformed(&result), "{text}: {result:?}");
        }
    }

    #[test]
    fn given_scopes_out_of_order_or_repeated_validly_signed_when_verified_then_refused() {
        for scopes in [
            serde_json::json!(["echo:write", "echo:read"]),
            serde_json::json!(["echo:read", "echo:read"]),
        ] {
            let mut v = payload_value();
            v.insert("scopes".into(), scopes.clone());
            let text = serde_json::to_string(&v).unwrap();
            let result = verify_fixture(&sign_payload("k1", text.as_bytes(), 1));
            assert!(result.is_err(), "{scopes}");
        }
    }

    #[test]
    fn given_a_lifetime_over_sixty_or_a_scope_of_another_motif_validly_signed_when_verified_then_refused()
     {
        let mut v = payload_value();
        v.insert("expires_at".into(), (NOW + 61).into());
        let text = serde_json::to_string(&v).unwrap();
        assert_eq!(
            verify_fixture(&sign_payload("k1", text.as_bytes(), 1)),
            Err(CounterpointError::LifetimeTooLong)
        );
        let mut v = payload_value();
        v.insert(
            "scopes".into(),
            serde_json::json!(["echo:read", "tonic:read"]),
        );
        let text = serde_json::to_string(&v).unwrap();
        assert_eq!(
            verify_fixture(&sign_payload("k1", text.as_bytes(), 1)),
            Err(CounterpointError::ScopeOutsideAudience(scope("tonic:read")))
        );
    }

    // "Given a timestamp above 2^53 - 1 or an issued_at + 5 that would
    // overflow, when claims are verified, then they are refused without
    // panicking"
    #[test]
    fn given_a_timestamp_above_two_to_the_fifty_three_when_built_or_verified_then_time_out_of_range()
     {
        let max = UnixSeconds::MAX.get();
        assert_eq!(max, (1u64 << 53) - 1);
        assert!(UnixSeconds::try_from(max).is_ok());
        for bad in [max + 1, u64::MAX] {
            assert_eq!(
                UnixSeconds::try_from(bad),
                Err(CounterpointError::TimeOutOfRange)
            );
            for field in ["issued_at", "expires_at"] {
                let mut v = payload_value();
                v.insert(field.into(), bad.into());
                let text = serde_json::to_string(&v).unwrap();
                assert_eq!(
                    verify_fixture(&sign_payload("k1", text.as_bytes(), 1)),
                    Err(CounterpointError::TimeOutOfRange),
                    "{field} = {bad}"
                );
            }
        }
        let mut v = payload_value();
        v.insert("issued_at".into(), serde_json::json!(-1));
        let text = serde_json::to_string(&v).unwrap();
        assert!(malformed(&verify_fixture(&sign_payload(
            "k1",
            text.as_bytes(),
            1
        ))));
    }

    #[test]
    fn given_times_at_the_top_of_the_range_when_verified_then_nothing_panics() {
        let max = UnixSeconds::MAX.get();
        let k1 = key("k1", 1);
        let set = key_set(&[&k1]);
        let late = try_claims(ISSUER, "echo", &["echo:read"], max - 60, max, REQUEST).unwrap();
        let signed = sign(&late, &k1);
        for now in [0, max - 66, max - 65, max - 60, max - 1, max] {
            let _ = verify(&signed, &set, &motif("echo"), secs(now));
        }
        assert_eq!(
            verify(&signed, &set, &motif("echo"), secs(max)),
            Err(CounterpointError::Expired)
        );
        assert_eq!(
            verify(&signed, &set, &motif("echo"), secs(max - 66)),
            Err(CounterpointError::IssuedInFuture)
        );
        assert!(verify(&signed, &set, &motif("echo"), secs(max - 65)).is_ok());
    }

    // Leakage (abuse cases): no error a verifier can produce shows the
    // Subject, the Grant, the payload or a key.
    #[test]
    fn given_every_refusal_when_displayed_then_no_subject_grant_payload_or_key_shows() {
        let k1 = key("k1", 1);
        let signed = sign(&claims(), &k1);
        let payload_b64 = signed.as_str().split('.').nth(2).unwrap().to_owned();
        let mut errors: Vec<CounterpointError> = Vec::new();
        let mut v = payload_value();
        v.insert("subject".into(), format!("{SUBJECT}x").into());
        errors.push(
            verify_fixture(&sign_payload(
                "k1",
                serde_json::to_string(&v).unwrap().as_bytes(),
                1,
            ))
            .unwrap_err(),
        );
        let mut v = payload_value();
        v.insert("grant".into(), "grant 1".into());
        errors.push(
            verify_fixture(&sign_payload(
                "k1",
                serde_json::to_string(&v).unwrap().as_bytes(),
                1,
            ))
            .unwrap_err(),
        );
        errors.push(verify(&signed, &key_set(&[&k1]), &motif("tonic"), secs(NOW)).unwrap_err());
        errors.push(verify(&signed, &key_set(&[&k1]), &motif("echo"), secs(NOW + 99)).unwrap_err());
        errors.push(
            verify_fixture(&SignedClaims::from_wire(
                signed.as_str().replacen("k1", "K1", 1),
            ))
            .unwrap_err(),
        );
        errors.push(verify_fixture(&sign_payload("k1", b"{\"subject\":\"AAAA\"", 1)).unwrap_err());
        for e in &errors {
            for text in [e.to_string(), format!("{e:?}")] {
                for s in secrets() {
                    assert!(!text.contains(&s), "{s} in {text}");
                }
                assert!(!text.contains(&payload_b64[..20]), "payload in {text}");
                assert!(!text.contains("K1"), "attacker key id echoed in {text}");
            }
        }
    }
}

// -------------------------------------------------------------- properties

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    fn name() -> impl Strategy<Value = String> {
        "[a-z][a-z0-9_]{0,31}"
    }

    fn opaque() -> impl Strategy<Value = String> {
        "[A-Za-z0-9_-]{1,64}"
    }

    fn subject() -> impl Strategy<Value = String> {
        "[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]"
    }

    fn issuer_url() -> impl Strategy<Value = String> {
        "https://[a-z0-9.-]{1,40}(/[A-Za-z0-9._~/-]{0,40})?"
    }

    fn any_claims() -> impl Strategy<Value = ScopeClaims> {
        (
            issuer_url(),
            name(),
            subject(),
            opaque(),
            proptest::collection::btree_set(name(), 1..6),
            0..UnixSeconds::MAX.get() - 60,
            1u64..=60,
            opaque(),
        )
            .prop_map(|(iss, aud, sub, grant, verbs, issued, life, req)| {
                let audience = MotifId::try_from(aud.as_str()).unwrap();
                let set: ScopeSet = verbs
                    .iter()
                    .map(|v| Scope::try_from(format!("{aud}:{v}").as_str()).unwrap())
                    .collect();
                ScopeClaims::new(ClaimsFields {
                    issuer: Issuer::try_from(iss.as_str()).unwrap(),
                    audience,
                    call: call_to(&format!("{aud}.say")),
                    subject: Subject::Verified(SubjectId::try_from(sub.as_str()).unwrap()),
                    grant: GrantId::try_from(grant.as_str()).unwrap(),
                    scopes: set,
                    issued_at: secs(issued),
                    expires_at: secs(issued + life),
                    request: RequestId::try_from(req.as_str()).unwrap(),
                })
                .unwrap()
            })
    }

    fn set_for(claims: &ScopeClaims, k: &SigningKey) -> VerifyingKeySet {
        key_set_for(claims.issuer().as_str(), &[k])
    }

    proptest! {
        #[test]
        fn any_valid_claims_round_trip_through_sign_and_verify(c in any_claims(), seed in any::<u8>()) {
            let k = key("k1", seed);
            let signed = sign(&c, &k);
            prop_assert!(signed.as_str().len() <= MAX_SIGNED_CLAIMS_BYTES);
            let verified = verify(&signed, &set_for(&c, &k), c.audience(), c.issued_at()).unwrap();
            prop_assert_eq!(verified.into_claims(), c);
        }

        #[test]
        fn any_single_byte_change_makes_verification_fail(
            c in any_claims(),
            position in any::<prop::sample::Index>(),
            byte in any::<u8>(),
        ) {
            let k = key("k1", 7);
            let signed = sign(&c, &k);
            let mut bytes = signed.as_str().as_bytes().to_vec();
            let i = position.index(bytes.len());
            prop_assume!(bytes[i] != byte);
            bytes[i] = byte;
            if let Ok(text) = String::from_utf8(bytes) {
                let result = verify(&SignedClaims::from_wire(text), &set_for(&c, &k), c.audience(), c.issued_at());
                prop_assert!(result.is_err());
            }
        }

        #[test]
        fn signing_is_deterministic(c in any_claims(), seed in any::<u8>()) {
            prop_assert_eq!(sign(&c, &key("k1", seed)), sign(&c, &key("k1", seed)));
        }

        #[test]
        fn the_edge_path_agrees_with_verify_on_any_validly_signed_claims(
            c in any_claims(),
            audience in name(),
            now in 0..UnixSeconds::MAX.get(),
        ) {
            let k = key("k1", 3);
            let signed = sign(&c, &k);
            let set = set_for(&c, &k);
            let audience = MotifId::try_from(audience.as_str()).unwrap();
            for aud in [&audience, c.audience()] {
                for t in [now, c.issued_at().get(), c.expires_at().get()] {
                    let native = verify(&signed, &set, aud, secs(t));
                    let edge = check_signed_payload(&split(&signed).unwrap(), &set, aud, secs(t));
                    prop_assert_eq!(native, edge);
                }
            }
        }

        #[test]
        fn verify_never_panics_on_any_string(s in ".{0,300}") {
            let _ = verify_fixture(&SignedClaims::from_wire(s.clone()));
            let _ = split(&SignedClaims::from_wire(s));
        }

        #[test]
        fn verify_never_panics_on_well_shaped_strings(
            tag in "[a-z-]{0,20}",
            kid in "[a-z0-9-]{0,40}",
            payload in "[A-Za-z0-9_=+/-]{0,200}",
            sig in "[A-Za-z0-9_=+/-]{0,100}",
        ) {
            for t in [tag.as_str(), "scope-claims-v1"] {
                let s = format!("{t}.{kid}.{payload}.{sig}");
                let _ = verify_fixture(&SignedClaims::from_wire(s.clone()));
                if let Ok(parts) = split(&SignedClaims::from_wire(s)) {
                    let _ = check_signed_payload(&parts, fixture_set(), &motif("echo"), secs(NOW));
                }
            }
        }

        #[test]
        fn any_json_payload_validly_signed_never_panics(payload in ".{0,400}") {
            let _ = verify_fixture(&sign_payload("k1", payload.as_bytes(), 1));
        }

        #[test]
        fn key_sets_do_not_depend_on_the_order_of_their_pairs(
            seeds in proptest::collection::btree_set(any::<u8>(), 1..6),
            shuffle in any::<prop::sample::Index>(),
        ) {
            let keys: Vec<SigningKey> = seeds.iter().map(|s| key(&format!("k{s}"), *s)).collect();
            let refs: Vec<&SigningKey> = keys.iter().collect();
            let mut rotated = refs.clone();
            rotated.rotate_left(shuffle.index(refs.len()));
            let mut reversed = refs.clone();
            reversed.reverse();
            prop_assert_eq!(key_set(&refs), key_set(&rotated));
            prop_assert_eq!(key_set(&refs), key_set(&reversed));
        }
    }
}
