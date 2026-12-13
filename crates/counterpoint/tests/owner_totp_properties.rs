//! Property tests for Counterpoint's Owner code rules (FER-0007, D-34),
//! each named for the rule it holds over every input.

#[cfg(test)]
mod properties {
    use counterpoint::{
        CodeDecision, MAX_FAILED_CODES, OwnerAttempt, PENDING_LIFETIME_SECS, STEP_SECS, TotpStep,
        UnixSeconds, accept_code, attempt_allowed, candidate_steps, code_well_formed,
        pending_expired,
    };
    use proptest::prelude::*;

    const MAX_TIME: u64 = (1 << 53) - 1;

    fn at(secs: u64) -> UnixSeconds {
        UnixSeconds::try_from(secs).unwrap()
    }

    proptest! {
        #[test]
        fn a_release_only_ever_moves_the_last_used_step_forward(
            matched in proptest::option::of(0u64..1_000_000),
            last in proptest::option::of(0u64..1_000_000),
            failed in 0u8..=10,
        ) {
            if let CodeDecision::Release { step } =
                accept_code(matched.map(TotpStep), last.map(TotpStep), failed)
            {
                prop_assert_eq!(Some(step), matched.map(TotpStep));
                if let Some(l) = last {
                    prop_assert!(step.0 > l);
                }
                prop_assert!(failed < MAX_FAILED_CODES);
            }
        }

        #[test]
        fn nothing_releases_once_the_owner_is_locked_out(
            matched in proptest::option::of(any::<u64>()),
            last in proptest::option::of(any::<u64>()),
            failed in MAX_FAILED_CODES..=u8::MAX,
        ) {
            prop_assert_eq!(attempt_allowed(failed), OwnerAttempt::Locked);
            prop_assert_eq!(
                accept_code(matched.map(TotpStep), last.map(TotpStep), failed),
                CodeDecision::Locked
            );
        }

        #[test]
        fn deny_is_only_the_failure_that_reaches_the_limit(
            matched in proptest::option::of(any::<u64>()),
            last in proptest::option::of(any::<u64>()),
            failed in any::<u8>(),
        ) {
            if accept_code(matched.map(TotpStep), last.map(TotpStep), failed) == CodeDecision::Deny {
                prop_assert_eq!(failed, MAX_FAILED_CODES - 1);
            }
        }

        #[test]
        fn the_candidates_are_the_current_step_and_one_either_side(now in 60u64..=MAX_TIME) {
            let s = now / STEP_SECS;
            prop_assert_eq!(
                candidate_steps(at(now)),
                [TotpStep(s - 1), TotpStep(s), TotpStep(s + 1)]
            );
            prop_assert_eq!(TotpStep::at(at(now)), TotpStep(s));
        }

        #[test]
        fn a_pending_expires_exactly_at_its_lifetime(created in 0u64..MAX_TIME / 2, after in 0u64..10_000) {
            prop_assert_eq!(
                pending_expired(at(created), at(created + after)),
                after >= PENDING_LIFETIME_SECS
            );
        }

        #[test]
        fn a_well_formed_code_is_exactly_six_ascii_digits(code in prop_oneof!["\\PC{0,8}", "[0-9]{5,7}"]) {
            let expected = code.len() == 6 && code.chars().all(|c| c.is_ascii_digit());
            prop_assert_eq!(code_well_formed(&code), expected);
        }
    }
}
