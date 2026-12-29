//! CTR-0003: the WASM entry points, run natively. Every entry point takes
//! JSON text (or plain strings and numbers) and answers with one envelope,
//! `{"ok": true, "value": ...}` or `{"ok": false, "error": {"type": ...}}`,
//! whose error is Counterpoint's own. Security scenarios first (D-35).

// Everything sits in a cfg(test) module so the workspace lints treat it as
// test code (unwrap and panic are allowed only there).
#[cfg(test)]
mod entry_points {
    use counterpoint::{
        BACKUP_CODE_CHARS, BACKUP_SET_SIZE, CONTRACT_VERSION, KeyId, LAST_USED_INTERVAL_SECS,
        MAX_ACCESS_ASSERTION_BYTES, MAX_ACCESS_KEYS_BYTES, MAX_EMAIL_BYTES, MAX_FAILED_CODES,
        MAX_MANIFEST_BYTES, MAX_SCOPE_REQUEST_BYTES, MAX_SIGNED_CLAIMS_BYTES,
        MAX_UI_RESOURCE_BYTES, PENDING_LIFETIME_SECS, ScopeClaims, SigningKey, sign,
    };
    use counterpoint_wasm::{
        Bound, Keys, Manifest, assemble, call_digest, can_publish, chat_model_scopes,
        check_held_scopes, check_ui_resource, claims_for, grant_scopes, grantable_scopes, is_owner,
        is_owner_agents, last_used_due, last_used_interval_secs, limits, motif_for_binding,
        normalise_email, owner_agent_scopes, page_scopes, public_scopes, resolve_view,
        signing_input, split, split_scope_request, subject_id_from_digest, view_digest,
        visible_tools,
    };
    use proptest::prelude::*;
    use serde_json::{Value, json};

    const ISSUER: &str = "https://cadence.example.test/mcp";
    const SUBJECT: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const NOW: f64 = 1_765_000_000.0;
    /// The digest of a call's texts when its arguments are `{}` alone.
    const DIGEST: &str = "98ee13bce9750b748b4eaaab06540232aa660a25a3115128502d235c3b05ef85";
    /// RFC 8032 section 7.1, TEST 1: a published vector, never a real key.
    const SEED: [u8; 32] = [
        0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60, 0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec, 0x2c,
        0xc4, 0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19, 0x70, 0x3b, 0xac, 0x03, 0x1c, 0xae,
        0x7f, 0x60,
    ];
    /// RFC 8032 section 7.1, TEST 2's seed: another published vector.
    const OTHER_SEED: [u8; 32] = [
        0x4c, 0xcd, 0x08, 0x9b, 0x28, 0xff, 0x96, 0xda, 0x9d, 0xb6, 0xc3, 0x46, 0xec, 0x11, 0x4e,
        0x0f, 0x5b, 0x8a, 0x31, 0x9f, 0x35, 0xab, 0xa6, 0x24, 0xda, 0x8c, 0xf6, 0xed, 0x4f, 0xb8,
        0xa6, 0xfb,
    ];

    fn parse(envelope: &str) -> Value {
        serde_json::from_str(envelope).unwrap()
    }

    fn ok(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], json!(true), "{envelope}");
        assert!(v.get("error").is_none(), "{envelope}");
        v["value"].clone()
    }

    fn err(envelope: &str) -> Value {
        let v = parse(envelope);
        assert_eq!(v["ok"], json!(false), "{envelope}");
        assert!(v.get("value").is_none(), "{envelope}");
        v["error"].clone()
    }

    fn err_type(envelope: &str) -> String {
        err(envelope)["type"].as_str().unwrap().to_owned()
    }

    fn manifest_json(motif: &str, tools: &[(&str, &str)]) -> String {
        let tools: Vec<Value> = tools
            .iter()
            .map(|(name, scope)| {
                json!({"name": name, "description": "A tool.", "input_schema": {"type": "object"}, "required_scope": scope})
            })
            .collect();
        json!({"motif": motif, "contract": CONTRACT_VERSION.to_string(), "tools": tools})
            .to_string()
    }

    fn echo_manifest() -> String {
        manifest_json(
            "echo",
            &[("echo.say", "echo:read"), ("echo.write", "echo:write")],
        )
    }

    fn claims(audience: &str, scopes: &[&str], issued_at: f64, expires_at: f64) -> String {
        json!({
            "issuer": ISSUER, "audience": audience,
            "call": {"sha256": DIGEST, "tool": format!("{audience}.say")},
            "subject": SUBJECT, "grant": "grant-1", "scopes": scopes, "issued_at": issued_at as u64, "expires_at": expires_at as u64,
            "request": "req-1",
        })
        .to_string()
    }

    fn public(seed: &[u8; 32]) -> [u8; 32] {
        SigningKey::from_bytes(KeyId::try_from("k").unwrap(), seed).verifying_key()
    }

    fn keys_json(pairs: &[(&str, [u8; 32])]) -> String {
        let pairs: Vec<Value> = pairs
            .iter()
            .map(|(kid, key)| json!({"kid": kid, "public_key": key.to_vec()}))
            .collect();
        Value::Array(pairs).to_string()
    }

    fn test_keys() -> Keys {
        Keys::new(
            ISSUER,
            &keys_json(&[("test-1", public(&SEED)), ("test-2", public(&OTHER_SEED))]),
        )
    }

    /// Claims signed natively by Counterpoint, as Cadence would.
    fn signed_by(seed: &[u8; 32], kid: &str, claims_json: &str) -> String {
        let claims: ScopeClaims = serde_json::from_str(claims_json).unwrap();
        let key = SigningKey::from_bytes(KeyId::try_from(kid).unwrap(), seed);
        String::from(sign(&claims, &key))
    }

    // ------------------------------------------------------------ security

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(256))]

        #[test]
        fn given_any_string_when_passed_to_any_entry_point_then_an_envelope_comes_back_and_nothing_panics(s in any::<String>(), n in any::<f64>()) {
            let keys = test_keys();
            let manifest = Manifest::new(&s);
            let mut bound = Bound::new();
            let answers = vec![
                manifest.status(),
                visible_tools(vec![s.clone()], &s),
                motif_for_binding(&s),
                last_used_due(Some(n), n),
                bound.accept_manifest(&s, &s),
                bound.visible_tools(&s),
                bound.route(&s),
                bound.claims_for_call(&s, &s, n),
                call_digest(&s, Some(s.clone()), None, Some(s.clone())),
                claims_for(&s, &s, Some(s.clone()), Some(s.clone()), Some(s.clone())),
                signing_input(&s, &s),
                assemble(&s, &s, s.as_bytes()),
                split(&s),
                Keys::new(&s, &s).status(),
                keys.check_signed_payload(&s, &s, n),
                keys.authorize(&s, &s, n, &manifest, &s, None),
                bound.chat_claims_for_call(&s, &s, n),
                bound.page_check_call(&s, &s, n, &s, &s),
                grantable_scopes(&s, Some(s.clone())),
                grant_scopes(&s, &s, Some(s.clone())),
                check_held_scopes(&s, &s, None),
                split_scope_request(Some(s.clone())),
                normalise_email(&s),
                subject_id_from_digest(s.as_bytes()),
                is_owner(&s, Some(s.clone())),
                check_ui_resource(&s, &s, &s),
                check_ui_resource(&s, &echo_manifest(), &s),
                resolve_view(vec![s.clone()], &s, &s),
                resolve_view(vec![echo_manifest()], "echo:read", &s),
                view_digest(&s),
            ];
            for answer in answers {
                let v: Value = serde_json::from_str(&answer).unwrap();
                prop_assert!(v["ok"].is_boolean(), "{}", answer);
            }
        }
    }

    #[test]
    fn given_a_signature_that_verified_and_a_payload_that_fails_a_check_when_checked_then_an_error_and_no_claims()
     {
        let keys = test_keys();
        let cases = [
            (
                claims("tonic", &["tonic:read"], NOW, NOW + 30.0),
                "echo",
                "WrongAudience",
            ),
            (
                claims("echo", &["echo:read"], NOW - 60.0, NOW - 30.0),
                "echo",
                "Expired",
            ),
            (
                claims("echo", &["echo:read"], NOW + 60.0, NOW + 90.0),
                "echo",
                "IssuedInFuture",
            ),
        ];
        for (c, audience, want) in cases {
            let signed = signed_by(&SEED, "test-1", &c);
            assert_eq!(
                err_type(&keys.check_signed_payload(&signed, audience, NOW)),
                want
            );
        }
        let other_issuer = Keys::new(
            "https://other.example.test/mcp",
            &keys_json(&[("test-1", public(&SEED))]),
        );
        let signed = signed_by(
            &SEED,
            "test-1",
            &claims("echo", &["echo:read"], NOW, NOW + 30.0),
        );
        assert_eq!(
            err_type(&other_issuer.check_signed_payload(&signed, "echo", NOW)),
            "WrongIssuer"
        );
    }

    #[test]
    fn given_signed_claims_whose_kid_the_set_does_not_hold_when_checked_then_unknown_key() {
        let signed = signed_by(
            &SEED,
            "gone",
            &claims("echo", &["echo:read"], NOW, NOW + 30.0),
        );
        let e = err(&test_keys().check_signed_payload(&signed, "echo", NOW));
        assert_eq!(e, json!({"type": "UnknownKey", "detail": "gone"}));
    }

    #[test]
    fn given_a_fermata_forget_request_when_checked_then_malformed_claims() {
        let keys = test_keys();
        // Another type tag, as D-99's own message type would carry.
        let parts = split(&signed_by(
            &SEED,
            "test-1",
            &claims("echo", &["echo:read"], NOW, NOW + 30.0),
        ));
        let sig: Vec<u8> = serde_json::from_value(ok(&parts)["signature"].clone()).unwrap();
        let payload = "eyJmb3JnZXQiOiJBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBIn0";
        let sig_b64 = {
            let v: Value = parse(&assemble(
                &claims("echo", &["echo:read"], NOW, NOW + 30.0),
                "test-1",
                &sig,
            ));
            v["value"]
                .as_str()
                .unwrap()
                .rsplit('.')
                .next()
                .unwrap()
                .to_owned()
        };
        let forget = format!("forget-request-v1.test-1.{payload}.{sig_b64}");
        assert_eq!(
            err_type(&keys.check_signed_payload(&forget, "echo", NOW)),
            "MalformedClaims"
        );
        // The right tag, but a forget body instead of claims.
        let forget = format!("scope-claims-v1.test-1.{payload}.{sig_b64}");
        assert_eq!(
            err_type(&keys.check_signed_payload(&forget, "echo", NOW)),
            "MalformedClaims"
        );
    }

    #[test]
    fn given_weak_or_mixed_order_or_duplicate_keys_when_a_key_set_is_built_then_it_is_refused() {
        let identity = {
            let mut k = [0u8; 32];
            k[0] = 1;
            k
        };
        let mixed = (curve25519_dalek::edwards::CompressedEdwardsY(public(&SEED))
            .decompress()
            .unwrap()
            + curve25519_dalek::constants::EIGHT_TORSION[1])
            .compress()
            .to_bytes();
        for (key, why) in [(identity, "identity"), (mixed, "mixed order")] {
            let e = err(&Keys::new(ISSUER, &keys_json(&[("edge", key)])).status());
            assert_eq!(
                e,
                json!({"type": "WeakVerifyingKey", "detail": "edge"}),
                "{why}"
            );
        }
        let dup = Keys::new(
            ISSUER,
            &keys_json(&[("a", public(&SEED)), ("b", public(&SEED))]),
        );
        assert_eq!(err_type(&dup.status()), "DuplicateKey");
        assert_eq!(err_type(&Keys::new(ISSUER, "[]").status()), "EmptyKeySet");
        // A failed set answers every later call with its own error.
        let weak = Keys::new(ISSUER, &keys_json(&[("edge", identity)]));
        assert_eq!(
            err_type(&weak.check_signed_payload("x", "echo", NOW)),
            "WeakVerifyingKey"
        );
    }

    #[test]
    fn given_authorize_when_the_claims_lack_the_scope_or_the_tool_is_not_listed_then_it_is_refused()
    {
        let keys = test_keys();
        let manifest = Manifest::new(&echo_manifest());
        let read_only = signed_by(
            &SEED,
            "test-1",
            &claims("echo", &["echo:read"], NOW, NOW + 30.0),
        );
        let received = || Some(DIGEST.to_owned());
        assert_eq!(
            ok(&keys.authorize(&read_only, "echo", NOW, &manifest, "echo.say", received())),
            Value::Null
        );
        // The claims are for that call alone (D-409).
        for (tool, texts) in [("echo.say", None), ("echo.write", received())] {
            assert_eq!(
                err(&keys.authorize(&read_only, "echo", NOW, &manifest, tool, texts)),
                json!({"type": "WrongCall"})
            );
        }
        // D-196: echo:write is not Public, so the answer is UnknownTool,
        // as for a Tool the manifest doesn't list.
        let read_for_write = signed_by(
            &SEED,
            "test-1",
            &claims("echo", &["echo:read"], NOW, NOW + 30.0).replace("echo.say", "echo.write"),
        );
        assert_eq!(
            err(&keys.authorize(
                &read_for_write,
                "echo",
                NOW,
                &manifest,
                "echo.write",
                received()
            )),
            json!({"type": "UnknownTool", "detail": "echo.write"})
        );
        let fugue = Manifest::new(&manifest_json(
            "fugue",
            &[
                ("fugue.ask", "fugue:read"),
                ("fugue.reply", "fugue:respond"),
            ],
        ));
        let fugue_read = signed_by(
            &SEED,
            "test-1",
            &claims("fugue", &["fugue:read"], NOW, NOW + 30.0).replace("fugue.say", "fugue.reply"),
        );
        assert_eq!(
            err(&keys.authorize(&fugue_read, "fugue", NOW, &fugue, "fugue.reply", received())),
            json!({"type": "ScopeNotGranted", "detail": "fugue:respond"})
        );
        assert_eq!(
            err(&keys.authorize(&read_only, "echo", NOW, &manifest, "tonic.ask", received())),
            json!({"type": "UnknownTool", "detail": "tonic.ask"})
        );
        // authorize re-runs every post-signature check with the time it is given.
        assert_eq!(
            err_type(&keys.authorize(
                &read_only,
                "echo",
                NOW + 30.0,
                &manifest,
                "echo.say",
                received()
            )),
            "Expired"
        );
        let bad = Manifest::new("{");
        assert_eq!(
            err_type(&keys.authorize(&read_only, "echo", NOW, &bad, "echo.say", received())),
            "MalformedManifest"
        );
    }

    #[test]
    fn given_oversized_input_when_passed_then_the_size_error_names_the_byte_length() {
        let big = "x".repeat(MAX_MANIFEST_BYTES + 1);
        assert_eq!(
            err(&Manifest::new(&big).status()),
            json!({"type": "ManifestTooLarge", "detail": {"len": MAX_MANIFEST_BYTES + 1}})
        );
        let big = "é".repeat(MAX_SIGNED_CLAIMS_BYTES);
        let len = big.len();
        assert_eq!(
            err(&test_keys().check_signed_payload(&big, "echo", NOW)),
            json!({"type": "ClaimsTooLarge", "detail": {"len": len}})
        );
        assert_eq!(
            err(&signing_input(&big, "test-1")),
            json!({"type": "ClaimsTooLarge", "detail": {"len": len}})
        );
    }

    #[test]
    fn given_a_time_that_is_not_a_whole_number_of_seconds_in_range_then_time_out_of_range() {
        for bad in [-1.0, 0.5, f64::NAN, f64::INFINITY, 9_007_199_254_740_992.0] {
            assert_eq!(
                err_type(&last_used_due(None, bad)),
                "TimeOutOfRange",
                "{bad}"
            );
            assert_eq!(
                err_type(&last_used_due(Some(bad), 10.0)),
                "TimeOutOfRange",
                "{bad}"
            );
        }
        assert_eq!(
            ok(&last_used_due(None, 9_007_199_254_740_991.0)),
            json!(true)
        );
    }

    #[test]
    fn given_a_signature_that_is_not_64_bytes_when_assembled_then_malformed_claims() {
        let c = claims("echo", &["echo:read"], NOW, NOW + 30.0);
        assert_eq!(
            err_type(&assemble(&c, "test-1", &[0u8; 63])),
            "MalformedClaims"
        );
    }

    #[test]
    fn the_wasm_crate_never_turns_on_serde_jsons_raw_value() {
        let out = std::process::Command::new(env!("CARGO"))
            .args([
                "tree",
                "--offline",
                "--locked",
                "-p",
                "counterpoint-wasm",
                "-e",
                "features,normal",
                "-i",
                "serde_json",
            ])
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        let tree = String::from_utf8(out.stdout).unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(tree.contains("serde_json"), "{tree}");
        assert!(!tree.contains("raw_value"), "{tree}");
    }

    // ---------------------------------------------------------- acceptance

    #[test]
    fn given_the_last_used_interval_then_it_is_counterpoints_own() {
        assert_eq!(last_used_interval_secs(), LAST_USED_INTERVAL_SECS as f64);
    }

    #[test]
    fn given_the_limits_and_contract_version_then_they_are_counterpoints_own() {
        assert_eq!(
            parse(&limits()),
            json!({
                "max_manifest_bytes": MAX_MANIFEST_BYTES,
                "max_signed_claims_bytes": MAX_SIGNED_CLAIMS_BYTES,
                "max_email_bytes": MAX_EMAIL_BYTES,
                "max_scope_request_bytes": MAX_SCOPE_REQUEST_BYTES,
                "max_ui_resource_bytes": MAX_UI_RESOURCE_BYTES,
                "max_access_assertion_bytes": MAX_ACCESS_ASSERTION_BYTES,
                "max_access_keys_bytes": MAX_ACCESS_KEYS_BYTES,
                "max_call_text_bytes": counterpoint::MAX_CALL_TEXT_BYTES,
                "max_page_blocks_bytes": counterpoint::MAX_PAGE_BLOCKS_BYTES,
                "max_panel_answer_bytes": counterpoint::PanelVocabulary::shipped().unwrap().max_answer_bytes(),
                "contract_version": CONTRACT_VERSION.to_string(),
                "max_failed_codes": MAX_FAILED_CODES,
                "pending_lifetime_secs": PENDING_LIFETIME_SECS,
                "owner_session_secs": counterpoint::OWNER_SESSION_SECS,
                "owner_session_idle_secs": counterpoint::OWNER_SESSION_IDLE_SECS,
                "backup_set_size": BACKUP_SET_SIZE,
                "backup_code_chars": BACKUP_CODE_CHARS,
                "inbox_code_chars": counterpoint::INBOX_CODE_CHARS,
                "max_inbox_tries": counterpoint::MAX_INBOX_TRIES,
                "max_inbox_mails": counterpoint::MAX_INBOX_MAILS,
                "max_probe_timeout_ms": counterpoint::MAX_PROBE_TIMEOUT_MS,
                "max_input_required_bytes": counterpoint::MAX_INPUT_REQUIRED_BYTES,
                "max_retry_bytes": counterpoint::MAX_RETRY_BYTES,
                "max_release_bytes": counterpoint::MAX_RELEASE_BYTES,
            })
        );
    }

    #[test]
    fn given_a_manifest_when_parsed_then_it_comes_back_in_counterpoints_shape() {
        let v = ok(&Manifest::new(&echo_manifest()).status());
        assert_eq!(v["motif"], json!("echo"));
        assert_eq!(v["tools"][1]["required_scope"], json!("echo:write"));
        let e =
            err(&Manifest::new(&manifest_json("echo", &[("tonic.ask", "tonic:read")])).status());
        assert_eq!(e["type"], json!("ToolOutsideMotif"));
        assert_eq!(e["detail"], json!({"tool": "tonic.ask", "motif": "echo"}));
        let e = err(&Manifest::new("{").status());
        assert_eq!(
            e,
            json!({"type": "MalformedManifest", "detail": {"line": 1, "column": 1, "category": "Eof"}})
        );
    }

    #[test]
    fn given_manifests_and_an_oauth_scope_string_when_visible_tools_runs_then_only_granted_tools() {
        let manifests = vec![
            echo_manifest(),
            manifest_json("tonic", &[("tonic.ask", "tonic:read")]),
        ];
        let v = ok(&visible_tools(manifests.clone(), "echo:read tonic:read"));
        let names: Vec<&str> = v
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["echo.say", "tonic.ask"]);
        assert_eq!(
            err_type(&visible_tools(manifests.clone(), "echo:read  tonic:read")),
            "InvalidName"
        );
        assert_eq!(
            err_type(&visible_tools(vec!["{".to_owned()], "echo:read")),
            "MalformedManifest"
        );
    }

    #[test]
    fn given_a_binding_name_when_mapped_then_counterpoints_rule_decides() {
        assert_eq!(ok(&motif_for_binding("MOTIF_ECHO")), json!("echo"));
        assert_eq!(ok(&motif_for_binding("MOTIF_ECHO_")), json!("echo_"));
        assert_eq!(err_type(&motif_for_binding("MOTIF_Echo")), "InvalidName");
        assert_eq!(
            err(&motif_for_binding("MOTIF_CADENCE")),
            json!({"type": "ReservedMotif", "detail": "cadence"})
        );
    }

    #[test]
    fn given_bound_motifs_when_routing_and_issuing_claims_then_counterpoints_call_rules_apply() {
        let mut bound = Bound::new();
        assert_eq!(
            ok(&bound.accept_manifest("MOTIF_ECHO", &echo_manifest())),
            Value::Null
        );
        assert_eq!(
            err_type(&bound.accept_manifest("MOTIF_TONIC", &echo_manifest())),
            "ManifestMotifMismatch"
        );
        assert_eq!(
            err_type(&bound.accept_manifest("MOTIF_ECHO", &echo_manifest())),
            "MotifAlreadyBound"
        );
        assert_eq!(
            err_type(&bound.accept_manifest("motif_echo", &echo_manifest())),
            "InvalidName"
        );

        let routed = ok(&bound.route("echo.say"));
        assert_eq!(routed["motif"], json!("echo"));
        assert_eq!(routed["tool"]["name"], json!("echo.say"));
        assert_eq!(routed["may_write"], json!(false));
        assert_eq!(
            err(&bound.route("tonic.ask")),
            json!({"type": "UnknownTool", "detail": "tonic.ask"})
        );

        let seen = ok(&bound.visible_tools("echo:read"));
        assert_eq!(seen.as_array().unwrap().len(), 1);

        let ctx = |scopes: &str| {
            json!({"issuer": ISSUER, "subject": SUBJECT, "grant": "grant-1", "token_scopes": scopes, "request": "req-1"})
                .to_string()
        };
        let allowed =
            ok(&bound.claims_for_call(&ctx("echo:read echo:write tonic:read"), "echo.say", NOW));
        // The texts and digest named_call.rs pins, through this door (D-409).
        let c = ok(&claims_for(
            &allowed.to_string(),
            r#"{"text":"hé"}"#,
            Some(r#"{"a":1}"#.to_owned()),
            Some(String::new()),
            Some("[]".to_owned()),
        ));
        assert_eq!(
            c["call"],
            json!({"sha256": "5b8088f53c878faedf2739dbcd2c824dc7b4adf1c9103a9a9717476ac2fd3cac", "tool": "echo.say"})
        );
        // An allowed call isn't claims: it can't be signed as it is.
        assert_eq!(
            err_type(&signing_input(&allowed.to_string(), "k1")),
            "MalformedClaims"
        );
        assert_eq!(
            err_type(&claims_for(&c.to_string(), "{}", None, None, None)),
            "MalformedClaims"
        );
        assert_eq!(c["audience"], json!("echo"));
        assert_eq!(
            c["scopes"],
            json!(["echo:read"]),
            "only the Scope the Tool requires (D-409)"
        );
        assert_eq!(c["issued_at"], json!(NOW as u64));
        assert_eq!(c["expires_at"], json!(NOW as u64 + 30));
        assert_eq!(
            err(&bound.claims_for_call(&ctx("tonic:read"), "echo.say", NOW)),
            json!({"type": "ScopeNotGranted", "detail": "echo:read"})
        );
        // D-196: a non-Public Scope answers as an unlisted Tool.
        assert_eq!(
            err(&bound.claims_for_call(&ctx("echo:read"), "echo.write", NOW)),
            json!({"type": "UnknownTool", "detail": "echo.write"})
        );
        assert_eq!(
            err_type(&bound.claims_for_call(&ctx("tonic:read"), "tonic.ask", NOW)),
            "UnknownTool"
        );
        let extra = json!({"issuer": ISSUER, "subject": SUBJECT, "grant": "grant-1", "token_scopes": "echo:read", "request": "req-1", "admin": true}).to_string();
        assert_eq!(
            err_type(&bound.claims_for_call(&extra, "echo.say", NOW)),
            "MalformedClaims"
        );
    }

    #[test]
    fn given_claims_when_signing_input_and_assemble_run_then_the_result_is_counterpoints_own_signed_claims()
     {
        let c = claims("echo", &["echo:read"], NOW, NOW + 30.0);
        let native = signed_by(&SEED, "test-1", &c);
        let input = ok(&signing_input(&c, "test-1"));
        assert!(native.starts_with(&format!("{}.", input.as_str().unwrap())));
        let parts = ok(&split(&native));
        assert_eq!(parts["kid"], json!("test-1"));
        assert_eq!(parts["signing_input"], input);
        let sig: Vec<u8> = serde_json::from_value(parts["signature"].clone()).unwrap();
        assert_eq!(sig.len(), 64);
        assert_eq!(ok(&assemble(&c, "test-1", &sig)), json!(native));
        assert_eq!(
            ok(&test_keys().check_signed_payload(&native, "echo", NOW)),
            serde_json::from_str::<Value>(&c).unwrap()
        );
    }

    #[test]
    fn given_a_key_set_when_built_then_its_status_names_the_issuer_and_key_ids() {
        assert_eq!(
            ok(&test_keys().status()),
            json!({"issuer": ISSUER, "kids": ["test-1", "test-2"]})
        );
    }

    #[test]
    fn given_errors_when_serialized_then_each_has_a_type_and_only_its_own_detail() {
        assert_eq!(
            err(&split("a.b")),
            json!({"type": "MalformedClaims", "detail": "not four dot-separated segments"})
        );
        assert_eq!(
            err(&test_keys().check_signed_payload("a.b", "Echo", NOW)),
            json!({"type": "MalformedClaims", "detail": "not four dot-separated segments"})
        );
        let signed = signed_by(
            &SEED,
            "test-1",
            &claims("echo", &["echo:read"], NOW, NOW + 30.0),
        );
        assert_eq!(
            err(&test_keys().check_signed_payload(&signed, "Echo", NOW)),
            json!({"type": "InvalidName", "detail": {"kind": "MotifId", "value": "Echo"}})
        );
    }

    // ------------------------------------------------------ policy (CTR-0005)

    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    fn owner() -> Option<String> {
        Some(OWNER.to_owned())
    }

    // "Given a token-path call context whose subject is chat, when it is
    // parsed, then it is refused" (D-198): the token path's subject is a
    // SubjectId, and every near spelling is refused the same way.
    #[test]
    fn given_a_token_path_call_context_whose_subject_is_chat_or_near_it_when_parsed_then_refused() {
        let mut bound = Bound::new();
        ok(&bound.accept_manifest(
            "MOTIF_FUGUE",
            &manifest_json("fugue", &[("fugue.edit", "fugue:write")]),
        ));
        for subject in ["chat", "Chat", " chat", "chat "] {
            let ctx = json!({"issuer": ISSUER, "subject": subject, "grant": "grant-1", "token_scopes": "fugue:write", "request": "req-1"}).to_string();
            assert_eq!(
                err(&bound.claims_for_call(&ctx, "fugue.edit", NOW)),
                json!({"type": "InvalidOpaqueId", "detail": {"kind": "SubjectId", "len": subject.len()}}),
                "{subject:?}"
            );
        }
    }

    // "Given a chat call context holding a Private scope or a Scope the
    // policy doesn't list, when it is built, then it is refused naming that
    // Scope"; with Public Scopes it gives claims whose subject is chat.
    #[test]
    fn given_a_chat_call_context_when_claims_are_built_then_public_scopes_only_and_the_subject_is_chat()
     {
        let mut bound = Bound::new();
        ok(&bound.accept_manifest(
            "MOTIF_FUGUE",
            &manifest_json(
                "fugue",
                &[("fugue.ask", "fugue:read"), ("fugue.edit", "fugue:write")],
            ),
        ));
        let ctx = |scopes: &str| {
            json!({"issuer": ISSUER, "grant": "grant-1", "token_scopes": scopes, "request": "req-1"}).to_string()
        };
        for extra in ["fugue:write", "fugue:read_private", "tonic:write"] {
            assert_eq!(
                err(&bound.chat_claims_for_call(
                    &ctx(&format!("fugue:read {extra}")),
                    "fugue.ask",
                    NOW
                )),
                json!({"type": "ScopesNotGrantable", "detail": extra}),
                "{extra}"
            );
        }
        let allowed =
            ok(&bound.chat_claims_for_call(&ctx("antiphon:send fugue:read"), "fugue.ask", NOW));
        let c = ok(&claims_for(&allowed.to_string(), "{}", None, None, None));
        assert_eq!(c["subject"], json!("chat"));
        assert_eq!(c["scopes"], json!(["fugue:read"]));
        // A chat context can't carry a subject at all.
        let with_subject = json!({"issuer": ISSUER, "subject": SUBJECT, "grant": "grant-1", "token_scopes": "fugue:read", "request": "req-1"}).to_string();
        assert_eq!(
            err_type(&bound.chat_claims_for_call(&with_subject, "fugue.ask", NOW)),
            "MalformedClaims"
        );
    }

    // FUG-0019, D-463: the page call's context names a Scope and nothing about
    // who asks, and a token's or the chat's context can't hold that Scope.
    #[test]
    fn given_a_page_scope_when_passed_by_another_door_or_with_a_subject_or_grant_then_refused() {
        assert_eq!(
            ok(&page_scopes()),
            json!(["fugue:preview", "repertoire:confirmed", "repertoire:review"])
        );
        let mut bound = Bound::new();
        ok(&bound.accept_manifest(
            "MOTIF_FUGUE",
            &manifest_json("fugue", &[("fugue.shared_draft", "fugue:preview")]),
        ));
        assert_eq!(ok(&bound.visible_tools("fugue:preview")), json!([]));
        let refused = json!({"type": "ScopesNotGrantable", "detail": "fugue:preview"});
        let chat = json!({"issuer": ISSUER, "grant": "page", "token_scopes": "fugue:preview", "request": "req-1"});
        let mut token = chat.clone();
        token["subject"] = json!(OWNER);
        assert_eq!(
            err(&bound.chat_claims_for_call(&chat.to_string(), "fugue.shared_draft", NOW)),
            refused
        );
        assert_eq!(
            err(&bound.claims_for_call(&token.to_string(), "fugue.shared_draft", NOW)),
            refused
        );
        let page = json!({"issuer": ISSUER, "scope": "fugue:preview", "request": "req-1"});
        for (field, value) in [
            ("subject", OWNER),
            ("grant", "page"),
            ("token_scopes", "fugue:preview"),
        ] {
            let mut more = page.clone();
            more[field] = json!(value);
            let answer =
                bound.page_check_call(&more.to_string(), "fugue.shared_draft", NOW, "{}", "{}");
            assert_eq!(err_type(&answer), "MalformedClaims", "{field}");
        }
        // CAD-0014: a Scope of the Owner's pages doesn't fit this door.
        for owners in ["repertoire:review", "repertoire:confirmed"] {
            let mut other = page.clone();
            other["scope"] = json!(owners);
            let answer =
                bound.page_check_call(&other.to_string(), "fugue.shared_draft", NOW, "{}", "{}");
            assert_eq!(
                err(&answer),
                json!({"type": "ScopesNotGrantable", "detail": owners})
            );
        }
    }

    // CTR-0005 code review round 1: "Given Scope claims whose Subject is
    // chat and that hold a Scope beyond the Public scope set, when built,
    // deserialised or verified, then they are refused naming it". At the
    // edge, nothing signs them. Claims JSON that breaks any claims rule is
    // refused here as MalformedClaims (as for a lifetime over 60 seconds);
    // the Rust tests pin the named ScopesNotGrantable.
    #[test]
    fn given_chat_claims_holding_more_than_public_scopes_when_signing_input_or_assemble_runs_then_refused()
     {
        let chat_claims = |scopes: &[&str]| {
            json!({
                "issuer": ISSUER, "audience": "fugue",
                "call": {"sha256": DIGEST, "tool": "fugue.say"},
                "subject": "chat", "grant": "grant-1",
                "scopes": scopes, "issued_at": NOW as u64, "expires_at": NOW as u64 + 30,
                "request": "req-1",
            })
            .to_string()
        };
        for extra in ["fugue:read_private", "fugue:write"] {
            let c = chat_claims(&["fugue:read", extra]);
            let refused =
                json!({"type": "MalformedClaims", "detail": "claims are not of the right shape"});
            assert_eq!(err(&signing_input(&c, "test-1")), refused, "{extra}");
            assert_eq!(err(&assemble(&c, "test-1", &[0; 64])), refused, "{extra}");
        }
        assert!(
            ok(&signing_input(
                &chat_claims(&["fugue:read", "fugue:respond"]),
                "test-1"
            ))
            .is_string()
        );
    }

    // FER-0017: the agents' set, exact membership of it, and what can publish.
    #[test]
    fn given_the_agents_set_entry_points_then_they_answer_counterpoints_set() {
        let set = "fugue:read fugue:read_private fugue:write repertoire:propose repertoire:read repertoire:shelf tonic:read";
        assert_eq!(
            ok(&owner_agent_scopes()),
            json!([
                "fugue:read",
                "fugue:read_private",
                "fugue:write",
                "repertoire:propose",
                "repertoire:read",
                "repertoire:shelf",
                "tonic:read"
            ])
        );
        assert_eq!(ok(&is_owner_agents(set)), json!(true));
        assert_eq!(ok(&can_publish(set)), json!(true));
        for other in [
            "",
            "repertoire:read",
            "repertoire:propose repertoire:read repertoire:shelf",
            "fugue:read repertoire:propose repertoire:read repertoire:shelf tonic:read",
            "repertoire:curate fugue:read fugue:read_private fugue:write repertoire:propose repertoire:read repertoire:shelf tonic:read",
        ] {
            assert_eq!(ok(&is_owner_agents(other)), json!(false), "{other}");
        }
        assert_eq!(ok(&can_publish("antiphon:write fugue:read")), json!(true));
        for bad in ["repertoire:*", "offline_access"] {
            assert!(err(&is_owner_agents(bad)).is_object(), "{bad}");
            assert!(err(&can_publish(bad)).is_object(), "{bad}");
        }
    }

    #[test]
    fn given_the_policy_entry_points_then_they_answer_counterpoints_policy() {
        assert_eq!(
            ok(&public_scopes()),
            json!([
                "antiphon:send",
                "arpeggio:read",
                "cadence:read",
                "echo:read",
                "fugue:read",
                "fugue:respond",
                "repertoire:join",
                "repertoire:read",
                "tonic:read"
            ])
        );
        assert_eq!(
            ok(&chat_model_scopes()),
            json!([
                "arpeggio:read",
                "cadence:read",
                "echo:read",
                "fugue:read",
                "repertoire:read",
                "tonic:read"
            ])
        );
        assert_eq!(
            ok(&grantable_scopes(VISITOR, owner())),
            ok(&public_scopes())
        );
        assert_eq!(ok(&grantable_scopes("chat", owner())), ok(&public_scopes()));
        assert_eq!(ok(&grantable_scopes(OWNER, None)), ok(&public_scopes()));
        assert_eq!(
            ok(&grantable_scopes(OWNER, owner()))
                .as_array()
                .unwrap()
                .len(),
            20
        );
        assert_eq!(
            ok(&grant_scopes(
                "arpeggio:read arpeggio:write tonic:write",
                VISITOR,
                owner()
            )),
            json!(["arpeggio:read"])
        );
        assert_eq!(
            ok(&grant_scopes(
                "arpeggio:read arpeggio:write",
                OWNER,
                owner()
            )),
            json!(["arpeggio:read", "arpeggio:write"])
        );
        // TON-0007 (D-351): tonic:write is Private, the Owner's only.
        assert_eq!(
            ok(&grant_scopes(
                "arpeggio:read arpeggio:write tonic:write",
                OWNER,
                owner()
            )),
            json!(["arpeggio:read", "arpeggio:write", "tonic:write"])
        );
        assert_eq!(
            ok(&check_held_scopes("arpeggio:write", OWNER, owner())),
            Value::Null
        );
        assert_eq!(
            err(&check_held_scopes(
                "arpeggio:read arpeggio:write",
                VISITOR,
                owner()
            )),
            json!({"type": "ScopesNotGrantable", "detail": "arpeggio:write"})
        );
        assert_eq!(ok(&is_owner(OWNER, owner())), json!(true));
        assert_eq!(ok(&is_owner(VISITOR, owner())), json!(false));
        assert_eq!(ok(&is_owner("chat", owner())), json!(false));
        assert_eq!(ok(&is_owner(OWNER, None)), json!(false));
        assert_eq!(
            ok(&split_scope_request(Some(
                "fugue:read offline_access".to_owned()
            ))),
            json!({"scopes": ["fugue:read"], "offline_access": true, "defaulted": false})
        );
        assert_eq!(
            ok(&split_scope_request(None)),
            json!({"scopes": ok(&public_scopes()), "offline_access": false, "defaulted": true})
        );
        assert_eq!(
            ok(&normalise_email("  Visitor+Tag@Example.TEST ")),
            json!("visitor+tag@example.test")
        );
        assert_eq!(
            ok(&subject_id_from_digest(&[0; 32])),
            json!("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
        );
    }

    #[test]
    fn given_bad_policy_input_when_passed_then_counterpoints_refusal_without_echo() {
        assert_eq!(
            err(&grantable_scopes(VISITOR, Some("chat".to_owned()))),
            json!({"type": "InvalidOpaqueId", "detail": {"kind": "OwnerSubject", "len": 4}})
        );
        assert_eq!(
            err(&grantable_scopes(VISITOR, Some(String::new()))),
            json!({"type": "InvalidOpaqueId", "detail": {"kind": "OwnerSubject", "len": 0}})
        );
        assert_eq!(
            err(&is_owner("Chat", owner())),
            json!({"type": "InvalidOpaqueId", "detail": {"kind": "Subject", "len": 4}})
        );
        for len in [0, 31, 33, 64] {
            assert_eq!(
                err(&subject_id_from_digest(&vec![7; len])),
                json!({"type": "InvalidOpaqueId", "detail": {"kind": "SubjectDigest", "len": len}})
            );
        }
        let e = err(&normalise_email("zqx\u{212a}marker@example.test"));
        assert_eq!(e["type"], json!("InvalidEmail"));
        assert!(!e.to_string().contains("zqx"), "{e}");
        let long = " ".repeat(MAX_EMAIL_BYTES + 1);
        assert_eq!(
            err(&normalise_email(&long)),
            json!({"type": "EmailTooLong", "detail": {"len": MAX_EMAIL_BYTES + 1}})
        );
        let long = "x".repeat(MAX_SCOPE_REQUEST_BYTES + 1);
        assert_eq!(
            err(&split_scope_request(Some(long))),
            json!({"type": "ScopeRequestTooLarge", "detail": {"len": MAX_SCOPE_REQUEST_BYTES + 1}})
        );
        assert_eq!(
            err_type(&split_scope_request(Some("Fugue:read".to_owned()))),
            "InvalidName"
        );
    }
}
