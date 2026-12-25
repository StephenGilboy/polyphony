//! CTR-0003 parity fixtures: claims signed by Counterpoint's native signer
//! under the published RFC 8032 test key, and FU-111's edge-case Ed25519
//! vectors with Rust's verdict on each. Committed under
//! `crates/counterpoint/tests/fixtures/claims_parity.json`; the TS suite in
//! `edge/packages/counterpoint` verifies the honest ones, re-signs each
//! claims value with Web Crypto (the bytes must be equal) and records Web
//! Crypto's own verdict on the edge vectors.
//!
//! By default the test compares the built fixtures with the committed file
//! byte for byte. To refresh it, run
//!
//! ```text
//! COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint-wasm --test claims_parity
//! ```
//!
//! which writes it and still fails if it changed anything; it is refused when
//! `CI` is set.

#[cfg(test)]
mod claims_parity {
    use std::fs;
    use std::path::{Path, PathBuf};

    use counterpoint::{
        Issuer, KeyId, MotifId, ScopeClaims, SignedClaims, SigningKey, UnixSeconds,
        VerifyingKeySet, assemble, sign, signing_input, verify,
    };
    use curve25519_dalek::constants::EIGHT_TORSION;
    use curve25519_dalek::edwards::{CompressedEdwardsY, EdwardsPoint};
    use curve25519_dalek::scalar::Scalar;
    use ed25519_dalek::Verifier;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha512};

    const REFRESH: &str =
        "COUNTERPOINT_WRITE_FIXTURES=1 cargo test -p counterpoint-wasm --test claims_parity";
    const ISSUER: &str = "https://cadence.example.test/mcp";
    const SUBJECT: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const NOW: u64 = 1_765_000_000;
    const KID: &str = "test-1";
    /// The digest of a call's texts when its arguments are `{}` alone.
    const DIGEST: &str = "98ee13bce9750b748b4eaaab06540232aa660a25a3115128502d235c3b05ef85";
    /// RFC 8032 section 7.1, TEST 1: a published vector, never a real key.
    const SEED: [u8; 32] = [
        0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60, 0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec, 0x2c,
        0xc4, 0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19, 0x70, 0x3b, 0xac, 0x03, 0x1c, 0xae,
        0x7f, 0x60,
    ];
    /// The group order L, little-endian.
    const L: [u8; 32] = [
        0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde,
        0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10,
    ];

    fn claims(audience: &str, scopes: &[&str], request: &str) -> ScopeClaims {
        serde_json::from_value(json!({
            "issuer": ISSUER, "audience": audience,
            "call": {"sha256": DIGEST, "tool": format!("{audience}.say")}, "subject": SUBJECT, "grant": "grant-1",
            "scopes": scopes, "issued_at": NOW, "expires_at": NOW + 30, "request": request,
        }))
        .unwrap()
    }

    fn kid(s: &str) -> KeyId {
        KeyId::try_from(s).unwrap()
    }

    fn test_key() -> SigningKey {
        SigningKey::from_bytes(kid(KID), &SEED)
    }

    /// The test key's secret scalar (RFC 8032 section 5.1.5).
    fn secret_scalar() -> Scalar {
        let h = Sha512::digest(SEED);
        let mut a = [0u8; 32];
        a.copy_from_slice(&h[..32]);
        a[0] &= 248;
        a[31] &= 127;
        a[31] |= 64;
        Scalar::from_bytes_mod_order(a)
    }

    fn challenge(r: &[u8; 32], a: &[u8; 32], msg: &[u8]) -> Scalar {
        let mut h = Sha512::new();
        h.update(r);
        h.update(a);
        h.update(msg);
        let mut wide = [0u8; 64];
        wide.copy_from_slice(&h.finalize());
        Scalar::from_bytes_mod_order_wide(&wide)
    }

    fn signature(r: &[u8; 32], s: &[u8; 32]) -> [u8; 64] {
        let mut sig = [0u8; 64];
        sig[..32].copy_from_slice(r);
        sig[32..].copy_from_slice(s);
        sig
    }

    /// Whether a lax (cofactorless, no small-order checks) verifier accepts.
    fn lax_accepts(key: &[u8; 32], msg: &[u8], sig: &[u8; 64]) -> bool {
        ed25519_dalek::VerifyingKey::from_bytes(key).is_ok_and(|k| {
            k.verify(msg, &ed25519_dalek::Signature::from_bytes(sig))
                .is_ok()
        })
    }

    /// Rust's verdict: the key set's, then strict verification's.
    fn rust_verdict(key: &[u8; 32], kid_s: &str, signed: &SignedClaims) -> String {
        let issuer = Issuer::try_from(ISSUER).unwrap();
        match VerifyingKeySet::from_pairs(issuer, &[(kid(kid_s), *key)]) {
            Err(e) => format!("key set refused: {e:?}"),
            Ok(set) => {
                let now = UnixSeconds::try_from(NOW).unwrap();
                match verify(signed, &set, &MotifId::try_from("echo").unwrap(), now) {
                    Ok(_) => "accepted".to_owned(),
                    Err(e) => format!("refused: {e:?}"),
                }
            }
        }
    }

    /// Finds a request id for which `make` gives a signature a lax verifier
    /// accepts (when `require_lax`; S + L is refused by every dalek verifier), so each recorded vector is one Web Crypto could plausibly
    /// accept (a cofactorless verifier needs the torsion part to vanish).
    fn lax_vector(
        name: &str,
        needs_private_key: bool,
        key: [u8; 32],
        edge_kid: &str,
        require_lax: bool,
        make: impl Fn(&[u8], &[u8; 32]) -> [u8; 64],
    ) -> Value {
        let slug: String = name.chars().filter(char::is_ascii_alphanumeric).collect();
        for i in 0..256 {
            let c = claims("echo", &["echo:read"], &format!("req-{slug}-{i}"));
            let input = signing_input(&c, &kid(edge_kid));
            let sig = make(input.as_bytes(), &key);
            if !require_lax || lax_accepts(&key, input.as_bytes(), &sig) {
                let signed = assemble(&input, &sig);
                return json!({
                    "name": name,
                    "needs_private_key": needs_private_key,
                    "kid": edge_kid,
                    "public_key": key.to_vec(),
                    "signed": signed.as_str(),
                    "rust": rust_verdict(&key, edge_kid, &signed),
                });
            }
        }
        panic!("no lax-accepted vector for {name}")
    }

    fn fixtures() -> String {
        let key = test_key();
        let public = key.verifying_key();
        let honest: Vec<Value> = [
            claims("echo", &["echo:read"], "req-1"),
            claims("echo", &["echo:read", "echo:write"], "req-2"),
            claims("tonic", &["tonic:read"], "req-3"),
        ]
        .iter()
        .map(|c| {
            json!({
                "claims": serde_json::to_value(c).unwrap(),
                "kid": KID,
                "signed": sign(c, &key).as_str(),
            })
        })
        .collect();

        let a = secret_scalar();
        let a_point = EdwardsPoint::mul_base(&a);
        assert_eq!(a_point.compress().to_bytes(), public);
        let identity = EIGHT_TORSION[0].compress().to_bytes();
        let order_two = EIGHT_TORSION[4].compress().to_bytes();
        let mixed = (a_point + EIGHT_TORSION[1]).compress().to_bytes();
        let basepoint = EdwardsPoint::mul_base(&Scalar::ONE).compress().to_bytes();
        let mut one = [0u8; 32];
        one[0] = 1;

        let edge = vec![
            // RUSTSEC-2026-0240's case: the identity key, R = B, S = 1.
            lax_vector(
                "identity key, R = B, S = 1",
                false,
                identity,
                "edge",
                true,
                |_, _| signature(&basepoint, &one),
            ),
            // A small-order key: R = identity, S = 0 holds when k's torsion part vanishes.
            lax_vector(
                "small-order key, R = identity, S = 0",
                false,
                order_two,
                "edge",
                true,
                |_, _| signature(&identity, &[0u8; 32]),
            ),
            // An honest signature with L added to S (malleability, no key needed).
            lax_vector(
                "S + L under the honest key",
                false,
                public,
                KID,
                false,
                |msg, _| {
                    let sig = ed25519_dalek::SigningKey::from_bytes(&SEED).sign_raw(msg);
                    let mut s = [0u8; 32];
                    let mut carry = 0u16;
                    for i in 0..32 {
                        let t = u16::from(sig[32 + i]) + u16::from(L[i]) + carry;
                        s[i] = (t & 0xff) as u8;
                        carry = t >> 8;
                    }
                    let mut r = [0u8; 32];
                    r.copy_from_slice(&sig[..32]);
                    signature(&r, &s)
                },
            ),
            // Needs the honest private key: R = identity, S = k * a.
            lax_vector(
                "small-order R under the honest key",
                true,
                public,
                KID,
                true,
                |msg, key| {
                    let k = challenge(&identity, key, msg);
                    signature(&identity, &(k * a).to_bytes())
                },
            ),
            // Needs a private key and a key set we configured: A' = A + T8.
            lax_vector("mixed-order key", true, mixed, "edge", true, |msg, key| {
                let r = challenge(&[7u8; 32], key, msg);
                let r_point = EdwardsPoint::mul_base(&r).compress().to_bytes();
                let k = challenge(&r_point, key, msg);
                signature(&r_point, &(r + k * a).to_bytes())
            }),
        ];
        assert!(CompressedEdwardsY(mixed).decompress().is_some());

        let mut text = serde_json::to_string_pretty(&json!({
            "about": "CTR-0003 parity fixtures. The key is RFC 8032 section 7.1 TEST 1, a published test vector: synthetic, never a real key.",
            "issuer": ISSUER,
            "now": NOW,
            "test_key": {"kid": KID, "public_key": public.to_vec()},
            "honest": honest,
            "edge": edge,
        }))
        .unwrap();
        text.push('\n');
        text
    }

    trait SignRaw {
        fn sign_raw(&self, msg: &[u8]) -> [u8; 64];
    }

    impl SignRaw for ed25519_dalek::SigningKey {
        fn sign_raw(&self, msg: &[u8]) -> [u8; 64] {
            use ed25519_dalek::Signer;
            self.sign(msg).to_bytes()
        }
    }

    fn path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../counterpoint/tests/fixtures/claims_parity.json")
    }

    #[test]
    fn the_committed_parity_fixtures_match_what_counterpoint_signs() {
        let built = fixtures();
        let write = std::env::var("COUNTERPOINT_WRITE_FIXTURES").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let committed = fs::read_to_string(path()).ok();
        if committed.as_deref() == Some(built.as_str()) {
            return;
        }
        assert!(!(write && ci), "fixture write mode is refused in CI");
        if write {
            fs::create_dir_all(path().parent().unwrap()).unwrap();
            fs::write(path(), &built).unwrap();
            panic!("rewrote {}; review and commit it", path().display());
        }
        panic!(
            "{} differs from what Counterpoint signs; to refresh: {REFRESH}",
            path().display()
        );
    }

    #[test]
    fn rust_refuses_every_edge_vector() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        for e in v["edge"].as_array().unwrap() {
            let verdict = e["rust"].as_str().unwrap();
            assert!(verdict != "accepted", "{e}");
        }
        for (name, want) in [
            (
                "identity key, R = B, S = 1",
                "key set refused: WeakVerifyingKey",
            ),
            (
                "small-order key, R = identity, S = 0",
                "key set refused: WeakVerifyingKey",
            ),
            ("mixed-order key", "key set refused: WeakVerifyingKey"),
            ("S + L under the honest key", "refused: BadSignature"),
            (
                "small-order R under the honest key",
                "refused: BadSignature",
            ),
        ] {
            let e = v["edge"]
                .as_array()
                .unwrap()
                .iter()
                .find(|e| e["name"] == name)
                .unwrap();
            assert!(e["rust"].as_str().unwrap().starts_with(want), "{name}: {e}");
        }
    }

    #[test]
    fn honest_fixtures_verify_natively() {
        let v: Value = serde_json::from_str(&fixtures()).unwrap();
        let set = VerifyingKeySet::from_pairs(
            Issuer::try_from(ISSUER).unwrap(),
            &[(kid(KID), test_key().verifying_key())],
        )
        .unwrap();
        for h in v["honest"].as_array().unwrap() {
            let c: ScopeClaims = serde_json::from_value(h["claims"].clone()).unwrap();
            let signed = SignedClaims::from_wire(h["signed"].as_str().unwrap().to_owned());
            let got = verify(
                &signed,
                &set,
                c.audience(),
                UnixSeconds::try_from(NOW).unwrap(),
            );
            assert_eq!(got.unwrap().into_claims(), c);
        }
    }
}
