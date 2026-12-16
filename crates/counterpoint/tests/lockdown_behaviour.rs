//! Lockdown, the panic button (FER-0009, D-37): behaviour scenarios for
//! Counterpoint's rules, named for the story's lines.

#[cfg(test)]
mod lockdown {
    use counterpoint::{
        LockdownRequest, LockdownRow, LockdownStart, LockdownState, LockdownSwitch,
        LockdownVerdict, UnixSeconds, grant_alive, lockdown_allows, lockdown_mark, may_grant,
        read_lockdown, switch_lockdown,
    };

    const SINCE: u64 = 1_800_000_000;

    fn t(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    fn start(mark: u64) -> Option<LockdownStart> {
        Some(LockdownStart {
            since: t(SINCE),
            mark,
        })
    }

    fn on() -> LockdownState {
        read_lockdown(Some(LockdownRow::On), start(3))
    }

    fn off() -> LockdownState {
        read_lockdown(Some(LockdownRow::Off), start(3))
    }

    const ISSUING: [LockdownRequest; 6] = [
        LockdownRequest::McpCall,
        LockdownRequest::Authorize,
        LockdownRequest::Token,
        LockdownRequest::Register,
        LockdownRequest::OAuthSignInLink,
        LockdownRequest::OwnerHoldRelease,
    ];

    const ALWAYS: [LockdownRequest; 7] = [
        LockdownRequest::GrantsLink,
        LockdownRequest::GrantsPage,
        LockdownRequest::GrantsRevoke,
        LockdownRequest::OwnerStep,
        LockdownRequest::BackupSet,
        LockdownRequest::Clear,
        LockdownRequest::Panic,
    ];

    #[test]
    fn the_rows_read_as_never_off_or_on() {
        assert_eq!(read_lockdown(None, None), LockdownState::Never);
        assert_eq!(
            on(),
            LockdownState::On {
                since: t(SINCE),
                mark: 3
            }
        );
        assert_eq!(
            off(),
            LockdownState::Off {
                since: t(SINCE),
                mark: 3
            }
        );
    }

    #[test]
    fn security_rows_that_disagree_read_as_unknown_and_fail_closed() {
        for state in [
            read_lockdown(Some(LockdownRow::On), None),
            read_lockdown(Some(LockdownRow::Off), None),
            read_lockdown(None, start(3)),
            read_lockdown(Some(LockdownRow::On), start(0)),
        ] {
            assert_eq!(state, LockdownState::Unknown);
            for r in ISSUING {
                assert_eq!(lockdown_allows(&state, r), LockdownVerdict::Locked);
            }
            assert!(!grant_alive(t(SINCE + 10), &state));
            assert_eq!(lockdown_mark(&state), None);
            assert!(!may_grant(3, &state));
        }
    }

    #[test]
    fn given_lockdown_is_on_nothing_is_issued_and_no_motif_is_called() {
        for r in ISSUING {
            assert_eq!(lockdown_allows(&on(), r), LockdownVerdict::Locked, "{r:?}");
            assert_eq!(lockdown_allows(&off(), r), LockdownVerdict::Allow, "{r:?}");
            assert_eq!(
                lockdown_allows(&LockdownState::Never, r),
                LockdownVerdict::Allow,
                "{r:?}"
            );
        }
    }

    #[test]
    fn given_lockdown_is_on_the_grants_page_revoking_and_the_owner_controls_still_work() {
        for state in [on(), off(), LockdownState::Never, LockdownState::Unknown] {
            for r in ALWAYS {
                assert_eq!(lockdown_allows(&state, r), LockdownVerdict::Allow, "{r:?}");
            }
        }
    }

    #[test]
    fn security_given_lockdown_turns_on_a_token_stops_working_on_its_next_call() {
        assert!(grant_alive(t(SINCE - 100), &LockdownState::Never));
        assert!(!grant_alive(t(SINCE - 100), &on()));
        assert!(!grant_alive(t(SINCE + 100), &on()));
    }

    #[test]
    fn security_given_a_grant_made_before_a_lockdown_when_cleared_it_still_never_works() {
        assert!(!grant_alive(t(SINCE - 1), &off()));
        // The press's own second is on the safe side.
        assert!(!grant_alive(t(SINCE), &off()));
        assert!(grant_alive(t(SINCE + 1), &off()));
    }

    #[test]
    fn a_mark_is_only_taken_while_lockdown_is_off() {
        assert_eq!(lockdown_mark(&LockdownState::Never), Some(0));
        assert_eq!(lockdown_mark(&off()), Some(3));
        assert_eq!(lockdown_mark(&on()), None);
    }

    #[test]
    fn security_work_begun_before_a_lockdown_never_makes_a_grant_after_the_clear() {
        // Begun before the first Lockdown: mark 0. That Lockdown (mark 3) was cleared.
        assert!(!may_grant(0, &off()));
        assert!(!may_grant(0, &on()));
        // Begun after the clear.
        assert!(may_grant(3, &off()));
        assert!(!may_grant(3, &on()));
        assert!(may_grant(0, &LockdownState::Never));
    }

    #[test]
    fn a_press_while_on_or_a_clear_while_off_changes_nothing() {
        assert_eq!(
            switch_lockdown(&LockdownState::Never, true),
            LockdownSwitch::Write
        );
        assert_eq!(switch_lockdown(&off(), true), LockdownSwitch::Write);
        assert_eq!(switch_lockdown(&on(), true), LockdownSwitch::Unchanged);
        assert_eq!(switch_lockdown(&on(), false), LockdownSwitch::Write);
        assert_eq!(switch_lockdown(&off(), false), LockdownSwitch::Unchanged);
        assert_eq!(
            switch_lockdown(&LockdownState::Never, false),
            LockdownSwitch::Unchanged
        );
    }

    #[test]
    fn security_rows_that_disagree_take_a_press_but_never_a_clear() {
        assert_eq!(
            switch_lockdown(&LockdownState::Unknown, true),
            LockdownSwitch::Write
        );
        assert_eq!(
            switch_lockdown(&LockdownState::Unknown, false),
            LockdownSwitch::Unchanged
        );
    }

    #[test]
    fn lockdown_state_is_json_with_its_kind() {
        assert_eq!(
            serde_json::to_string(&on()).unwrap(),
            r#"{"kind":"On","since":1800000000,"mark":3}"#
        );
        assert_eq!(
            serde_json::to_string(&LockdownState::Never).unwrap(),
            r#"{"kind":"Never"}"#
        );
        assert_eq!(
            serde_json::to_string(&LockdownRequest::OAuthSignInLink).unwrap(),
            r#""OAuthSignInLink""#
        );
    }
}
