//! The Owner's browser session (FER-0013, D-426): how long it lives and what
//! ends it.

#[cfg(test)]
mod owner_session_behaviour {
    use counterpoint::{
        LAST_SEEN_INTERVAL_SECS, LockdownState, OWNER_CLOCK_SKEW_SECS, OWNER_SESSION_IDLE_SECS,
        OWNER_SESSION_SECS, OwnerSession, UnixSeconds, last_seen_due, owner_session_alive,
        owner_session_ends_at,
    };

    const T: u64 = 1_800_000_000;

    fn t(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    fn session(created: u64, seen: u64, mark: u64) -> OwnerSession {
        OwnerSession {
            created_at: t(created),
            last_seen: t(seen),
            mark,
        }
    }

    #[test]
    fn given_d426_then_a_session_lasts_twelve_hours_and_one_hour_unused() {
        assert_eq!(OWNER_SESSION_SECS, 12 * 3600);
        assert_eq!(OWNER_SESSION_IDLE_SECS, 3600);
        assert_eq!(owner_session_ends_at(t(T)), Ok(t(T + 12 * 3600)));
    }

    #[test]
    fn given_a_session_in_use_when_twelve_hours_have_passed_then_it_has_ended() {
        let end = T + OWNER_SESSION_SECS;
        let s = session(T, end - 1, 0);
        assert!(owner_session_alive(&s, t(end - 1), &LockdownState::Never));
        assert!(!owner_session_alive(&s, t(end), &LockdownState::Never));
    }

    #[test]
    fn security_given_a_session_unused_for_an_hour_then_it_is_refused() {
        let s = session(T, T + 100, 0);
        let idle = T + 100 + OWNER_SESSION_IDLE_SECS;
        assert!(owner_session_alive(&s, t(idle - 1), &LockdownState::Never));
        assert!(!owner_session_alive(&s, t(idle), &LockdownState::Never));
    }

    #[test]
    fn security_given_a_start_or_a_last_use_after_now_then_the_session_is_refused() {
        assert_eq!(OWNER_CLOCK_SKEW_SECS, 5);
        let alive = |created, seen| {
            owner_session_alive(&session(created, seen, 0), t(T), &LockdownState::Never)
        };
        let ahead = T + OWNER_CLOCK_SKEW_SECS;
        for (created, seen) in [(ahead, T), (T, ahead), (ahead, ahead)] {
            assert!(alive(created, seen), "{created} {seen}");
        }
        for (created, seen) in [
            (ahead + 1, T),
            (T, ahead + 1),
            (T + 86_400, T + 86_400),
            (UnixSeconds::MAX.get(), UnixSeconds::MAX.get()),
        ] {
            assert!(!alive(created, seen), "{created} {seen}");
        }
    }

    #[test]
    fn security_given_a_lockdown_since_the_session_began_then_it_never_works_again() {
        let s = session(T, T, 3);
        let off = |mark| LockdownState::Off { since: t(T), mark };
        assert!(owner_session_alive(&s, t(T + 1), &off(3)));
        for state in [
            LockdownState::On {
                since: t(T),
                mark: 3,
            },
            LockdownState::On {
                since: t(T),
                mark: 4,
            },
            off(4),
            LockdownState::Never,
            LockdownState::Unknown,
        ] {
            assert!(!owner_session_alive(&s, t(T + 1), &state), "{state:?}");
        }
    }

    #[test]
    fn last_seen_moves_at_most_once_a_minute_and_never_back() {
        assert_eq!(LAST_SEEN_INTERVAL_SECS, 60);
        assert!(!last_seen_due(t(T), t(T + 59)));
        assert!(last_seen_due(t(T), t(T + 60)));
        assert!(!last_seen_due(t(T), t(T)));
        assert!(!last_seen_due(t(T), t(T - 600)));
    }
}
