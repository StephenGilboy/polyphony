//! Property tests for Counterpoint's lifetime rules (FER-0001, D-240), each
//! named for the rule it holds over every input.

#[cfg(test)]
mod properties {
    use counterpoint::{
        ACCESS_TOKEN_FLOOR_SECS, CounterpointError, Lifetimes, LinkState, SubjectKind, UnixSeconds,
        access_token_lifetime, grant_expires_at, may_refresh, sign_in_link_state,
    };
    use proptest::prelude::*;

    const MAX_GRANT: u64 = 90 * 24 * 60 * 60;
    const SETTINGS: [&str; 4] = [
        "sign_in_link",
        "access_token",
        "grant_visitor",
        "grant_owner",
    ];

    fn config(f: [u64; 4]) -> String {
        format!(
            r#"{{"sign_in_link":{},"access_token":{},"grant_visitor":{},"grant_owner":{}}}"#,
            f[0], f[1], f[2], f[3]
        )
    }

    /// Lifetimes inside every bound.
    fn good() -> impl Strategy<Value = [u64; 4]> {
        (60u64..=3_600)
            .prop_flat_map(|token| (Just(token), token + 1..=MAX_GRANT))
            .prop_flat_map(|(token, visitor)| (Just(token), Just(visitor), token + 1..=visitor))
            .prop_flat_map(|(token, visitor, owner)| {
                let link_max = (owner - 1).min(3_600);
                (
                    60u64..=link_max.max(60),
                    Just(token),
                    Just(visitor),
                    Just(owner),
                )
            })
            .prop_filter("a link shorter than either Grant", |(link, _, _, owner)| {
                link < owner
            })
            .prop_map(|(link, token, visitor, owner)| [link, token, visitor, owner])
    }

    fn in_bounds(f: [u64; 4]) -> bool {
        let [link, token, visitor, owner] = f;
        (60..=3_600).contains(&link)
            && (60..=3_600).contains(&token)
            && visitor > token
            && visitor <= MAX_GRANT
            && owner > token
            && owner <= MAX_GRANT
            && owner <= visitor
            && link < owner
            && link < visitor
    }

    fn time() -> impl Strategy<Value = UnixSeconds> {
        (0u64..=UnixSeconds::MAX.get()).prop_map(|t| UnixSeconds::try_from(t).unwrap())
    }

    fn near(base: u64) -> impl Strategy<Value = UnixSeconds> {
        (0u64..=2 * MAX_GRANT).prop_map(move |d| UnixSeconds::try_from(base + d).unwrap())
    }

    const BASE: u64 = 1_700_000_000;

    proptest! {
        #[test]
        fn a_used_sign_in_link_is_never_usable(f in good(), created in time(), now in time()) {
            let l = Lifetimes::from_config(&config(f)).unwrap();
            prop_assert_eq!(sign_in_link_state(created, true, &l, now), LinkState::Used);
        }

        #[test]
        fn a_sign_in_link_is_usable_exactly_from_creation_until_its_life_ends(
            f in good(), created in near(BASE), now in near(BASE),
        ) {
            let l = Lifetimes::from_config(&config(f)).unwrap();
            let usable = created.get() <= now.get() && now.get() < created.get() + f[0];
            let state = sign_in_link_state(created, false, &l, now);
            prop_assert_eq!(state == LinkState::Usable, usable);
            if !usable {
                prop_assert_eq!(state, LinkState::Expired);
            }
        }

        #[test]
        fn an_access_token_never_outlives_its_grant(
            f in good(), expires in near(BASE), now in near(BASE),
        ) {
            let l = Lifetimes::from_config(&config(f)).unwrap();
            if let Some(life) = access_token_lifetime(expires, now, &l) {
                prop_assert!(now.get() + life <= expires.get());
                prop_assert!(life <= f[1]);
                prop_assert!(life >= ACCESS_TOKEN_FLOOR_SECS);
            }
        }

        #[test]
        fn nothing_is_refreshed_past_expiry_and_may_refresh_is_exactly_whether_a_token_could_be_issued(
            f in good(), expires in near(BASE), now in near(BASE),
        ) {
            let l = Lifetimes::from_config(&config(f)).unwrap();
            if now.get() >= expires.get() {
                prop_assert!(!may_refresh(expires, now));
            }
            prop_assert_eq!(may_refresh(expires, now), access_token_lifetime(expires, now, &l).is_some());
        }

        #[test]
        fn a_grant_expires_its_kinds_lifetime_after_it_was_made(f in good(), granted in near(BASE)) {
            let l = Lifetimes::from_config(&config(f)).unwrap();
            prop_assert_eq!(grant_expires_at(granted, SubjectKind::Visitor, &l).get(), granted.get() + f[2]);
            prop_assert_eq!(grant_expires_at(granted, SubjectKind::Owner, &l).get(), granted.get() + f[3]);
        }

        #[test]
        fn every_in_bounds_config_is_accepted(f in good()) {
            prop_assert!(Lifetimes::from_config(&config(f)).is_ok());
        }

        #[test]
        fn a_config_is_accepted_exactly_when_in_bounds_and_a_refusal_names_a_setting(
            f in prop::array::uniform4(prop_oneof![0u64..=4_000, 0u64..=MAX_GRANT + 10, Just(u64::MAX)]),
        ) {
            match Lifetimes::from_config(&config(f)) {
                Ok(_) => prop_assert!(in_bounds(f)),
                Err(CounterpointError::InvalidLifetime { setting, .. }) => {
                    prop_assert!(!in_bounds(f));
                    prop_assert!(SETTINGS.contains(&setting));
                }
                Err(other) => prop_assert!(false, "unexpected {:?}", other),
            }
        }
    }
}
