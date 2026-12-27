//! Claims for one call (CTR-0011, D-409): claims that name their Tool and
//! carry one digest over the texts sent beside them, and the check a Motif
//! makes before it parses anything. Acceptance in `acceptance`, attacker
//! scenarios in `security`, property tests in `properties`.

use counterpoint::{
    AllowedCall, BoundMotifs, CallContext, CallDigest, CallTexts, ClaimsFields, ContractVersion,
    CounterpointError, GrantId, Issuer, KeyId, MAX_CALL_TEXT_BYTES, MotifId, NAMED_CALL_SINCE,
    NamedCall, RequestId, Scope, ScopeClaims, ScopeSet, SignedClaims, SigningKey, Subject,
    SubjectId, ToolManifest, ToolName, ToolSpec, UnixSeconds, VerifiedClaims, VerifyingKeySet,
    authorize_call, edge, sign, split, verify,
};

#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    pub(crate) const NOW: u64 = 1_765_000_000;
    /// Refused arguments a test looks for in error and debug text.
    pub(crate) const MARKER: &str = "argument-marker-4K";

    pub(crate) fn secs(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    pub(crate) fn motif(s: &str) -> MotifId {
        MotifId::try_from(s).unwrap()
    }

    pub(crate) fn tool(s: &str) -> ToolName {
        ToolName::try_from(s).unwrap()
    }

    pub(crate) fn spec(name: &str, required: &str) -> ToolSpec {
        ToolSpec::new(
            tool(name),
            "A tool.".to_owned(),
            serde_json::json!({"type": "object"}),
            Scope::try_from(required).unwrap(),
        )
        .unwrap()
    }

    pub(crate) fn key() -> SigningKey {
        SigningKey::from_bytes(KeyId::try_from("k1").unwrap(), &[1; 32])
    }

    pub(crate) fn keys() -> VerifyingKeySet {
        let k = key();
        VerifyingKeySet::from_pairs(
            Issuer::try_from("https://example.test/mcp").unwrap(),
            &[(k.id().clone(), k.verifying_key())],
        )
        .unwrap()
    }

    /// Claims for the echo Motif naming `call`.
    pub(crate) fn claims(call: NamedCall) -> Result<ScopeClaims, CounterpointError> {
        ScopeClaims::new(ClaimsFields {
            issuer: Issuer::try_from("https://example.test/mcp").unwrap(),
            audience: motif("echo"),
            call,
            subject: Subject::Verified(SubjectId::try_from("A".repeat(43).as_str()).unwrap()),
            grant: GrantId::try_from("grant-1").unwrap(),
            scopes: ScopeSet::parse_oauth_string("echo:read").unwrap(),
            issued_at: secs(NOW),
            expires_at: secs(NOW + 30),
            request: RequestId::try_from("req-1").unwrap(),
        })
    }

    /// The fixture call: a retried call with every text.
    pub(crate) const FULL: CallTexts<'static> = CallTexts {
        arguments: r#"{"text":"hé"}"#,
        capabilities: Some(r#"{"a":1}"#),
        request_state: Some(""),
        input_responses: Some("[]"),
    };

    /// The fixture's arguments alone.
    pub(crate) const PLAIN: CallTexts<'static> = CallTexts {
        capabilities: None,
        request_state: None,
        input_responses: None,
        ..FULL
    };

    pub(crate) fn named(name: &str, texts: &CallTexts<'_>) -> NamedCall {
        NamedCall {
            sha256: texts.digest().unwrap(),
            tool: tool(name),
        }
    }

    /// Claims for `echo.say` with `texts`, as the Motif holds them once
    /// verified, by both verifiers.
    pub(crate) fn received(call: NamedCall) -> VerifiedClaims {
        let signed = sign(&claims(call).unwrap(), &key());
        let native = verify(&signed, &keys(), &motif("echo"), secs(NOW)).unwrap();
        let parts = split(&signed).unwrap();
        let at_edge = edge::check_signed_payload(&parts, &keys(), &motif("echo"), secs(NOW));
        assert_eq!(at_edge.as_ref(), Ok(&native));
        native
    }

    pub(crate) fn sent_with(
        verified: &VerifiedClaims,
        spec: &ToolSpec,
        texts: &CallTexts<'_>,
    ) -> Result<(), CounterpointError> {
        authorize_call(spec, verified, Some(&texts.digest().unwrap()))
    }
}

#[cfg(test)]
mod acceptance {
    use super::*;

    // "one SHA-256 over the arguments, the client's capabilities, the
    // requestState and the inputResponses, exactly as sent". Both digests
    // were computed outside Rust from the rule in `CallTexts::digest`'s doc.
    #[test]
    fn given_a_calls_texts_when_hashed_then_the_digest_is_the_pinned_one() {
        assert_eq!(
            PLAIN.digest().unwrap().as_str(),
            "d311692e81fa611e03913904b6ad7c879511f5c8f79dfcb56ac7fd0a3c16b328"
        );
        assert_eq!(
            FULL.digest().unwrap().as_str(),
            "5b8088f53c878faedf2739dbcd2c824dc7b4adf1c9103a9a9717476ac2fd3cac"
        );
    }

    #[test]
    fn given_claims_that_name_a_call_when_signed_then_the_payload_holds_it_between_audience_and_expiry()
     {
        let json = serde_json::to_string(&claims(named("echo.say", &PLAIN)).unwrap());
        assert_eq!(
            json.unwrap(),
            format!(
                concat!(
                    r#"{{"audience":"echo","call":{{"sha256":"{}","tool":"echo.say"}},"#,
                    r#""expires_at":1765000030,"grant":"grant-1","issued_at":1765000000,"#,
                    r#""issuer":"https://example.test/mcp","request":"req-1","#,
                    r#""scopes":["echo:read"],"subject":"{}"}}"#
                ),
                PLAIN.digest().unwrap().as_str(),
                "A".repeat(43)
            )
        );
    }

    #[test]
    fn given_claims_for_a_call_when_the_motif_received_that_call_then_it_is_authorized() {
        for texts in [PLAIN, FULL] {
            let verified = received(named("echo.say", &texts));
            assert_eq!(
                sent_with(&verified, &spec("echo.say", "echo:read"), &texts),
                Ok(())
            );
        }
    }

    // "a Motif refuses claims that name no call": the old form, properly
    // signed and in time, by both verifiers.
    #[test]
    fn given_claims_that_name_no_call_when_verified_then_refused_whoever_signed_them() {
        let old: serde_json::Value =
            serde_json::from_str(include_str!("fixtures/claims_without_a_call.json")).unwrap();
        let signed = SignedClaims::from_wire(old["signed"].as_str().unwrap().to_owned());
        let refused = Err(CounterpointError::MalformedClaims(
            "payload is not claims JSON",
        ));
        let echo = motif("echo");
        assert_eq!(verify(&signed, &keys(), &echo, secs(NOW)), refused);
        let parts = split(&signed).unwrap();
        assert_eq!(
            edge::check_signed_payload(&parts, &keys(), &echo, secs(NOW)),
            refused
        );
    }

    // A Motif from Contract 0.2.1 refuses the new field, which is why
    // Cadence doesn't bind one. The fixture is what `main`'s decoder
    // answered at 88e7670a, the last commit before 0.2.2, for these exact
    // signed claims. They are also what PR 3's Cadence signs, so this is
    // the pair that runs while PR 4 is deployed: that Cadence, this Motif.
    #[test]
    fn given_the_claims_pr_3_signs_when_this_version_receives_that_call_then_it_is_authorized() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("fixtures/named_call_at_0_2_1.json")).unwrap();
        let signed = sign(&claims(named("echo.say", &FULL)).unwrap(), &key());
        assert_eq!(fixture["signed"], signed.as_str());
        assert_eq!(
            fixture["contract_0_2_1_answers"],
            serde_json::to_value(CounterpointError::MalformedClaims(
                "payload is not claims JSON"
            ))
            .unwrap()
        );
        let from_pr_3 = SignedClaims::from_wire(fixture["signed"].as_str().unwrap().to_owned());
        let verified = verify(&from_pr_3, &keys(), &motif("echo"), secs(NOW)).unwrap();
        assert_eq!(
            sent_with(&verified, &spec("echo.say", "echo:read"), &FULL),
            Ok(())
        );
    }
}

/// Cadence's side (PR 3): a call the checks allowed, and the claims made for
/// it once its texts are known.
#[cfg(test)]
mod allowed_call {
    use super::*;

    /// `echo.say` allowed for a Motif whose manifest declares `contract`.
    fn allowed(contract: &str) -> AllowedCall {
        let contract = ContractVersion::try_from(contract).unwrap();
        let tools = vec![
            spec("echo.say", "echo:read"),
            spec("echo.shout", "echo:write"),
        ];
        let manifest = ToolManifest::new(motif("echo"), contract, tools).unwrap();
        let mut motifs = BoundMotifs::new();
        motifs.accept_manifest(motif("echo"), manifest).unwrap();
        let ctx = CallContext::verified(
            Issuer::try_from("https://example.test/mcp").unwrap(),
            SubjectId::try_from("A".repeat(43).as_str()).unwrap(),
            GrantId::try_from("grant-1").unwrap(),
            ScopeSet::parse_oauth_string("echo:read echo:write").unwrap(),
            RequestId::try_from("req-1").unwrap(),
        )
        .unwrap();
        motifs
            .claims_for_call(&ctx, &tool("echo.say"), secs(NOW))
            .unwrap()
    }

    #[test]
    fn given_a_motif_from_0_2_2_on_when_its_texts_are_known_then_the_claims_name_the_call() {
        assert_eq!(NAMED_CALL_SINCE.to_string(), "0.2.2");
        for contract in ["0.2.2", "0.2.3", "0.2.10"] {
            for texts in [PLAIN, FULL] {
                assert_eq!(
                    allowed(contract).claims_for(&texts),
                    claims(named("echo.say", &texts)),
                    "{contract}"
                );
            }
        }
    }

    // The bytes Cadence signs from PR 3 on, pinned: they are what the real
    // 0.2.1 decoder refused, and what every later Motif must read.
    #[test]
    fn given_an_allowed_call_when_signed_then_the_bytes_are_the_fixtures() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("fixtures/named_call_at_0_2_1.json")).unwrap();
        let claims = allowed("0.2.2").claims_for(&FULL).unwrap();
        assert_eq!(fixture["signed"], sign(&claims, &key()).as_str());
    }

    #[test]
    fn given_texts_over_the_limit_when_finished_then_refused() {
        let long = "x".repeat(MAX_CALL_TEXT_BYTES + 1);
        let texts = CallTexts {
            arguments: &long,
            ..PLAIN
        };
        assert_eq!(
            allowed("0.2.2").claims_for(&texts),
            Err(CounterpointError::CallTextsTooLarge { len: long.len() })
        );
    }

    // The attacker's options stay closed at the Motif: what Cadence made for
    // one call is refused beside another.
    #[test]
    fn given_claims_cadence_made_when_sent_beside_another_tool_or_text_then_wrong_call() {
        let made = allowed("0.2.2").claims_for(&PLAIN).unwrap();
        let verified = verify(&sign(&made, &key()), &keys(), &motif("echo"), secs(NOW)).unwrap();
        let say = spec("echo.say", "echo:read");
        assert_eq!(sent_with(&verified, &say, &PLAIN), Ok(()));
        for (spec, texts) in [(&say, FULL), (&spec("echo.hello", "echo:read"), PLAIN)] {
            assert_eq!(
                sent_with(&verified, spec, &texts),
                Err(CounterpointError::WrongCall)
            );
        }
    }

    #[test]
    fn given_an_allowed_call_when_read_as_claims_then_refused_so_it_cant_be_signed() {
        let json = serde_json::to_string(&allowed("0.2.2")).unwrap();
        assert!(serde_json::from_str::<ScopeClaims>(&json).is_err());
        assert_eq!(
            serde_json::from_str::<AllowedCall>(&json).unwrap(),
            allowed("0.2.2")
        );
        // Nor does one for another Motif's Tool give claims.
        let other = json.replace("echo.say", "tonic.ask");
        let other: AllowedCall = serde_json::from_str(&other).unwrap();
        assert!(other.claims_for(&PLAIN).is_err());
    }
}

#[cfg(test)]
mod security {
    use super::*;

    #[test]
    fn given_captured_claims_when_sent_with_another_tool_needing_the_same_scope_then_wrong_call() {
        let verified = received(named("echo.say", &PLAIN));
        assert_eq!(
            sent_with(&verified, &spec("echo.hello", "echo:read"), &PLAIN),
            Err(CounterpointError::WrongCall)
        );
    }

    #[test]
    fn given_captured_claims_when_any_text_is_changed_added_dropped_or_moved_then_wrong_call() {
        let say = spec("echo.say", "echo:read");
        let with = |f: fn(&mut CallTexts<'static>)| {
            let mut t = FULL;
            f(&mut t);
            t
        };
        let verified = received(named("echo.say", &FULL));
        for changed in [
            with(|t| t.arguments = r#"{"text":"he"}"#),
            with(|t| t.arguments = ""),
            with(|t| t.capabilities = Some("{}")),
            with(|t| t.capabilities = None),
            with(|t| t.request_state = Some("x")),
            // Empty is not absent.
            with(|t| t.request_state = None),
            with(|t| t.input_responses = Some("[1]")),
            with(|t| t.input_responses = None),
            // Moved into another's place.
            with(|t| (t.request_state, t.input_responses) = (Some("[]"), Some(""))),
            with(|t| (t.capabilities, t.input_responses) = (Some("[]"), Some(r#"{"a":1}"#))),
        ] {
            assert_eq!(
                sent_with(&verified, &say, &changed),
                Err(CounterpointError::WrongCall)
            );
        }
        // Added to a call that had none.
        let verified = received(named("echo.say", &PLAIN));
        assert_eq!(
            sent_with(&verified, &say, &FULL),
            Err(CounterpointError::WrongCall)
        );
    }

    #[test]
    fn given_a_motif_that_could_not_hash_what_it_received_when_authorized_then_wrong_call() {
        let verified = received(named("echo.say", &PLAIN));
        assert_eq!(
            authorize_call(&spec("echo.say", "echo:read"), &verified, None),
            Err(CounterpointError::WrongCall)
        );
    }

    #[test]
    fn given_claims_for_the_right_call_when_the_scope_is_missing_then_it_is_still_refused() {
        let verified = received(named("echo.say", &PLAIN));
        assert_eq!(
            sent_with(&verified, &spec("echo.say", "echo:write"), &PLAIN),
            Err(CounterpointError::UnknownTool(tool("echo.say")))
        );
    }

    #[test]
    fn given_signed_claims_when_the_call_is_taken_out_or_changed_then_the_signature_fails() {
        let good = sign(&claims(named("echo.say", &PLAIN)).unwrap(), &key());
        let (_, signature) = good.as_str().rsplit_once('.').unwrap();
        for forged in [named("echo.hello", &PLAIN), named("echo.say", &FULL)] {
            let other = sign(&claims(forged).unwrap(), &key());
            let (input, _) = other.as_str().rsplit_once('.').unwrap();
            let forged = SignedClaims::from_wire(format!("{input}.{signature}"));
            assert_eq!(
                verify(&forged, &keys(), &motif("echo"), secs(NOW)),
                Err(CounterpointError::BadSignature)
            );
        }
        // Taken out: the old form's payload under the same signature.
        let old: serde_json::Value =
            serde_json::from_str(include_str!("fixtures/claims_without_a_call.json")).unwrap();
        let (input, _) = old["signed"].as_str().unwrap().rsplit_once('.').unwrap();
        let forged = SignedClaims::from_wire(format!("{input}.{signature}"));
        assert_eq!(
            verify(&forged, &keys(), &motif("echo"), secs(NOW)),
            Err(CounterpointError::BadSignature)
        );
    }

    #[test]
    fn given_a_call_to_another_motifs_tool_when_claims_are_built_or_decoded_then_refused() {
        let refused = CounterpointError::ToolOutsideMotif {
            tool: tool("tonic.ask"),
            motif: motif("echo"),
        };
        assert_eq!(claims(named("tonic.ask", &PLAIN)), Err(refused.clone()));
        let mut json = serde_json::to_value(claims(named("echo.say", &PLAIN)).unwrap());
        let json = json.as_mut().unwrap();
        json["call"]["tool"] = "tonic.ask".into();
        let e = serde_json::from_value::<ScopeClaims>(json.clone()).unwrap_err();
        assert_eq!(e.to_string(), refused.to_string());
    }

    #[test]
    fn given_a_call_that_is_not_exactly_a_digest_and_a_tool_when_decoded_then_refused() {
        let good = serde_json::to_value(claims(named("echo.say", &PLAIN)).unwrap()).unwrap();
        let upper = PLAIN.digest().unwrap().as_str().to_uppercase();
        for bad in [
            serde_json::json!({}),
            serde_json::json!({"tool": "echo.say"}),
            serde_json::json!({"sha256": upper, "tool": "echo.say"}),
            serde_json::json!({"sha256": "00", "tool": "echo.say"}),
            serde_json::json!({"sha256": good["call"]["sha256"], "tool": "echo.say", "x": 1}),
            serde_json::json!("echo.say"),
            serde_json::Value::Null,
        ] {
            let mut json = good.clone();
            json["call"] = bad;
            assert!(serde_json::from_value::<ScopeClaims>(json).is_err());
        }
        let mut without = good;
        without.as_object_mut().unwrap().remove("call");
        assert!(serde_json::from_value::<ScopeClaims>(without).is_err());
    }

    #[test]
    fn given_texts_over_the_cap_together_when_hashed_then_refused_and_exactly_the_cap_is_not() {
        let half = "a".repeat(MAX_CALL_TEXT_BYTES / 2);
        let at = CallTexts {
            arguments: &half,
            input_responses: Some(&half),
            ..PLAIN
        };
        assert!(at.digest().is_ok());
        let over = CallTexts {
            request_state: Some("a"),
            ..at
        };
        assert_eq!(
            over.digest(),
            Err(CounterpointError::CallTextsTooLarge {
                len: MAX_CALL_TEXT_BYTES + 1
            })
        );
    }

    #[test]
    fn given_any_refusal_or_debug_text_when_read_then_it_holds_neither_the_texts_nor_the_digest() {
        let texts = CallTexts {
            arguments: MARKER,
            request_state: Some(MARKER),
            ..PLAIN
        };
        let digest: CallDigest = texts.digest().unwrap();
        let verified = received(named("echo.say", &texts));
        let e = sent_with(&verified, &spec("echo.say", "echo:read"), &PLAIN).unwrap_err();
        let shown = format!(
            "{e} {e:?} {} {texts:?} {digest:?} {verified:?}",
            serde_json::to_string(&e).unwrap()
        );
        assert!(!shown.contains(MARKER), "{shown}");
        assert!(!shown.contains(digest.as_str()), "{shown}");
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            serde_json::json!({"type": "WrongCall"})
        );
    }
}

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    type Owned = (String, Option<String>, Option<String>, Option<String>);

    /// Short texts from few characters, so pairs that differ only in where a
    /// character sits, or in empty against absent, are common.
    fn any_texts() -> impl Strategy<Value = Owned> {
        let text = || "[a\u{0}\u{1}é]{0,3}";
        let maybe = || prop::option::of(text());
        (text(), maybe(), maybe(), maybe())
    }

    fn digest((arguments, capabilities, request_state, input_responses): &Owned) -> CallDigest {
        CallTexts {
            arguments,
            capabilities: capabilities.as_deref(),
            request_state: request_state.as_deref(),
            input_responses: input_responses.as_deref(),
        }
        .digest()
        .unwrap()
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(2000))]
        #[test]
        fn two_calls_have_one_digest_exactly_when_all_their_texts_are_the_same(
            a in any_texts(),
            b in any_texts(),
        ) {
            prop_assert_eq!(digest(&a) == digest(&b), a == b);
        }

        #[test]
        fn a_text_moved_to_the_next_place_or_split_across_two_never_keeps_the_digest(
            a in any_texts(),
            at in 0_usize..4,
        ) {
            let (args, meta, state, responses) = a.clone();
            let rotated = (meta.clone().unwrap_or_default(), state, responses, Some(args.clone()));
            prop_assert_eq!(digest(&rotated) == digest(&a), rotated == a);
            if let Some((i, _)) = args.char_indices().nth(at) {
                let (head, tail) = args.split_at(i);
                let moved = format!("{tail}{}", meta.unwrap_or_default());
                let split = (head.to_owned(), Some(moved), a.2.clone(), a.3.clone());
                prop_assert_eq!(digest(&split) == digest(&a), split == a);
            }
        }
    }
}
