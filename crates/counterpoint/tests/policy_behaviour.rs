//! Behaviour of Counterpoint's access policy (CTR-0005): which Scopes are
//! Public or Private, read or write; what a Subject may be granted; how a
//! scope request is split; how an email is normalised; how a digest becomes
//! a SubjectId; and the chat Subject. One or more tests per acceptance line
//! in `acceptance`, property tests in `properties`. The security lines are in
//! `policy_security.rs`; D-196's call answers are in `calls_behaviour.rs` and
//! `claims_behaviour.rs`.

use counterpoint::{
    CounterpointError, Effect, OwnerSubject, PageKind, Reach, SCOPE_POLICY, Scope, ScopeRequest,
    ScopeSet, Subject, SubjectId, check_held_scopes, grant_scopes, grantable_scopes, is_owner,
    normalise_email, scope_policy, split_scope_request, subject_from_digest,
};

// ------------------------------------------------------------------ helpers

#[cfg(test)]
use helpers::*;

#[cfg(test)]
mod helpers {
    use super::*;

    // Synthetic SubjectIds, never anyone's.
    pub(crate) const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    pub(crate) const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    pub(crate) const PUBLIC: &[&str] = &[
        "antiphon:send",
        "arpeggio:read",
        "cadence:read",
        "echo:read",
        "fugue:read",
        "fugue:respond",
        "repertoire:join",
        "repertoire:read",
        "tonic:read",
    ];
    pub(crate) const PRIVATE: &[&str] = &[
        "antiphon:read_private",
        "antiphon:write",
        "arpeggio:read_private",
        "arpeggio:write",
        "cadence:read_private",
        "fugue:read_private",
        "fugue:write",
        "repertoire:curate",
        "repertoire:propose",
        "repertoire:shelf",
        "tonic:write",
    ];
    pub(crate) const WRITES: &[&str] = &[
        "antiphon:send",
        "antiphon:write",
        "arpeggio:write",
        "fugue:respond",
        "fugue:write",
        "repertoire:curate",
        "repertoire:join",
        "repertoire:propose",
        "repertoire:shelf",
        "tonic:write",
    ];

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

    /// Every Scope of the table but those of a page call (D-463).
    pub(crate) fn all_but_the_pages() -> ScopeSet {
        SCOPE_POLICY
            .iter()
            .filter(|(_, reach, _)| !matches!(reach, Reach::Page(_)))
            .map(|(s, _, _)| scope(s))
            .collect()
    }
}

// --------------------------------------------------------------- acceptance

#[cfg(test)]
mod acceptance {
    use super::*;

    // "Given a Scope Counterpoint's policy lists as Public, when the Public
    // scope set is built, then it holds that Scope, and it never holds a
    // Private scope (property test)" (the property is in `properties`)
    #[test]
    fn given_the_policy_when_the_public_scope_set_is_built_then_it_holds_every_public_scope_and_no_private_one()
     {
        let public = ScopeSet::public();
        assert_eq!(public, scopes(PUBLIC));
        for s in PRIVATE {
            assert!(!public.allows(&scope(s)), "{s}");
        }
    }

    // "Given a Scope no Motif's policy lists, when anyone asks what it is,
    // then it is neither Public nor Private and is never grantable"
    #[test]
    fn given_a_scope_the_policy_does_not_list_when_asked_then_it_is_neither_public_nor_private_and_never_grantable()
     {
        for s in [
            "echo:write",
            "tonic:admin",
            "cadence:admin",
            "arpeggio:read_all",
            "x:y",
        ] {
            let s = scope(s);
            assert_eq!(scope_policy(&s), None, "{s}");
            assert!(!s.is_private(), "{s}");
            assert!(!s.is_public(), "{s}");
            for who in [subject(OWNER), subject(VISITOR), Subject::chat()] {
                assert!(!grantable_scopes(&who, Some(&owner())).allows(&s), "{s}");
                let asked: ScopeSet = [s.clone()].into_iter().collect();
                assert!(grant_scopes(&asked, &who, Some(&owner())).is_empty(), "{s}");
            }
        }
    }

    // "Given a verified Visitor who is not the Owner, when grantable_scopes
    // runs, then it returns the Public scope set and nothing else"
    #[test]
    fn given_a_visitor_who_is_not_the_owner_when_grantable_scopes_runs_then_only_the_public_scope_set()
     {
        assert_eq!(
            grantable_scopes(&subject(VISITOR), Some(&owner())),
            ScopeSet::public()
        );
        assert!(!is_owner(&subject(VISITOR), Some(&owner())));
    }

    // "Given the Subject is the configured Owner, when grantable_scopes runs,
    // then it returns the Public scope set plus every Private scope"
    #[test]
    fn given_the_configured_owner_when_grantable_scopes_runs_then_the_public_scope_set_plus_every_private_scope()
     {
        assert!(is_owner(&subject(OWNER), Some(&owner())));
        let mut want: Vec<&str> = PUBLIC.iter().chain(PRIVATE).copied().collect();
        want.sort_unstable();
        assert_eq!(
            grantable_scopes(&subject(OWNER), Some(&owner())),
            scopes(&want)
        );
        assert_eq!(
            grantable_scopes(&subject(OWNER), Some(&owner())),
            all_but_the_pages()
        );
    }

    // "Given a client asks for more Scopes than the Subject may be granted,
    // when the granted Scopes are worked out, then the result is the
    // intersection of what was asked and what is grantable (property test)"
    #[test]
    fn given_a_request_for_more_than_is_grantable_when_granted_then_the_intersection() {
        let asked = scopes(&[
            "arpeggio:read",
            "arpeggio:write",
            "fugue:read",
            "tonic:write",
            "tonic:admin",
        ]);
        assert_eq!(
            grant_scopes(&asked, &subject(VISITOR), Some(&owner())),
            scopes(&["arpeggio:read", "fugue:read"])
        );
        // TON-0007 (D-351): tonic:write is Private, so only the Owner gets it.
        assert_eq!(
            grant_scopes(&asked, &subject(OWNER), Some(&owner())),
            scopes(&[
                "arpeggio:read",
                "arpeggio:write",
                "fugue:read",
                "tonic:write"
            ])
        );
    }

    // "Given a scope request that adds offline_access to Scopes, when it is
    // split, then the Scopes form a Scope set and offline_access is passed to
    // the OAuth layer, never into the Scope set (FU-022)"
    #[test]
    fn given_a_scope_request_with_offline_access_when_split_then_it_is_a_flag_and_never_a_scope() {
        let request = split_scope_request(Some("fugue:read offline_access arpeggio:read")).unwrap();
        assert_eq!(
            request,
            ScopeRequest {
                scopes: scopes(&["arpeggio:read", "fugue:read"]),
                offline_access: true,
                defaulted: false,
            }
        );
        let without = split_scope_request(Some("fugue:read")).unwrap();
        assert!(!without.offline_access);
        assert_eq!(without.scopes, scopes(&["fugue:read"]));
        // Duplicates collapse, as in parse_oauth_string.
        let twice =
            split_scope_request(Some("fugue:read fugue:read offline_access offline_access"))
                .unwrap();
        assert_eq!(twice.scopes, scopes(&["fugue:read"]));
        assert!(twice.offline_access);
        // parse_oauth_string still refuses offline_access, and "" is still
        // the empty set there (FU-022).
        assert!(ScopeSet::parse_oauth_string("offline_access").is_err());
        assert_eq!(ScopeSet::parse_oauth_string(""), Ok(ScopeSet::empty()));
    }

    // "Given the policy, when the chat model Scope set is built, then it is
    // the Public scope set minus every Scope that allows a write (property
    // test)"
    #[test]
    fn given_the_policy_when_the_chat_model_scope_set_is_built_then_public_minus_writes() {
        assert_eq!(
            ScopeSet::chat_model(),
            scopes(&[
                "arpeggio:read",
                "cadence:read",
                "echo:read",
                "fugue:read",
                "repertoire:read",
                "tonic:read"
            ])
        );
        for s in WRITES {
            assert!(!ScopeSet::chat_model().allows(&scope(s)), "{s}");
        }
    }

    // REP-0003: "The chat model Scope set holds repertoire:read and nothing
    // else of Repertoire's, repertoire:join included"
    #[test]
    fn given_the_chat_model_scope_set_then_it_holds_repertoire_read_and_no_other_repertoire_scope()
    {
        let chat = ScopeSet::chat_model();
        assert!(chat.allows(&scope("repertoire:read")));
        for s in [
            "repertoire:join",
            "repertoire:shelf",
            "repertoire:propose",
            "repertoire:curate",
        ] {
            assert!(!chat.allows(&scope(s)), "{s}");
        }
    }

    // REP-0003: repertoire:shelf, repertoire:propose and repertoire:curate
    // are the Owner's only; a Visitor or the chat Subject asking for them
    // gets the Public ones and nothing more.
    #[test]
    fn given_a_visitor_asking_for_every_repertoire_scope_when_granted_then_only_the_public_ones() {
        let asked = scopes(&[
            "repertoire:curate",
            "repertoire:join",
            "repertoire:propose",
            "repertoire:read",
            "repertoire:shelf",
        ]);
        let public = scopes(&["repertoire:join", "repertoire:read"]);
        assert_eq!(
            grant_scopes(&asked, &subject(VISITOR), Some(&owner())),
            public
        );
        assert_eq!(
            grant_scopes(&asked, &Subject::chat(), Some(&owner())),
            public
        );
        assert_eq!(grant_scopes(&asked, &subject(OWNER), Some(&owner())), asked);
    }

    // CAD-0008: "cadence:read is in the Public scope set and
    // cadence:read_private is a Private scope" (D-433).
    // "Given the policy, then arpeggio:read, antiphon:send, echo:read,
    // fugue:read, fugue:respond and tonic:read are Public; antiphon:send and fugue:respond
    // are writes; echo:read is a read; arpeggio:read_private, arpeggio:write,
    // antiphon:read_private, antiphon:write, fugue:read_private,
    // fugue:write and tonic:write are Private; tonic:write is a write"
    #[test]
    fn given_the_policy_then_each_motifs_scopes_have_their_reach_and_effect() {
        let want = [
            ("antiphon:send", Reach::Public, Effect::Write),
            ("arpeggio:read", Reach::Public, Effect::Read),
            ("cadence:read", Reach::Public, Effect::Read),
            ("echo:read", Reach::Public, Effect::Read),
            ("fugue:read", Reach::Public, Effect::Read),
            ("fugue:respond", Reach::Public, Effect::Write),
            ("repertoire:read", Reach::Public, Effect::Read),
            ("repertoire:join", Reach::Public, Effect::Write),
            ("tonic:read", Reach::Public, Effect::Read),
            ("antiphon:read_private", Reach::Private, Effect::Read),
            ("antiphon:write", Reach::Private, Effect::Write),
            ("arpeggio:read_private", Reach::Private, Effect::Read),
            ("arpeggio:write", Reach::Private, Effect::Write),
            ("cadence:read_private", Reach::Private, Effect::Read),
            ("fugue:read_private", Reach::Private, Effect::Read),
            ("fugue:write", Reach::Private, Effect::Write),
            ("repertoire:shelf", Reach::Private, Effect::Write),
            ("repertoire:propose", Reach::Private, Effect::Write),
            ("repertoire:curate", Reach::Private, Effect::Write),
            ("tonic:write", Reach::Private, Effect::Write),
            // FUG-0019, D-463: carried by a page call alone.
            ("fugue:preview", Reach::Page(PageKind::Open), Effect::Read),
            // CAD-0014, D-429: carried by an Owner page call alone.
            (
                "repertoire:review",
                Reach::Page(PageKind::Owner),
                Effect::Write,
            ),
            (
                "repertoire:confirmed",
                Reach::Page(PageKind::Owner),
                Effect::Write,
            ),
        ];
        for (s, reach, effect) in want {
            assert_eq!(scope_policy(&scope(s)), Some((reach, effect)), "{s}");
            assert_eq!(scope(s).is_private(), reach == Reach::Private, "{s}");
            assert_eq!(scope(s).is_public(), reach == Reach::Public, "{s}");
            assert_eq!(scope(s).is_page(), matches!(reach, Reach::Page(_)), "{s}");
        }
        assert_eq!(SCOPE_POLICY.len(), want.len());
    }

    // "Given an email typed with surrounding spaces or upper-case letters,
    // when it is normalised, then the result is trimmed and lower-cased and
    // keeps any plus tag and dots (D-11)"
    #[test]
    fn given_an_email_with_spaces_and_capitals_when_normalised_then_trimmed_lower_cased_with_plus_tag_and_dots_kept()
     {
        for (raw, want) in [
            (
                "  Visitor.Name+Tag@Example.TEST  ",
                "visitor.name+tag@example.test",
            ),
            ("\tVISITOR@EXAMPLE.TEST\r\n", "visitor@example.test"),
            ("v.i.s.i.t.o.r@example.test", "v.i.s.i.t.o.r@example.test"),
            ("a+b+c@sub.example.test", "a+b+c@sub.example.test"),
            ("x@xn--bcher-kva.example", "x@xn--bcher-kva.example"),
            (
                "o'brien!#$%&*/=?^_`{|}~-@example.test",
                "o'brien!#$%&*/=?^_`{|}~-@example.test",
            ),
        ] {
            assert_eq!(normalise_email(raw).unwrap().as_str(), want, "{raw:?}");
        }
    }

    // D-197 (code review round 1): the non-ASCII refusal has its own reason
    // code, so the ASCII check is observable on its own; and the last domain
    // label holds a letter, so an all-numeric top-level label is refused.
    #[test]
    fn given_a_non_ascii_address_or_an_all_numeric_top_level_label_when_normalised_then_refused_with_its_reason()
     {
        for raw in [
            "vis\u{0131}tor@example.test",
            "visitor@ex\u{0430}mple.test",
            "visitor@example.t\u{00e9}st",
            " \u{212a}elvin@example.test ",
        ] {
            assert_eq!(
                normalise_email(raw).map(|_| ()),
                Err(CounterpointError::InvalidEmail("non-ASCII character")),
                "{raw:?}"
            );
        }
        for raw in [
            "owner@1.2",
            "owner@example.123",
            "owner@10.0.0.1",
            "owner@a-b.0",
        ] {
            assert_eq!(
                normalise_email(raw).map(|_| ()),
                Err(CounterpointError::InvalidEmail("domain is not valid")),
                "{raw:?}"
            );
        }
        for ok in [
            "owner@1.test",
            "owner@123.example",
            "owner@example.t3st",
            "owner@x.xn--p1ai",
        ] {
            assert_eq!(normalise_email(ok).unwrap().as_str(), ok);
        }
    }

    // D-197's sizes: the normalised address is at most 254 bytes, its local
    // part at most 64 and each domain label at most 63; the raw input is
    // checked against MAX_EMAIL_BYTES before anything else.
    #[test]
    fn given_addresses_at_the_size_limits_when_normalised_then_254_bytes_pass_and_255_are_refused()
    {
        let local = "l".repeat(64);
        let at_254 = format!(
            "{local}@{}.{}.{}",
            "a".repeat(63),
            "b".repeat(63),
            "c".repeat(61)
        );
        assert_eq!(at_254.len(), 254);
        assert_eq!(normalise_email(&at_254).unwrap().as_str(), at_254);
        let at_255 = format!(
            "{local}@{}.{}.{}",
            "a".repeat(63),
            "b".repeat(63),
            "c".repeat(62)
        );
        assert!(matches!(
            normalise_email(&at_255),
            Err(CounterpointError::InvalidEmail(_))
        ));
        let local_65 = format!("{}@example.test", "l".repeat(65));
        assert!(matches!(
            normalise_email(&local_65),
            Err(CounterpointError::InvalidEmail(_))
        ));
        let label_64 = format!("x@{}.test", "a".repeat(64));
        assert!(matches!(
            normalise_email(&label_64),
            Err(CounterpointError::InvalidEmail(_))
        ));

        // Exactly MAX_EMAIL_BYTES of input reaches validation (and spaces
        // around a valid address still fit); one byte more is refused by
        // length before any parsing.
        let max = counterpoint::MAX_EMAIL_BYTES;
        assert!(max > 254);
        let padded = format!("{}{at_254}", " ".repeat(max - 254));
        assert_eq!(padded.len(), max);
        assert_eq!(normalise_email(&padded).unwrap().as_str(), at_254);
        let over = format!(" {padded}");
        assert_eq!(
            normalise_email(&over),
            Err(CounterpointError::EmailTooLong { len: max + 1 })
        );
        let garbage = "\u{0}".repeat(max + 1);
        assert_eq!(
            normalise_email(&garbage),
            Err(CounterpointError::EmailTooLong { len: max + 1 })
        );
    }

    // "Given a 32-byte digest, when it becomes a SubjectId, then it is the
    // unpadded base64url form that SubjectId already accepts, and the same
    // digest always gives the same SubjectId"
    #[test]
    fn given_a_digest_when_it_becomes_a_subject_id_then_unpadded_base64url_and_always_the_same() {
        assert_eq!(
            subject_from_digest([0; 32]).as_str(),
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        );
        assert_eq!(
            subject_from_digest([0xff; 32]).as_str(),
            "__________________________________________8"
        );
        let digest: [u8; 32] = core::array::from_fn(|i| u8::try_from(i * 7).unwrap());
        let a = subject_from_digest(digest);
        assert_eq!(a, subject_from_digest(digest));
        assert_eq!(a.as_str().len(), 43);
        assert!(!a.as_str().contains('='));
        assert_eq!(SubjectId::try_from(a.as_str()), Ok(a.clone()));
    }

    // "Given the chat Subject, when it is compared with any Subject from a
    // digest, then they are never equal (property test), its grantable
    // Scopes are the Public scope set, and asking it for a verified
    // SubjectId gives none"
    #[test]
    fn given_the_chat_subject_then_it_is_no_digests_subject_holds_public_scopes_at_most_and_has_no_subject_id()
     {
        let chat = Subject::chat();
        assert!(chat.is_chat());
        assert_eq!(chat.verified(), None);
        assert_eq!(chat.as_str(), "chat");
        assert_eq!(grantable_scopes(&chat, Some(&owner())), ScopeSet::public());
        assert_eq!(grantable_scopes(&chat, None), ScopeSet::public());
        assert_ne!(chat, Subject::Verified(subject_from_digest([0; 32])));
        let verified = subject(VISITOR);
        assert!(!verified.is_chat());
        assert_eq!(verified.verified().map(SubjectId::as_str), Some(VISITOR));
        // On the wire it is one string.
        assert_eq!(serde_json::to_string(&chat).unwrap(), r#""chat""#);
        assert_eq!(serde_json::from_str::<Subject>(r#""chat""#).unwrap(), chat);
        assert_eq!(
            serde_json::from_str::<Subject>(&format!("\"{VISITOR}\"")).unwrap(),
            verified
        );
        assert_eq!(
            Subject::from(SubjectId::try_from(VISITOR).unwrap()),
            verified
        );
    }

    // "Given a scope request with no Scope (omitted, empty, or only
    // offline_access), when it is split, then its Scopes are the Public scope
    // set, for the Owner too, and no Private scope is granted" (D-195)
    #[test]
    fn given_a_scope_request_naming_no_scope_when_split_then_the_public_scope_set_for_the_owner_too()
     {
        for (raw, offline) in [
            (None, false),
            (Some(""), false),
            (Some("offline_access"), true),
            (Some("offline_access offline_access"), true),
        ] {
            let request = split_scope_request(raw).unwrap();
            assert_eq!(request.scopes, ScopeSet::public(), "{raw:?}");
            assert!(request.defaulted, "{raw:?}");
            assert_eq!(request.offline_access, offline, "{raw:?}");
            for who in [subject(OWNER), subject(VISITOR)] {
                let granted = grant_scopes(&request.scopes, &who, Some(&owner()));
                assert_eq!(granted, ScopeSet::public(), "{raw:?}");
                assert!(granted.iter().all(|s| !s.is_private()), "{raw:?}");
            }
        }
        // A request that names a Scope is not defaulted.
        assert!(!split_scope_request(Some("fugue:write")).unwrap().defaulted);
    }

    // "Given held Scopes that include one the Subject may not be granted,
    // when check_held_scopes runs, then it is refused naming that Scope"
    #[test]
    fn given_held_scopes_beyond_what_is_grantable_when_checked_then_refused_naming_the_first() {
        let held = scopes(&["arpeggio:read", "arpeggio:write", "fugue:write"]);
        assert_eq!(
            check_held_scopes(&held, &subject(VISITOR), Some(&owner())),
            Err(CounterpointError::ScopesNotGrantable(scope(
                "arpeggio:write"
            )))
        );
        assert_eq!(
            check_held_scopes(&held, &subject(OWNER), Some(&owner())),
            Ok(())
        );
        assert_eq!(
            check_held_scopes(&held, &subject(OWNER), None),
            Err(CounterpointError::ScopesNotGrantable(scope(
                "arpeggio:write"
            )))
        );
        assert_eq!(
            check_held_scopes(&scopes(&["tonic:admin"]), &subject(OWNER), Some(&owner())),
            Err(CounterpointError::ScopesNotGrantable(scope("tonic:admin")))
        );
        assert_eq!(
            check_held_scopes(&ScopeSet::public(), &Subject::chat(), Some(&owner())),
            Ok(())
        );
        assert_eq!(
            check_held_scopes(&ScopeSet::empty(), &subject(VISITOR), None),
            Ok(())
        );
    }

    #[test]
    fn given_scope_sets_when_compared_then_is_subset_is_exact_membership() {
        assert!(ScopeSet::chat_model().is_subset(&ScopeSet::public()));
        assert!(ScopeSet::empty().is_subset(&ScopeSet::empty()));
        assert!(!ScopeSet::public().is_subset(&ScopeSet::chat_model()));
        assert!(!scopes(&["fugue:read_all"]).is_subset(&scopes(&["fugue:read"])));
    }
}

// --------------------------------------------------------------- properties

#[cfg(test)]
mod properties {
    use super::*;
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use proptest::prelude::*;

    fn name() -> impl Strategy<Value = String> {
        "[a-z][a-z0-9_]{0,10}"
    }

    /// Any Scope: one of the policy's, or a random one.
    fn any_scope() -> impl Strategy<Value = Scope> {
        prop_oneof![
            proptest::sample::select(SCOPE_POLICY).prop_map(|(s, _, _)| scope(s)),
            (name(), name()).prop_map(|(m, v)| scope(&format!("{m}:{v}"))),
        ]
    }

    fn any_set() -> impl Strategy<Value = ScopeSet> {
        proptest::collection::vec(any_scope(), 0..12).prop_map(|v| v.into_iter().collect())
    }

    fn any_subject_id() -> impl Strategy<Value = SubjectId> {
        any::<[u8; 32]>().prop_map(subject_from_digest)
    }

    fn any_subject() -> impl Strategy<Value = Subject> {
        prop_oneof![
            Just(Subject::chat()),
            Just(subject(OWNER)),
            any_subject_id().prop_map(Subject::Verified),
        ]
    }

    proptest! {
        #[test]
        fn the_public_scope_set_holds_a_scope_exactly_when_the_policy_lists_it_public_and_never_a_private_one(
            s in any_scope(),
        ) {
            let public = ScopeSet::public();
            prop_assert_eq!(public.allows(&s), matches!(scope_policy(&s), Some((Reach::Public, _))));
            if s.is_private() {
                prop_assert!(!public.allows(&s));
            }
        }

        #[test]
        fn granted_scopes_are_the_requested_ones_intersected_with_the_grantable_ones(
            asked in any_set(),
            who in any_subject(),
            configured in proptest::bool::ANY,
        ) {
            let o = owner();
            let owner_ref = configured.then_some(&o);
            let granted = grant_scopes(&asked, &who, owner_ref);
            prop_assert_eq!(&granted, &asked.intersection(&grantable_scopes(&who, owner_ref)));
            prop_assert!(granted.is_subset(&asked));
            if !is_owner(&who, owner_ref) {
                prop_assert!(granted.is_subset(&ScopeSet::public()));
            }
            prop_assert_eq!(check_held_scopes(&granted, &who, owner_ref), Ok(()));
        }

        #[test]
        fn the_chat_model_set_is_the_public_set_minus_every_write(s in any_scope()) {
            let want = ScopeSet::public().allows(&s)
                && matches!(scope_policy(&s), Some((_, Effect::Read)));
            prop_assert_eq!(ScopeSet::chat_model().allows(&s), want);
        }

        #[test]
        fn a_digest_gives_one_canonical_subject_id_that_decodes_back_and_is_never_the_chat_subject(
            digest in any::<[u8; 32]>(),
        ) {
            let id = subject_from_digest(digest);
            prop_assert_eq!(&id, &subject_from_digest(digest));
            prop_assert_eq!(SubjectId::try_from(id.as_str()), Ok(id.clone()));
            prop_assert_eq!(URL_SAFE_NO_PAD.decode(id.as_str()).unwrap(), digest.to_vec());
            let from_digest = Subject::Verified(id);
            prop_assert_ne!(&from_digest, &Subject::chat());
            prop_assert!(!from_digest.is_chat());
            prop_assert!(!is_owner(&Subject::chat(), Some(&OwnerSubject::from(subject_from_digest(digest)))));
        }

        #[test]
        fn normalising_is_idempotent_ascii_lower_case_and_never_panics(raw in any::<String>()) {
            if let Ok(email) = normalise_email(&raw) {
                let once = email.as_str().to_owned();
                prop_assert!(once.is_ascii());
                prop_assert_eq!(once.to_ascii_lowercase(), once.clone());
                prop_assert_eq!(normalise_email(&once).unwrap().as_str().to_owned(), once);
            }
        }

        #[test]
        fn a_well_formed_address_normalises_to_its_lower_case_form(
            local in "[A-Za-z0-9+_-]{1,20}(\\.[A-Za-z0-9+_-]{1,10}){0,2}",
            // The last label holds a letter (D-197, code review round 1).
            domain in "[A-Za-z0-9]{1,20}(\\.[A-Za-z0-9]{1,10}){0,2}\\.[A-Za-z0-9]{0,5}[A-Za-z][A-Za-z0-9]{0,4}",
            before in "[ \t]{0,3}",
            after in "[ \t\r\n]{0,3}",
        ) {
            let raw = format!("{before}{local}@{domain}{after}");
            let want = format!("{local}@{domain}").to_ascii_lowercase();
            prop_assert_eq!(normalise_email(&raw).unwrap().as_str().to_owned(), want);
        }

        #[test]
        fn split_scope_requests_never_put_offline_access_in_the_set(
            tokens in proptest::collection::vec(
                prop_oneof![Just("offline_access".to_owned()), any_scope().prop_map(String::from)],
                0..6,
            ),
        ) {
            let raw = tokens.join(" ");
            let request = split_scope_request(Some(&raw)).unwrap();
            prop_assert!(request.scopes.iter().all(|s| s.as_str() != "offline_access"));
            prop_assert_eq!(request.offline_access, tokens.iter().any(|t| t == "offline_access"));
            let named = tokens.iter().any(|t| t != "offline_access");
            prop_assert_eq!(request.defaulted, !named);
        }
    }

    #[test]
    fn the_owner_subject_is_its_subject_id() {
        let id = SubjectId::try_from(OWNER).unwrap();
        assert_eq!(OwnerSubject::from(id.clone()).subject_id(), &id);
        assert_eq!(owner().subject_id(), &id);
    }
}

/// D-379 (FU-746): only the Scopes of Motifs live in the environment are
/// offered, granted and accepted.
#[cfg(test)]
mod live {
    use super::*;
    use counterpoint::{MotifId, check_live_scopes, live_scopes};

    fn motifs(ids: &[&str]) -> Vec<MotifId> {
        ids.iter().map(|m| MotifId::try_from(*m).unwrap()).collect()
    }

    // REP-0003 with D-379: until Repertoire is a live Motif, none of its
    // Scopes is offered, granted or accepted, so staging and production are
    // unchanged by these rows.
    #[test]
    fn given_repertoire_not_live_when_live_scopes_are_taken_then_every_repertoire_scope_is_dropped()
    {
        let all = scopes(&[
            "repertoire:curate",
            "repertoire:join",
            "repertoire:propose",
            "repertoire:read",
            "repertoire:shelf",
            "tonic:read",
        ]);
        assert_eq!(
            live_scopes(&all, &motifs(&["tonic"])),
            scopes(&["tonic:read"])
        );
    }

    // "Given production, where only Tonic is live, when the Public scope set
    // is narrowed to the live Motifs, then only tonic:read is left", beside
    // Cadence's own, which is always live (D-433).
    #[test]
    fn given_only_tonic_live_when_public_scopes_are_narrowed_then_only_tonic_read_and_cadences_own_are_left()
     {
        assert_eq!(
            live_scopes(&ScopeSet::public(), &motifs(&["tonic"])),
            scopes(&["cadence:read", "tonic:read"])
        );
    }

    // "Given staging, where Echo and Tonic are live, when the Public scope
    // set is narrowed, then echo:read and tonic:read are left", beside
    // Cadence's own.
    #[test]
    fn given_echo_and_tonic_live_when_public_scopes_are_narrowed_then_both_reads_are_left() {
        assert_eq!(
            live_scopes(&ScopeSet::public(), &motifs(&["echo", "tonic"])),
            scopes(&["cadence:read", "echo:read", "tonic:read"])
        );
    }

    // "Given the Owner's grantable Scopes, when narrowed to Tonic, then the
    // Private Scopes of Motifs that aren't live are gone too". Cadence's own
    // stay.
    #[test]
    fn given_the_owners_scopes_when_narrowed_then_private_scopes_of_other_motifs_are_gone() {
        let all = grantable_scopes(&subject(OWNER), Some(&owner()));
        assert_eq!(
            live_scopes(&all, &motifs(&["tonic"])),
            scopes(&[
                "cadence:read",
                "cadence:read_private",
                "tonic:read",
                "tonic:write"
            ])
        );
    }

    // "Given no live Motif, when anything is narrowed, then nothing is left"
    // of any Motif's: only Cadence's own.
    #[test]
    fn given_no_live_motif_when_narrowed_then_only_cadences_own_is_left() {
        assert_eq!(
            live_scopes(&ScopeSet::public(), &[]),
            scopes(&["cadence:read"])
        );
    }

    // "Given a Grant holding a Scope of a Motif that isn't live, when its
    // held Scopes are checked, then it is refused naming that Scope"
    #[test]
    fn given_a_held_scope_of_a_motif_not_live_when_checked_then_refused_naming_it() {
        assert_eq!(
            check_live_scopes(&ScopeSet::public(), &motifs(&["tonic"])),
            Err(CounterpointError::ScopesNotGrantable(scope(
                "antiphon:send"
            )))
        );
        assert_eq!(
            check_live_scopes(
                &scopes(&["tonic:read", "fugue:respond"]),
                &motifs(&["tonic"])
            ),
            Err(CounterpointError::ScopesNotGrantable(scope(
                "fugue:respond"
            )))
        );
    }

    // "Given a Grant holding only live Motifs' Scopes, when checked, then it
    // is accepted"
    #[test]
    fn given_only_live_scopes_when_checked_then_accepted() {
        assert_eq!(
            check_live_scopes(&scopes(&["tonic:read", "tonic:write"]), &motifs(&["tonic"])),
            Ok(())
        );
        assert_eq!(check_live_scopes(&ScopeSet::empty(), &[]), Ok(()));
    }

    // "Given any Scopes and live Motifs, when narrowed, then the result is
    // inside both and always passes the live check"
    #[test]
    fn given_any_scopes_when_narrowed_then_the_result_passes_the_live_check() {
        let all = grantable_scopes(&subject(OWNER), Some(&owner()));
        for live in [&["tonic"][..], &["echo", "tonic"], &["fugue"], &[]] {
            let live = motifs(live);
            let narrowed = live_scopes(&all, &live);
            assert!(narrowed.is_subset(&all));
            assert_eq!(check_live_scopes(&narrowed, &live), Ok(()));
        }
    }

    // D-433: Cadence itself answers whoever asks, so its Scopes are live
    // wherever Cadence runs, whatever Motifs are.
    #[test]
    fn given_any_live_motifs_when_narrowed_then_cadences_own_scopes_are_kept() {
        let own = scopes(&["cadence:read", "cadence:read_private"]);
        for live in [&[][..], &["tonic"], &["cadence", "echo"]] {
            assert_eq!(live_scopes(&own, &motifs(live)), own);
            assert_eq!(check_live_scopes(&own, &motifs(live)), Ok(()));
        }
    }

    // Only the exact id: the other reserved id, a look-alike and a dormant
    // Motif get no such exception.
    #[test]
    fn given_site_a_look_alike_or_a_dormant_motif_when_checked_then_refused() {
        for s in ["site:read", "cadence_x:read", "echo:read"] {
            let held = scopes(&["cadence:read", s]);
            let live = motifs(&["tonic"]);
            assert_eq!(live_scopes(&held, &live), scopes(&["cadence:read"]));
            assert_eq!(
                check_live_scopes(&held, &live),
                Err(CounterpointError::ScopesNotGrantable(scope(s)))
            );
        }
    }

    proptest::proptest! {
        // For any Scopes and live Motifs: a Scope is kept exactly when its
        // Motif is live or is `cadence`, and the check agrees.
        #[test]
        fn a_scope_is_kept_exactly_when_its_motif_is_live_or_cadence(
            held in proptest::sample::subsequence(
                vec!["antiphon:send", "cadence:read", "cadence:read_private", "echo:read", "site:read", "tonic:read"],
                0..=6,
            ),
            live in proptest::sample::subsequence(vec!["antiphon", "echo", "tonic"], 0..=3),
        ) {
            let set = scopes(&held);
            let kept = live_scopes(&set, &motifs(&live));
            for s in &held {
                let m = s.split(':').next().unwrap();
                proptest::prop_assert_eq!(kept.allows(&scope(s)), m == "cadence" || live.contains(&m));
            }
            proptest::prop_assert_eq!(check_live_scopes(&set, &motifs(&live)).is_ok(), kept == set);
        }
    }
}
