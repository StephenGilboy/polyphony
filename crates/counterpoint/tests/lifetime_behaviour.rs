//! Behaviour of Counterpoint's lifetime rules (FER-0001, D-240): how long a
//! Sign-in link, an Access token and a Grant may live, what kind of Subject
//! a Grant is for, and the bounds a configured lifetime must keep. One or
//! more tests per acceptance line in `acceptance`, the security lines in
//! `security`. Property tests are in `lifetime_properties.rs`.
//!
//! Every lifetime here is made up for the tests; the real figures are
//! deploy config, never in the repo (D-06).

#[cfg(test)]
mod helpers {
    use counterpoint::{Lifetimes, UnixSeconds};

    pub(crate) const LINK: u64 = 420;
    pub(crate) const TOKEN: u64 = 1_800;
    pub(crate) const VISITOR_GRANT: u64 = 864_000;
    pub(crate) const OWNER_GRANT: u64 = 432_000;

    // Synthetic SubjectIds, never anyone's.
    pub(crate) const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    pub(crate) const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    pub(crate) fn config(link: u64, token: u64, visitor: u64, owner: u64) -> String {
        format!(
            r#"{{"sign_in_link":{link},"access_token":{token},"grant_visitor":{visitor},"grant_owner":{owner}}}"#
        )
    }

    pub(crate) fn lifetimes() -> Lifetimes {
        Lifetimes::from_config(&config(LINK, TOKEN, VISITOR_GRANT, OWNER_GRANT)).unwrap()
    }

    pub(crate) fn at(secs: u64) -> UnixSeconds {
        UnixSeconds::try_from(secs).unwrap()
    }
}

#[cfg(test)]
mod acceptance {
    use counterpoint::{
        ACCESS_TOKEN_FLOOR_SECS, CounterpointError, LifetimeRefusal, Lifetimes, LinkState,
        OwnerSubject, SubjectId, SubjectKind, UnixSeconds, access_token_lifetime, grant_expires_at,
        grant_lifetime, may_refresh, sign_in_link_state, subject_kind,
    };

    use super::helpers::*;

    const T0: u64 = 1_765_000_000;

    // Acceptance 1: a Sign-in link is usable before its lifetime ends and
    // unused; after it, or once used, never again.

    #[test]
    fn given_a_sign_in_link_created_now_when_checked_before_its_lifetime_ends_unused_then_it_is_usable()
     {
        let l = lifetimes();
        for now in [T0, T0 + 1, T0 + LINK - 1] {
            assert_eq!(
                sign_in_link_state(at(T0), false, &l, at(now)),
                LinkState::Usable
            );
        }
    }

    #[test]
    fn given_a_sign_in_link_when_its_lifetime_has_passed_then_it_is_expired() {
        let l = lifetimes();
        for now in [T0 + LINK, T0 + LINK + 1, T0 + 10 * LINK] {
            assert_eq!(
                sign_in_link_state(at(T0), false, &l, at(now)),
                LinkState::Expired
            );
        }
    }

    #[test]
    fn given_a_used_sign_in_link_when_checked_at_any_time_then_it_is_used_never_usable() {
        let l = lifetimes();
        for now in [T0, T0 + 1, T0 + LINK, T0 + 10 * LINK] {
            assert_eq!(
                sign_in_link_state(at(T0), true, &l, at(now)),
                LinkState::Used
            );
        }
    }

    // Acceptance 2: each kind of Subject gets its own Grant lifetime, and
    // an Access token never outlives its Grant.

    #[test]
    fn given_a_visitor_and_the_owner_when_their_grant_expiry_is_worked_out_then_each_gets_its_own_lifetime()
     {
        let l = lifetimes();
        assert_eq!(grant_lifetime(SubjectKind::Visitor, &l), VISITOR_GRANT);
        assert_eq!(grant_lifetime(SubjectKind::Owner, &l), OWNER_GRANT);
        assert_eq!(
            grant_expires_at(at(T0), SubjectKind::Visitor, &l),
            at(T0 + VISITOR_GRANT)
        );
        assert_eq!(
            grant_expires_at(at(T0), SubjectKind::Owner, &l),
            at(T0 + OWNER_GRANT)
        );
    }

    #[test]
    fn given_a_grant_made_near_the_end_of_time_when_its_expiry_is_worked_out_then_it_stops_at_the_largest_time()
     {
        let l = lifetimes();
        assert_eq!(
            grant_expires_at(UnixSeconds::MAX, SubjectKind::Visitor, &l),
            UnixSeconds::MAX
        );
    }

    #[test]
    fn given_the_configured_owner_when_the_subject_kind_is_asked_then_it_is_owner_and_anyone_else_is_a_visitor()
     {
        let owner = OwnerSubject::try_from(OWNER).unwrap();
        let o = SubjectId::try_from(OWNER).unwrap();
        let v = SubjectId::try_from(VISITOR).unwrap();
        assert_eq!(subject_kind(&o, Some(&owner)), SubjectKind::Owner);
        assert_eq!(subject_kind(&v, Some(&owner)), SubjectKind::Visitor);
        // No Owner configured: every Subject is a Visitor.
        assert_eq!(subject_kind(&o, None), SubjectKind::Visitor);
    }

    #[test]
    fn given_a_fresh_grant_when_an_access_token_is_issued_then_it_lives_the_configured_access_token_life()
     {
        let l = lifetimes();
        let expires = at(T0 + VISITOR_GRANT);
        assert_eq!(access_token_lifetime(expires, at(T0), &l), Some(TOKEN));
    }

    #[test]
    fn given_a_grant_with_less_left_than_an_access_token_life_when_one_is_issued_then_it_ends_with_the_grant()
     {
        let l = lifetimes();
        let expires = at(T0 + VISITOR_GRANT);
        let left = TOKEN - 1;
        let now = at(T0 + VISITOR_GRANT - left);
        assert_eq!(access_token_lifetime(expires, now, &l), Some(left));
    }

    #[test]
    fn given_a_grant_with_less_than_the_floor_left_when_an_access_token_is_asked_for_then_none_is_issued()
     {
        let l = lifetimes();
        let expires = at(T0 + VISITOR_GRANT);
        let now = at(T0 + VISITOR_GRANT - (ACCESS_TOKEN_FLOOR_SECS - 1));
        assert_eq!(access_token_lifetime(expires, now, &l), None);
        let at_floor = at(T0 + VISITOR_GRANT - ACCESS_TOKEN_FLOOR_SECS);
        assert_eq!(
            access_token_lifetime(expires, at_floor, &l),
            Some(ACCESS_TOKEN_FLOOR_SECS)
        );
    }

    // Acceptance 3: a Grant past its expiry is never refreshed.

    #[test]
    fn given_a_grant_past_its_expiry_when_fermata_asks_whether_it_may_be_refreshed_then_the_answer_is_no()
     {
        let expires = at(T0 + VISITOR_GRANT);
        assert!(!may_refresh(expires, at(T0 + VISITOR_GRANT)));
        assert!(!may_refresh(expires, at(T0 + VISITOR_GRANT + 1)));
        assert!(!may_refresh(expires, UnixSeconds::MAX));
        assert!(may_refresh(expires, at(T0)));
    }

    #[test]
    fn given_a_grant_with_under_the_floor_left_when_asked_whether_it_may_be_refreshed_then_no_as_no_token_could_be_issued()
     {
        let l = lifetimes();
        let expires = at(T0 + VISITOR_GRANT);
        let now = at(T0 + VISITOR_GRANT - (ACCESS_TOKEN_FLOOR_SECS - 1));
        assert!(!may_refresh(expires, now));
        assert_eq!(access_token_lifetime(expires, now, &l), None);
    }

    // Acceptance 4: a missing lifetime, or one outside the bounds, is
    // refused naming the setting, never its value.

    fn refusal(json: &str) -> (&'static str, LifetimeRefusal) {
        match Lifetimes::from_config(json) {
            Err(CounterpointError::InvalidLifetime { setting, reason }) => (setting, reason),
            other => panic!("expected InvalidLifetime, got {other:?}"),
        }
    }

    #[test]
    fn given_lifetimes_in_bounds_when_read_from_config_then_they_are_accepted() {
        let l = lifetimes();
        assert_eq!(l.sign_in_link(), LINK);
        assert_eq!(l.access_token(), TOKEN);
    }

    #[test]
    fn given_a_missing_lifetime_when_read_from_config_then_it_is_refused_naming_the_setting() {
        for (setting, json) in [
            (
                "sign_in_link",
                r#"{"access_token":1800,"grant_visitor":864000,"grant_owner":432000}"#,
            ),
            (
                "access_token",
                r#"{"sign_in_link":420,"grant_visitor":864000,"grant_owner":432000}"#,
            ),
            (
                "grant_visitor",
                r#"{"sign_in_link":420,"access_token":1800,"grant_owner":432000}"#,
            ),
            (
                "grant_owner",
                r#"{"sign_in_link":420,"access_token":1800,"grant_visitor":864000}"#,
            ),
            (
                "grant_owner",
                r#"{"sign_in_link":420,"access_token":1800,"grant_visitor":864000,"grant_owner":null}"#,
            ),
        ] {
            assert_eq!(refusal(json), (setting, LifetimeRefusal::Missing));
        }
    }

    #[test]
    fn given_a_lifetime_outside_its_bounds_when_read_from_config_then_it_is_refused_naming_the_setting()
     {
        let cases = [
            (
                config(59, TOKEN, VISITOR_GRANT, OWNER_GRANT),
                "sign_in_link",
                LifetimeRefusal::BelowFloor,
            ),
            (
                config(3_601, TOKEN, VISITOR_GRANT, OWNER_GRANT),
                "sign_in_link",
                LifetimeRefusal::AboveCeiling,
            ),
            (
                config(LINK, 59, VISITOR_GRANT, OWNER_GRANT),
                "access_token",
                LifetimeRefusal::BelowFloor,
            ),
            (
                config(LINK, 0, VISITOR_GRANT, OWNER_GRANT),
                "access_token",
                LifetimeRefusal::BelowFloor,
            ),
            (
                config(LINK, 3_601, VISITOR_GRANT, OWNER_GRANT),
                "access_token",
                LifetimeRefusal::AboveCeiling,
            ),
            (
                config(LINK, TOKEN, 7_776_001, OWNER_GRANT),
                "grant_visitor",
                LifetimeRefusal::AboveCeiling,
            ),
            (
                config(LINK, TOKEN, VISITOR_GRANT, 7_776_001),
                "grant_owner",
                LifetimeRefusal::AboveCeiling,
            ),
            // A Grant must outlive an Access token.
            (
                config(LINK, TOKEN, TOKEN, TOKEN),
                "grant_visitor",
                LifetimeRefusal::Order,
            ),
            (
                config(LINK, TOKEN, VISITOR_GRANT, TOKEN),
                "grant_owner",
                LifetimeRefusal::Order,
            ),
            // The Owner's Grant is never longer than a Visitor's.
            (
                config(LINK, TOKEN, OWNER_GRANT, VISITOR_GRANT),
                "grant_owner",
                LifetimeRefusal::Order,
            ),
            // A Sign-in link is shorter than either Grant.
            (
                config(3_600, 60, 3_600, 3_000),
                "sign_in_link",
                LifetimeRefusal::Order,
            ),
        ];
        for (json, setting, reason) in cases {
            assert_eq!(refusal(&json), (setting, reason), "{json}");
        }
    }

    #[test]
    fn given_the_bounds_exactly_when_read_from_config_then_they_are_accepted() {
        for json in [
            config(60, 60, 61, 61),
            config(3_599, 3_600, 7_776_000, 7_776_000),
            config(60, 3_600, 3_601, 3_601),
        ] {
            assert!(Lifetimes::from_config(&json).is_ok(), "{json}");
        }
    }

    // FU-444: the `>=` boundary. A Sign-in link that lives exactly as long
    // as the Owner's Grant is refused; one second shorter is accepted.
    #[test]
    fn given_a_sign_in_link_life_equal_to_the_owners_grant_when_read_from_config_then_it_is_refused_and_one_second_less_is_accepted()
     {
        assert_eq!(
            refusal(&config(120, 60, 120, 120)),
            ("sign_in_link", LifetimeRefusal::Order)
        );
        assert_eq!(
            refusal(&config(3_600, 60, 7_776_000, 3_600)),
            ("sign_in_link", LifetimeRefusal::Order)
        );
        assert!(Lifetimes::from_config(&config(119, 60, 120, 120)).is_ok());
        assert!(Lifetimes::from_config(&config(3_599, 60, 7_776_000, 3_600)).is_ok());
    }

    #[test]
    fn given_a_refused_lifetime_when_the_error_is_shown_then_it_names_the_setting_and_not_the_value()
     {
        let err =
            Lifetimes::from_config(&config(LINK, 3_601, VISITOR_GRANT, OWNER_GRANT)).unwrap_err();
        let shown = format!("{err} {err:?} {}", serde_json::to_string(&err).unwrap());
        assert!(shown.contains("access_token"), "{shown}");
        assert!(!shown.contains("3601"), "{shown}");
        assert!(!shown.contains("3_601"), "{shown}");
    }
}

#[cfg(test)]
mod security {
    use counterpoint::{
        CounterpointError, LifetimeRefusal, Lifetimes, LinkState, OwnerSubject, SubjectId,
        SubjectKind, normalise_email, sign_in_link_state, subject_from_digest, subject_kind,
    };

    use super::helpers::*;

    const T0: u64 = 1_765_000_000;

    // Security 3: a record whose stored expiry was moved later, or whose
    // creation time lies in the future, is never usable after the configured
    // lifetime from creation. The rule takes no stored expiry at all.

    #[test]
    fn given_a_record_whose_stored_expiry_was_moved_later_when_the_rule_runs_on_its_creation_time_then_it_is_expired_after_the_configured_life()
     {
        let l = lifetimes();
        // Whatever expiry the record claims, the rule reads only creation.
        assert_eq!(
            sign_in_link_state(at(T0), false, &l, at(T0 + LINK)),
            LinkState::Expired
        );
    }

    #[test]
    fn given_a_record_whose_creation_time_lies_in_the_future_when_the_rule_runs_then_it_is_expired_never_usable()
     {
        let l = lifetimes();
        for ahead in [1, LINK - 1, LINK, 100 * LINK] {
            assert_eq!(
                sign_in_link_state(at(T0 + ahead), false, &l, at(T0)),
                LinkState::Expired
            );
        }
    }

    #[test]
    fn given_a_record_created_at_the_end_of_time_when_the_rule_runs_then_its_life_does_not_wrap() {
        let l = lifetimes();
        let max = counterpoint::UnixSeconds::MAX;
        assert_eq!(sign_in_link_state(max, false, &l, max), LinkState::Usable);
        assert_eq!(
            sign_in_link_state(max, false, &l, at(0)),
            LinkState::Expired
        );
    }

    // Malformed lifetimes: an extra member, a string, a float, a negative,
    // not an object: refused, never read as something else.

    #[test]
    fn given_lifetimes_with_an_extra_member_or_a_value_of_the_wrong_type_then_they_are_refused() {
        let cases = [
            (
                r#"{"sign_in_link":420,"access_token":1800,"grant_visitor":864000,"grant_owner":432000,"grant_chat":1}"#,
                "lifetimes",
                LifetimeRefusal::Malformed,
            ),
            (
                r#"{"sign_in_link":"420","access_token":1800,"grant_visitor":864000,"grant_owner":432000}"#,
                "sign_in_link",
                LifetimeRefusal::NotWhole,
            ),
            (
                r#"{"sign_in_link":420,"access_token":1800.0,"grant_visitor":864000,"grant_owner":432000}"#,
                "access_token",
                LifetimeRefusal::NotWhole,
            ),
            (
                r#"{"sign_in_link":420,"access_token":1800,"grant_visitor":-1,"grant_owner":432000}"#,
                "grant_visitor",
                LifetimeRefusal::NotWhole,
            ),
            (
                r#"{"sign_in_link":420,"access_token":1800,"grant_visitor":864000,"grant_owner":4.32e5}"#,
                "grant_owner",
                LifetimeRefusal::NotWhole,
            ),
            (
                r#"{"sign_in_link":420,"sign_in_link":421,"access_token":1800,"grant_visitor":864000,"grant_owner":432000}"#,
                "lifetimes",
                LifetimeRefusal::Malformed,
            ),
            (
                r#"[420,1800,864000,432000]"#,
                "lifetimes",
                LifetimeRefusal::Malformed,
            ),
            ("", "lifetimes", LifetimeRefusal::Malformed),
            ("{", "lifetimes", LifetimeRefusal::Malformed),
        ];
        for (json, setting, reason) in cases {
            assert_eq!(
                Lifetimes::from_config(json).err(),
                Some(CounterpointError::InvalidLifetime { setting, reason }),
                "{json}"
            );
        }
    }

    // Identity confusion: an address that only looks like the Owner's never
    // derives the Owner's SubjectId, and a Subject that isn't the configured
    // Owner is always a Visitor.

    #[test]
    fn given_an_address_that_only_looks_like_the_owners_when_normalised_then_it_is_another_address_or_refused()
     {
        let owner = normalise_email("owner@example.test").unwrap();
        for look_alike in [
            "owner+x@example.test",
            "0wner@example.test",
            "owner@example.tes",
        ] {
            let n = normalise_email(look_alike).unwrap();
            assert_ne!(n, owner, "{look_alike}");
        }
        for refused in [
            "\u{212a}owner@example.test",
            "\u{043e}wner@example.test",
            "owner@example.test\u{200b}",
            "owner@example.test.",
        ] {
            assert!(normalise_email(refused).is_err(), "{refused}");
        }
        // Case and spaces fold to the same address, as D-197 says.
        assert_eq!(normalise_email("  OWNER@Example.TEST ").unwrap(), owner);
    }

    #[test]
    fn given_any_subject_but_the_configured_owner_then_subject_kind_says_visitor() {
        let owner = OwnerSubject::try_from(OWNER).unwrap();
        for d in [[0u8; 32], [1u8; 32], [0xff; 32]] {
            let id: SubjectId = subject_from_digest(d);
            assert_eq!(subject_kind(&id, Some(&owner)), SubjectKind::Visitor);
        }
    }
}
