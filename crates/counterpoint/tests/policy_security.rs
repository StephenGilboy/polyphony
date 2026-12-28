//! Security tests for Counterpoint's access policy (CTR-0005, D-35): one or
//! more per `security:` line of the story, as attacker scenarios, plus the
//! abuse cases the plan names (identity confusion, scope escalation,
//! oversized input, leakage, injection through an address). D-196's call
//! answers are in `calls_behaviour.rs` and `claims_behaviour.rs`; the WASM
//! and TypeScript entry points repeat the edge-facing ones.

use counterpoint::{
    CallContext, CallDigest, ClaimsFields, CounterpointError, Effect, GrantId, Issuer,
    MAX_SCOPE_REQUEST_BYTES, NamedCall, OAUTH_LEVEL_TOKENS, OwnerSubject, PageKind, Reach,
    RequestId, SCOPE_POLICY, Scope, ScopeClaims, ScopeSet, Subject, SubjectId, ToolName,
    grant_scopes, grantable_scopes, is_owner, normalise_email, split_scope_request,
};

#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    // Synthetic SubjectIds and address, never anyone's.
    pub(crate) const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    pub(crate) const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";
    pub(crate) const OWNER_EMAIL: &str = "owner.marker@example.test";

    pub(crate) fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    pub(crate) fn scopes(items: &[&str]) -> ScopeSet {
        items.iter().map(|s| scope(s)).collect()
    }

    pub(crate) fn subject(s: &str) -> Subject {
        Subject::Verified(SubjectId::try_from(s).unwrap())
    }

    pub(crate) fn owner() -> OwnerSubject {
        OwnerSubject::try_from(OWNER).unwrap()
    }

    pub(crate) fn private_scopes() -> Vec<&'static str> {
        SCOPE_POLICY
            .iter()
            .filter(|(_, reach, _)| *reach == Reach::Private)
            .map(|(s, _, _)| *s)
            .collect()
    }

    /// Whether `raw`, as a whole scope request, could ever give the Owner
    /// `target`: refused, or granted without it.
    pub(crate) fn never_grants(raw: &str, target: &str) -> bool {
        match split_scope_request(Some(raw)) {
            Err(_) => true,
            Ok(request) => !grant_scopes(&request.scopes, &subject(OWNER), Some(&owner()))
                .allows(&scope(target)),
        }
    }

    pub(crate) fn assert_no_echo(err: &CounterpointError, input: &str) {
        for text in [err.to_string(), format!("{err:?}")] {
            assert!(
                input.is_empty() || !text.contains(input),
                "{text:?} echoes {input:?}"
            );
        }
        let json = serde_json::to_string(err).unwrap();
        assert!(input.is_empty() || !json.contains(input), "{json} echoes");
    }
}

#[cfg(test)]
mod security {
    use super::*;

    // "Given a client asks for a Private scope for a Subject that is not the
    // Owner, when the granted Scopes are worked out, then the Private scope
    // is silently left out and nothing else changes"
    #[test]
    fn given_a_visitor_asking_for_private_scopes_when_granted_then_they_are_silently_left_out() {
        for private in private_scopes() {
            let asked = scopes(&["fugue:read", "antiphon:send", private]);
            for who in [subject(VISITOR), Subject::chat()] {
                assert_eq!(
                    grant_scopes(&asked, &who, Some(&owner())),
                    scopes(&["antiphon:send", "fugue:read"]),
                    "{private}"
                );
            }
            // The Owner asking for it gets it.
            assert!(grant_scopes(&asked, &subject(OWNER), Some(&owner())).allows(&scope(private)));
        }
    }

    // "Given a scope string with a Scope that differs from a Private scope
    // only by case, whitespace, a look-alike character or a wildcard, when it
    // is parsed, then it is refused or matches nothing, never the Private
    // scope"
    #[test]
    fn given_near_spellings_of_a_private_scope_when_requested_by_the_owner_then_refused_or_never_granted()
     {
        for private in private_scopes() {
            let (motif, verb) = private.split_once(':').unwrap();
            let variants = [
                private.to_uppercase(),
                format!("{}{}", private[..1].to_uppercase(), &private[1..]),
                format!(" {private}"),
                format!("{private} "),
                format!("{private}\t"),
                format!("{motif}: {verb}"),
                format!("{motif}\u{ff1a}{verb}"),
                format!("{motif}:{verb}\u{200b}"),
                format!("\u{feff}{private}"),
                private.replace('a', "\u{430}"),
                private.replace('e', "\u{435}"),
                private.replace('i', "\u{456}"),
                format!("{motif}:*"),
                format!("*:{verb}"),
                format!("{private}*"),
                "*".to_owned(),
                format!("{motif}:{verb}s"),
                format!("{motif}_:{verb}"),
                format!("{motif}::{verb}"),
                format!("{private}  fugue:read"),
            ];
            // A replace that found nothing to replace is no near spelling.
            for v in variants.iter().filter(|v| v.as_str() != private) {
                assert!(never_grants(v, private), "{v:?} grants {private}");
            }
            assert!(
                !never_grants(private, private),
                "the exact spelling must work"
            );
        }
    }

    // "Given an address that differs from the Owner's only by a plus tag, an
    // extra dot, a look-alike or an invisible character, when it is
    // normalised, then it never yields the Owner's normalised address"
    #[test]
    fn given_addresses_near_the_owners_when_normalised_then_never_the_owners() {
        let owners = normalise_email(OWNER_EMAIL).unwrap();
        for near in [
            "owner.marker+x@example.test",
            "owner.marker+@example.test",
            "ownermarker@example.test",
            "owner..marker@example.test",
            "owner.mar.ker@example.test",
            "owner.marker@example.test.",
            "owner.marker@exampl.etest",
            "\u{43e}wner.marker@example.test",
            "owner.m\u{430}rker@example.test",
            "owner.marker@\u{435}xample.test",
            "owner.marker\u{200b}@example.test",
            "owner.mar\u{200d}ker@example.test",
            "\u{feff}owner.marker@example.test",
            "owner.marker@example.test\u{00a0}",
            "owner.marker@example.test\u{0}",
            "owner.marker@example\u{3002}test",
        ] {
            if let Ok(e) = normalise_email(near) {
                assert_ne!(e, owners, "{near:?}");
            }
        }
    }

    // "Given an address holding a refused character, a control character or
    // no single @, when it is normalised, then it is refused and the error
    // echoes none of the input"
    #[test]
    fn given_an_address_with_a_refused_character_a_control_character_or_no_single_at_then_refused_without_echo()
     {
        for bad in [
            "",
            "   ",
            "zqxmarker",
            "zqxmarker.example.test",
            "zqx@marker@example.test",
            "@zqxmarker.example.test",
            "zqxmarker@",
            "zqx\r\nBcc: x@example.test",
            "zqx\nmarker@example.test",
            "zqx\0marker@example.test",
            "zqx\u{7f}marker@example.test",
            "zqx\tmarker@example.test",
            "zqx marker@example.test",
            "<zqxmarker@example.test>",
            "zqx,marker@example.test",
            "zqx;marker@example.test",
            "zqx:marker@example.test",
            "\"zqxmarker\"@example.test",
            "zqx(marker)@example.test",
            "zqx\\marker@example.test",
            "zqx[marker]@example.test",
            ".zqxmarker@example.test",
            "zqxmarker.@example.test",
            "zqx..marker@example.test",
            "zqxmarker@example",
            "zqxmarker@.example.test",
            "zqxmarker@example..test",
            "zqxmarker@example.test.",
            "zqxmarker@-example.test",
            "zqxmarker@example-.test",
            "zqxmarker@exa_mple.test",
            "zqxmarker@[127.0.0.1]",
            "zqxmarker@example.test:25",
            "zqxmarker@exam ple.test",
        ] {
            let err = normalise_email(bad).unwrap_err();
            assert!(
                matches!(err, CounterpointError::InvalidEmail(_)),
                "{bad:?}: {err:?}"
            );
            assert_no_echo(&err, bad.trim());
            assert_no_echo(&err, "zqx");
        }
    }

    // "Given no Owner SubjectId is configured, when grantable_scopes runs,
    // then no Subject is the Owner and no Private scope is grantable"
    #[test]
    fn given_no_owner_configured_then_no_subject_is_the_owner_and_no_private_scope_is_grantable() {
        for who in [subject(OWNER), subject(VISITOR), Subject::chat()] {
            assert!(!is_owner(&who, None));
            assert_eq!(grantable_scopes(&who, None), ScopeSet::public());
            let all: ScopeSet = SCOPE_POLICY.iter().map(|(s, _, _)| scope(s)).collect();
            assert_eq!(grant_scopes(&all, &who, None), ScopeSet::public());
        }
    }

    // "Given the reserved chat Subject, when it is checked against the
    // configured Owner, then it is never the Owner, even if the configured
    // value is the chat Subject's spelling"
    #[test]
    fn given_the_chat_subject_then_it_is_never_the_owner_and_chat_can_not_be_configured_as_owner() {
        assert!(!is_owner(&Subject::chat(), Some(&owner())));
        assert!(!is_owner(&Subject::chat(), None));
        assert!(OwnerSubject::try_from("chat").is_err());
        assert!(SubjectId::try_from("chat").is_err());
        assert_eq!(
            grantable_scopes(&Subject::chat(), Some(&owner())),
            ScopeSet::public()
        );
    }

    // "Given a Scope listed as both Public and Private, or a write Scope
    // missing from the policy, when the crate's tests run, then they fail":
    // every row is a real Scope listed once, only read verbs are reads, and
    // the table is pinned, so a new or changed row needs a reviewed test
    // change.
    #[test]
    fn the_policy_table_lists_each_scope_once_with_reads_only_for_read_verbs_and_is_pinned() {
        let mut seen = std::collections::BTreeSet::new();
        for (s, _, effect) in SCOPE_POLICY {
            let parsed = scope(s);
            assert!(seen.insert(parsed.clone()), "{s} listed twice");
            let read_verb = matches!(parsed.verb().as_str(), "preview" | "read" | "read_private");
            assert_eq!(*effect == Effect::Read, read_verb, "{s}");
        }
        let pinned: Vec<(&str, Reach, Effect)> = vec![
            ("antiphon:read_private", Reach::Private, Effect::Read),
            ("antiphon:send", Reach::Public, Effect::Write),
            ("antiphon:write", Reach::Private, Effect::Write),
            ("arpeggio:read", Reach::Public, Effect::Read),
            ("arpeggio:read_private", Reach::Private, Effect::Read),
            ("arpeggio:write", Reach::Private, Effect::Write),
            ("cadence:read", Reach::Public, Effect::Read),
            ("cadence:read_private", Reach::Private, Effect::Read),
            ("echo:read", Reach::Public, Effect::Read),
            ("fugue:preview", Reach::Page(PageKind::Open), Effect::Read),
            ("fugue:read", Reach::Public, Effect::Read),
            ("fugue:read_private", Reach::Private, Effect::Read),
            ("fugue:respond", Reach::Public, Effect::Write),
            ("fugue:write", Reach::Private, Effect::Write),
            (
                "repertoire:confirmed",
                Reach::Page(PageKind::Owner),
                Effect::Write,
            ),
            ("repertoire:curate", Reach::Private, Effect::Write),
            ("repertoire:join", Reach::Public, Effect::Write),
            ("repertoire:propose", Reach::Private, Effect::Write),
            ("repertoire:read", Reach::Public, Effect::Read),
            (
                "repertoire:review",
                Reach::Page(PageKind::Owner),
                Effect::Write,
            ),
            ("repertoire:shelf", Reach::Private, Effect::Write),
            ("tonic:read", Reach::Public, Effect::Read),
            ("tonic:write", Reach::Private, Effect::Write),
        ];
        let mut table: Vec<(&str, Reach, Effect)> = SCOPE_POLICY.to_vec();
        table.sort_by_key(|(s, _, _)| *s);
        assert_eq!(table, pinned);
        // Nothing in the table names a person: only Motif Scopes.
        for (s, _, _) in SCOPE_POLICY {
            assert!(!s.contains('@'), "{s}");
        }
    }

    // "Given an address with a full-width or look-alike @, a second @ after
    // normalising, or any non-ASCII character, when it is normalised, then
    // it is refused (validated after normalising)"
    #[test]
    fn given_a_look_alike_at_a_second_at_or_any_non_ascii_character_when_normalised_then_refused() {
        for bad in [
            "owner.marker\u{ff20}example.test",
            "owner.marker\u{fe6b}example.test",
            "owner.marker\u{ff20}evil.test@example.test",
            "owner.marker@example.test\u{ff20}evil.test",
            "owner.marker@evil.test@example.test",
            "own\u{e9}r@example.test",
            "owner@exampl\u{e9}.test",
            "owner@b\u{fc}cher.example",
            "\u{1f600}@example.test",
            "owner\u{0301}@example.test",
            "\u{2028}owner@example.test",
            "\u{3000}owner@example.test",
        ] {
            assert!(
                matches!(
                    normalise_email(bad),
                    Err(CounterpointError::InvalidEmail(_))
                ),
                "{bad:?}"
            );
        }
    }

    // "Given an address holding the Kelvin sign, a dotless i or another
    // character that Unicode lower-cases to ASCII, when it is normalised,
    // then it is refused and never yields an ASCII address"
    #[test]
    fn given_characters_that_unicode_folds_to_ascii_when_normalised_then_refused() {
        for bad in [
            "\u{212a}elvin@example.test",
            "adm\u{131}n@example.test",
            "\u{130}nfo@example.test",
            "o\u{fb00}ice@example.test",
            "\u{17f}ales@example.test",
            "owner@\u{212a}.example.test",
            "\u{212b}ngstrom@example.test",
        ] {
            assert!(
                matches!(
                    normalise_email(bad),
                    Err(CounterpointError::InvalidEmail(_))
                ),
                "{bad:?}"
            );
        }
    }

    // "Given claims or a call context whose Subject is a spelling near chat
    // (case, padding, 43 characters ending in chat), when parsed, then it is
    // refused or is a verified SubjectId, never the chat Subject"
    #[test]
    fn given_spellings_near_chat_when_parsed_as_a_subject_then_refused_or_verified_never_chat() {
        let ends_in_chat_42 = format!("{}chat", "A".repeat(38));
        let ends_in_chat_43 = format!("{}chat", "A".repeat(39));
        let chat_then_valid = format!("{}chatA", "A".repeat(38));
        for near in [
            "Chat",
            "CHAT",
            " chat",
            "chat ",
            "chat\n",
            "chat\0",
            "chat=",
            "\"chat\"",
            "ch\u{430}t",
            "c\u{200b}hat",
            "chats",
            "cha",
            "",
            ends_in_chat_42.as_str(),
            ends_in_chat_43.as_str(),
            chat_then_valid.as_str(),
        ] {
            match Subject::try_from(near) {
                Ok(s) => {
                    assert!(!s.is_chat(), "{near:?}");
                    assert!(s.verified().is_some(), "{near:?}");
                }
                Err(e) => assert_no_echo(&e, near),
            }
        }
        assert!(
            Subject::try_from(chat_then_valid.as_str())
                .unwrap()
                .verified()
                .is_some()
        );

        // In claims JSON too: only exactly "chat" is the chat Subject.
        let claims_with = |sub: &str| {
            serde_json::json!({
                "audience": "fugue", "call": {"sha256": "0".repeat(64), "tool": "fugue.latest"},
                "expires_at": 1_765_000_030_u64, "grant": "grant-1",
                "issued_at": 1_765_000_000_u64, "issuer": "https://example.test/mcp",
                "request": "req-1", "scopes": ["fugue:read"], "subject": sub,
            })
        };
        for near in [
            "Chat",
            "CHAT",
            " chat",
            "chat ",
            "ch\u{430}t",
            ends_in_chat_43.as_str(),
        ] {
            assert!(
                serde_json::from_value::<ScopeClaims>(claims_with(near)).is_err(),
                "{near:?}"
            );
        }
        let chat_claims: ScopeClaims = serde_json::from_value(claims_with("chat")).unwrap();
        assert!(chat_claims.subject().is_chat());
    }

    // "Given a configured Owner value that is empty, malformed or chat, when
    // it is parsed, then it is refused and the error echoes none of it"
    #[test]
    fn given_an_owner_value_that_is_empty_malformed_or_chat_when_parsed_then_refused_without_echo()
    {
        let padded = format!(" {OWNER}");
        let near = format!("{}B", &OWNER[..42]);
        for bad in [
            "",
            "chat",
            "Chat",
            "owner.marker@example.test",
            padded.as_str(),
            &OWNER[..42],
            near.as_str(),
            "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA=",
        ] {
            let err = OwnerSubject::try_from(bad).unwrap_err();
            assert_eq!(
                err,
                CounterpointError::InvalidOpaqueId {
                    kind: "OwnerSubject",
                    len: bad.len()
                },
                "{bad:?}"
            );
            assert_no_echo(&err, bad);
            assert_no_echo(&err, "OwnerMarker");
        }
    }

    // "Given a scope request over the size limit, when it is split, then it
    // is refused by length before any parsing"
    #[test]
    fn given_a_scope_request_over_the_size_limit_when_split_then_refused_by_length_first() {
        let max = MAX_SCOPE_REQUEST_BYTES;
        let well_formed = std::iter::repeat_n("fugue:read", max)
            .collect::<Vec<_>>()
            .join(" ");
        let over_garbage = "\u{0}".repeat(max + 1);
        for raw in [&well_formed[..=max], over_garbage.as_str(), &well_formed] {
            assert_eq!(
                split_scope_request(Some(raw)),
                Err(CounterpointError::ScopeRequestTooLarge { len: raw.len() })
            );
        }
        // At the limit it is parsed (and this one is refused as a bad token,
        // not by length).
        let at = "\u{0}".repeat(max);
        assert!(matches!(
            split_scope_request(Some(&at)),
            Err(CounterpointError::InvalidName { .. })
        ));
    }

    // "Given a token-path call context whose subject is chat, when it is
    // parsed, then it is refused": the token path takes a SubjectId, which
    // can't be spelled chat; the WASM entry point's wire test is in
    // counterpoint-wasm's entry_points.rs.
    #[test]
    fn given_chat_as_a_token_path_subject_then_it_is_no_subject_id() {
        assert_eq!(
            SubjectId::try_from("chat"),
            Err(CounterpointError::InvalidOpaqueId {
                kind: "SubjectId",
                len: 4
            })
        );
        let ctx = CallContext::verified(
            Issuer::try_from("https://example.test/mcp").unwrap(),
            SubjectId::try_from(VISITOR).unwrap(),
            GrantId::try_from("grant-1").unwrap(),
            scopes(&["arpeggio:write"]),
            RequestId::try_from("req-1").unwrap(),
        )
        .unwrap();
        assert!(!ctx.subject().is_chat());
    }

    // "Given a chat call context holding a Private scope or a Scope the
    // policy doesn't list, when it is built, then it is refused naming that
    // Scope"
    #[test]
    fn given_a_chat_call_context_holding_more_than_public_scopes_when_built_then_refused_naming_the_scope()
     {
        let chat = |held: &[&str]| {
            CallContext::chat(
                Issuer::try_from("https://example.test/mcp").unwrap(),
                GrantId::try_from("grant-1").unwrap(),
                scopes(held),
                RequestId::try_from("req-1").unwrap(),
            )
        };
        for extra in private_scopes()
            .into_iter()
            .chain(["tonic:admin", "echo:write"])
        {
            assert_eq!(
                chat(&["antiphon:send", "fugue:read", extra]).map(|_| ()),
                Err(CounterpointError::ScopesNotGrantable(scope(extra))),
                "{extra}"
            );
        }
        let ok = chat(&["antiphon:send", "arpeggio:read", "fugue:read"]).unwrap();
        assert!(ok.subject().is_chat());
        assert_eq!(
            ok.token_scopes(),
            &scopes(&["antiphon:send", "arpeggio:read", "fugue:read"])
        );
        // D-91's chat-model set is within what a chat context may hold.
        assert!(chat(&["arpeggio:read", "echo:read", "fugue:read"]).is_ok());
    }

    // "Given Scope claims whose Subject is chat and that hold a Scope beyond
    // the Public scope set, when built, deserialised or verified, then they
    // are refused naming it" (code review round 1). Verifying a signed
    // payload is in `claims_behaviour.rs`.
    #[test]
    fn given_chat_claims_holding_more_than_public_scopes_when_built_or_deserialised_then_refused_naming_the_scope()
     {
        let fields = |audience: &str, held: &[&str]| ClaimsFields {
            issuer: Issuer::try_from("https://example.test/mcp").unwrap(),
            audience: counterpoint::MotifId::try_from(audience).unwrap(),
            call: NamedCall {
                sha256: CallDigest::try_from("0".repeat(64)).unwrap(),
                tool: ToolName::try_from(format!("{audience}.x")).unwrap(),
            },
            subject: Subject::chat(),
            grant: GrantId::try_from("grant-1").unwrap(),
            scopes: scopes(held),
            issued_at: counterpoint::UnixSeconds::try_from(1_765_000_000).unwrap(),
            expires_at: counterpoint::UnixSeconds::try_from(1_765_000_030).unwrap(),
            request: RequestId::try_from("req-1").unwrap(),
        };
        let json = |audience: &str, held: &[&str]| {
            serde_json::json!({
                "audience": audience,
                "call": {"sha256": "0".repeat(64), "tool": format!("{audience}.x")},
                "expires_at": 1_765_000_030_u64, "grant": "grant-1",
                "issued_at": 1_765_000_000_u64, "issuer": "https://example.test/mcp",
                "request": "req-1", "scopes": held, "subject": "chat",
            })
        };
        for extra in private_scopes()
            .into_iter()
            .chain(["tonic:admin", "echo:write"])
        {
            let audience = extra.split(':').next().unwrap();
            let public = ScopeSet::public();
            let mut held: Vec<&str> = public
                .iter()
                .map(|s| s.as_str())
                .filter(|s| s.starts_with(&format!("{audience}:")))
                .collect();
            held.push(extra);
            held.sort_unstable();
            let refused = Err(CounterpointError::ScopesNotGrantable(scope(extra)));
            assert_eq!(
                ScopeClaims::new(fields(audience, &held)),
                refused,
                "{extra}"
            );
            let decoded = serde_json::from_value::<ScopeClaims>(json(audience, &held));
            let err = decoded.unwrap_err().to_string();
            assert!(err.contains(extra), "{extra}: {err}");
        }
        // Public scopes, and the same Private scope for a verified Subject,
        // are still accepted.
        assert!(ScopeClaims::new(fields("arpeggio", &["arpeggio:read"])).is_ok());
        let mut verified = fields("arpeggio", &["arpeggio:read", "arpeggio:write"]);
        verified.subject = subject(VISITOR);
        assert!(ScopeClaims::new(verified).is_ok());
    }

    // Abuse case: injection through inputs. An accepted address holds no
    // character that could end a header or add a recipient.
    #[test]
    fn given_any_accepted_address_then_it_holds_no_header_or_recipient_separator() {
        use proptest::prelude::*;
        let mut runner = proptest::test_runner::TestRunner::default();
        runner
            .run(&"[ -~\t\r\n]{0,80}", |raw| {
                if let Ok(e) = normalise_email(&raw) {
                    for c in [
                        '\r', '\n', '<', '>', ',', ';', '"', ':', ' ', '\t', '(', ')', '\\',
                    ] {
                        prop_assert!(!e.as_str().contains(c), "{:?}", raw);
                    }
                    prop_assert_eq!(e.as_str().matches('@').count(), 1);
                }
                Ok(())
            })
            .unwrap();
    }

    // Abuse case: leakage. A normalised address is personal data: its Debug
    // form never shows it.
    #[test]
    fn given_a_normalised_email_when_debug_printed_then_the_address_is_redacted() {
        let e = normalise_email(OWNER_EMAIL).unwrap();
        let shown = format!("{e:?}");
        assert!(!shown.contains("owner"), "{shown}");
        assert!(!shown.contains("example"), "{shown}");
    }

    // Abuse case: leakage (FU-583). The Owner's SubjectId is held as a secret
    // (D-72): an `OwnerSubject`'s Debug form never shows it, alone or inside
    // an `Option`, however it was built.
    #[test]
    fn given_an_owner_subject_when_debug_printed_then_its_subject_id_is_redacted() {
        let from_id = OwnerSubject::from(SubjectId::try_from(OWNER).unwrap());
        for o in [owner(), from_id] {
            for shown in [
                format!("{o:?}"),
                format!("{o:#?}"),
                format!("{:?}", Some(&o)),
            ] {
                assert!(!shown.contains(OWNER), "{shown}");
                assert!(!shown.contains("OwnerMarker"), "{shown}");
                assert!(shown.contains("OwnerSubject(..)"), "{shown}");
            }
        }
    }

    // Abuse case: OAuth-level tokens are a closed list.
    #[test]
    fn the_oauth_level_tokens_are_exactly_offline_access() {
        assert_eq!(OAUTH_LEVEL_TOKENS, &["offline_access"]);
        for other in [
            "openid",
            "profile",
            "email",
            "Offline_access",
            "offline_access ",
        ] {
            assert!(split_scope_request(Some(other)).is_err(), "{other:?}");
        }
    }
}

#[cfg(test)]
mod properties {
    use super::*;
    use proptest::prelude::*;

    /// One step from `s`: delete, insert or replace one character.
    fn one_step(s: &'static str) -> impl Strategy<Value = String> {
        let n = s.chars().count();
        let chars = prop_oneof![
            any::<char>(),
            proptest::sample::select(vec![
                ' ', '\t', '*', ':', '_', 'A', '\u{200b}', '\u{430}', '\u{ff1a}', '@', '.', '+'
            ]),
        ];
        (0..=n, chars, 0..3u8).prop_map(move |(i, c, op)| {
            let mut v: Vec<char> = s.chars().collect();
            match op {
                0 if i < v.len() => {
                    v.remove(i);
                }
                1 => v.insert(i, c),
                _ if i < v.len() => v[i] = c,
                _ => v.push(c),
            }
            v.into_iter().collect()
        })
    }

    fn any_private() -> impl Strategy<Value = &'static str> {
        proptest::sample::select(private_scopes())
    }

    proptest! {
        #[test]
        fn a_one_step_mutation_of_a_private_scope_is_never_granted_as_it(
            (private, mutated) in any_private().prop_flat_map(|p| (Just(p), one_step(p))),
        ) {
            prop_assume!(mutated != private);
            prop_assert!(never_grants(&mutated, private), "{:?}", mutated);
        }

        #[test]
        fn no_address_with_a_non_ascii_character_is_ever_accepted(
            before in "[a-z.+]{0,10}",
            c in any::<char>().prop_filter("non-ASCII", |c| !c.is_ascii()),
            after in "[a-z.+]{0,10}@example\\.test",
        ) {
            let raw = format!("{before}{c}{after}");
            prop_assert!(matches!(normalise_email(&raw), Err(CounterpointError::InvalidEmail(_))));
        }

        #[test]
        fn a_one_step_mutation_of_the_owners_address_never_normalises_to_it_unless_ascii_case_or_edge_whitespace(
            mutated in one_step(OWNER_EMAIL),
        ) {
            let owners = normalise_email(OWNER_EMAIL).unwrap();
            if normalise_email(&mutated).ok().as_ref() == Some(&owners) {
                prop_assert!(
                    mutated.trim_matches(|c: char| c.is_ascii_whitespace()).eq_ignore_ascii_case(OWNER_EMAIL),
                    "{:?}", mutated
                );
            }
        }

        #[test]
        fn any_string_as_a_scope_request_or_subject_or_owner_never_panics(s in any::<String>()) {
            let _ = split_scope_request(Some(&s));
            let _ = Subject::try_from(s.as_str());
            let _ = OwnerSubject::try_from(s.as_str());
            let _ = normalise_email(&s);
        }
    }
}
