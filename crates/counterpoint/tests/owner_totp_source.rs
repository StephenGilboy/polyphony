//! Which TOTP secret checks Owner codes (FER-0012, D-374): the deploy's
//! `OWNER_TOTP_SECRET` until the Owner re-enrols in Fermata, then the
//! stored enrolment, until a newer deploy secret (the bootstrap reset)
//! outranks it. Fingerprints are the shell's SHA-256 of the deploy secret,
//! 64 lower-case hex; the comparison and the outcome are decided here.

#[cfg(test)]
mod acceptance {
    use counterpoint::{OwnerTotpSource, owner_totp_source};

    const CURRENT: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const OLDER: &str = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    #[test]
    fn given_no_authenticator_enrolment_when_an_owner_code_is_checked_then_the_deploy_secret_checks_it()
     {
        assert_eq!(
            owner_totp_source(Some(CURRENT), None),
            OwnerTotpSource::Deploy
        );
    }

    #[test]
    fn given_a_live_enrolment_made_over_the_current_deploy_secret_then_the_stored_secret_checks_codes()
     {
        assert_eq!(
            owner_totp_source(Some(CURRENT), Some(CURRENT)),
            OwnerTotpSource::Stored
        );
    }

    #[test]
    fn given_a_live_enrolment_made_over_an_older_deploy_secret_then_the_deploy_secret_outranks_it()
    {
        assert_eq!(
            owner_totp_source(Some(CURRENT), Some(OLDER)),
            OwnerTotpSource::Deploy
        );
    }
}

#[cfg(test)]
mod security {
    use counterpoint::{OwnerTotpSource, owner_totp_source};

    const CURRENT: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn given_no_deploy_secret_then_no_secret_checks_codes_even_with_a_live_enrolment() {
        assert_eq!(owner_totp_source(None, None), OwnerTotpSource::Absent);
        assert_eq!(
            owner_totp_source(None, Some(CURRENT)),
            OwnerTotpSource::Absent
        );
    }

    #[test]
    fn given_a_malformed_deploy_fingerprint_then_no_secret_checks_codes() {
        for bad in [
            "",
            "11",
            &CURRENT.to_uppercase(),
            &format!("{CURRENT}0"),
            &CURRENT.replace('1', "g"),
        ] {
            assert_eq!(
                owner_totp_source(Some(bad), None),
                OwnerTotpSource::Absent,
                "{bad}"
            );
            assert_eq!(
                owner_totp_source(Some(bad), Some(bad)),
                OwnerTotpSource::Absent,
                "{bad}"
            );
        }
    }

    #[test]
    fn given_a_malformed_stored_fingerprint_then_it_never_matches_and_the_deploy_secret_checks_codes()
     {
        let upper = CURRENT.to_uppercase();
        assert_eq!(
            owner_totp_source(Some(CURRENT), Some("")),
            OwnerTotpSource::Deploy
        );
        assert_eq!(
            owner_totp_source(Some(CURRENT), Some(&upper)),
            OwnerTotpSource::Deploy
        );
    }
}

#[cfg(test)]
mod properties {
    use counterpoint::{OwnerTotpSource, owner_totp_source};
    use proptest::prelude::*;

    fn fp() -> impl Strategy<Value = String> {
        "[0-9a-f]{64}"
    }

    proptest! {
        #[test]
        fn the_stored_secret_is_used_only_when_its_fingerprint_is_exactly_the_deploy_one(
            deploy in proptest::option::of(fp()),
            live in proptest::option::of(fp()),
        ) {
            let got = owner_totp_source(deploy.as_deref(), live.as_deref());
            let expected = match (&deploy, &live) {
                (None, _) => OwnerTotpSource::Absent,
                (Some(d), Some(l)) if d == l => OwnerTotpSource::Stored,
                (Some(_), _) => OwnerTotpSource::Deploy,
            };
            prop_assert_eq!(got, expected);
        }
    }
}
