//! Behaviour of Counterpoint's Owner code rules (FER-0007, D-34): the TOTP
//! window, replay, the per-Owner hourly lockout, the shape of a code and
//! when a Pending owner grant expires. One or more tests per acceptance
//! line the rules decide in `acceptance`, the security lines in `security`.
//! Property tests are in `owner_totp_properties.rs`. The HMAC itself is the
//! shell's (Fermata), so a "valid code" here is the step the shell matched.

#[cfg(test)]
mod helpers {
    use counterpoint::{TotpStep, UnixSeconds};

    pub(crate) fn at(secs: u64) -> UnixSeconds {
        UnixSeconds::try_from(secs).unwrap()
    }

    /// A time inside step 1_000 (seconds 30_000..30_030).
    pub(crate) fn now() -> UnixSeconds {
        at(30_017)
    }

    pub(crate) fn step(n: u64) -> TotpStep {
        TotpStep(n)
    }
}

#[cfg(test)]
mod acceptance {
    use counterpoint::{
        CodeDecision, PENDING_LIFETIME_SECS, STEP_SECS, TotpStep, accept_code, candidate_steps,
        pending_expired,
    };

    use super::helpers::{at, now, step};

    #[test]
    fn given_a_time_when_its_step_is_taken_then_it_is_the_whole_thirty_seconds_it_falls_in() {
        assert_eq!(STEP_SECS, 30);
        assert_eq!(TotpStep::at(at(29)), step(0));
        assert_eq!(TotpStep::at(at(30)), step(1));
        assert_eq!(TotpStep::at(now()), step(1_000));
    }

    #[test]
    fn given_a_pending_owner_grant_when_a_valid_code_for_the_current_step_is_entered_then_the_grant_is_released()
     {
        assert_eq!(candidate_steps(now())[1], step(1_000));
        assert_eq!(
            accept_code(Some(step(1_000)), None, 0),
            CodeDecision::Release { step: step(1_000) }
        );
    }

    #[test]
    fn given_a_pending_owner_grant_when_a_valid_code_for_the_step_before_or_after_is_entered_then_the_grant_is_released()
     {
        assert_eq!(
            candidate_steps(now()),
            [step(999), step(1_000), step(1_001)]
        );
        for s in [999, 1_001] {
            assert_eq!(
                accept_code(Some(step(s)), Some(step(900)), 0),
                CodeDecision::Release { step: step(s) }
            );
        }
    }

    #[test]
    fn given_a_pending_owner_grant_when_a_code_from_two_steps_away_is_entered_then_it_is_refused() {
        // Two steps away is never a candidate, so the shell finds no match.
        let candidates = candidate_steps(now());
        assert!(!candidates.contains(&step(998)));
        assert!(!candidates.contains(&step(1_002)));
        assert_eq!(accept_code(None, None, 0), CodeDecision::Refuse);
    }

    #[test]
    fn given_a_code_was_already_used_to_release_a_grant_when_the_same_code_is_entered_again_within_its_step_then_it_is_refused()
     {
        assert_eq!(
            accept_code(Some(step(1_000)), Some(step(1_000)), 0),
            CodeDecision::Refuse
        );
        // An earlier step than the last used one is refused too.
        assert_eq!(
            accept_code(Some(step(999)), Some(step(1_000)), 0),
            CodeDecision::Refuse
        );
    }

    #[test]
    fn given_a_pending_owner_grant_when_5_wrong_codes_are_entered_then_it_is_denied_and_further_codes_are_refused()
     {
        for before in 0..4 {
            assert_eq!(accept_code(None, None, before), CodeDecision::Refuse);
        }
        assert_eq!(accept_code(None, None, 4), CodeDecision::Deny);
        // After the fifth failure even a valid code releases nothing.
        assert_eq!(
            accept_code(Some(step(1_000)), None, 5),
            CodeDecision::Locked
        );
    }

    #[test]
    fn given_a_pending_owner_grant_when_10_minutes_pass_without_a_valid_code_then_it_expires() {
        assert_eq!(PENDING_LIFETIME_SECS, 600);
        let created = at(10_000);
        assert!(!pending_expired(created, at(10_599)));
        assert!(pending_expired(created, at(10_600)));
        assert!(pending_expired(created, at(20_000)));
        // A clock that reads earlier than the creation never expires it early.
        assert!(!pending_expired(created, at(9_000)));
    }

    #[test]
    fn given_a_time_when_the_failure_window_is_taken_then_it_is_the_hour_before_and_never_before_the_epoch()
     {
        use counterpoint::{FAILED_CODE_WINDOW_SECS, failure_window_start};
        assert_eq!(FAILED_CODE_WINDOW_SECS, 60 * 60);
        assert_eq!(failure_window_start(at(10_000)), at(6_400));
        assert_eq!(failure_window_start(at(100)), at(0));
    }

    #[test]
    fn given_a_time_when_the_alert_window_is_taken_then_a_window_opened_in_the_last_24_hours_is_still_open()
     {
        use counterpoint::{ALERT_WINDOW_SECS, alert_window_since};
        assert_eq!(ALERT_WINDOW_SECS, 24 * 60 * 60);
        assert_eq!(alert_window_since(at(100_000)), at(13_600));
        assert_eq!(alert_window_since(at(100)), at(0));
    }

    #[test]
    fn given_the_first_step_when_candidates_are_taken_then_none_is_before_step_zero() {
        assert_eq!(candidate_steps(at(5)), [step(0), step(0), step(1)]);
    }
}

#[cfg(test)]
mod security {
    use counterpoint::{
        CodeDecision, MAX_FAILED_CODES, OwnerAttempt, accept_code, attempt_allowed,
        code_well_formed,
    };

    use super::helpers::step;

    #[test]
    fn given_an_attacker_spreads_wrong_codes_across_pending_owner_grants_when_5_have_failed_in_the_hour_then_every_release_is_locked()
     {
        assert_eq!(MAX_FAILED_CODES, 5);
        for failed in 0..5 {
            assert_eq!(attempt_allowed(failed), OwnerAttempt::Evaluate);
        }
        for failed in [5, 6, u8::MAX] {
            assert_eq!(attempt_allowed(failed), OwnerAttempt::Locked);
            assert_eq!(
                accept_code(Some(step(1_000)), None, failed),
                CodeDecision::Locked
            );
        }
    }

    #[test]
    fn given_the_failure_that_reaches_the_limit_when_it_is_decided_then_it_is_deny_and_only_that_one()
     {
        let decisions: Vec<CodeDecision> = (0..=6).map(|f| accept_code(None, None, f)).collect();
        assert_eq!(
            decisions,
            vec![
                CodeDecision::Refuse,
                CodeDecision::Refuse,
                CodeDecision::Refuse,
                CodeDecision::Refuse,
                CodeDecision::Deny,
                CodeDecision::Locked,
                CodeDecision::Locked,
            ]
        );
    }

    #[test]
    fn given_four_failures_in_the_hour_when_a_valid_code_is_entered_then_it_still_releases() {
        assert_eq!(
            accept_code(Some(step(1_000)), Some(step(999)), 4),
            CodeDecision::Release { step: step(1_000) }
        );
    }

    #[test]
    fn given_a_used_step_is_replayed_at_the_last_allowed_failure_then_it_is_deny_not_release() {
        assert_eq!(
            accept_code(Some(step(1_000)), Some(step(1_000)), 4),
            CodeDecision::Deny
        );
    }

    #[test]
    fn given_a_code_with_spaces_wrong_length_or_non_ascii_digits_when_it_is_entered_then_it_is_not_well_formed()
     {
        assert!(code_well_formed("123456"));
        assert!(code_well_formed("000000"));
        for bad in [
            "",
            "12345",
            "1234567",
            " 123456",
            "123456 ",
            "123 456",
            "12345a",
            "+12345",
            "-12345",
            "١٢٣٤٥٦",       // Arabic-Indic digits
            "１２３４５６", // full-width digits
            "12345\u{0}",
        ] {
            assert!(!code_well_formed(bad), "{bad:?} must be refused");
        }
    }
}
