//! The Owner's browser session and Confirmations (FER-0013, D-426): how long
//! a session lives, what ends it, and what an Owner code on a page confirms.

#[cfg(test)]
mod owner_session_behaviour {
    use counterpoint::{
        ConfirmationEvent, ConfirmationKind, ConfirmationPage, ConfirmationState, ConfirmationStep,
        ConfirmationTimes, CounterpointError, LAST_SEEN_INTERVAL_SECS, LockdownState,
        MAX_CONFIRMATION_COUNT, OWNER_CLOCK_SKEW_SECS, OWNER_SESSION_IDLE_SECS, OWNER_SESSION_SECS,
        OwnerSession, PENDING_LIFETIME_SECS, UnixSeconds, check_confirmation, confirmation_state,
        confirmation_step, last_seen_due, owner_session_alive, owner_session_ends_at,
    };

    const T: u64 = 1_800_000_000;
    const DIGEST: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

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

    fn times(opened: u64, confirmed: Option<u64>, used: Option<u64>) -> ConfirmationTimes {
        ConfirmationTimes {
            opened_at: t(opened),
            confirmed_at: confirmed.map(t),
            used_at: used.map(t),
        }
    }

    fn page(counts: &str) -> Result<ConfirmationPage, CounterpointError> {
        check_confirmation("lessons_review", DIGEST, counts)
    }

    fn sentence(publish: u32, for_everyone: u32, turn_down: u32) -> String {
        page(&format!(
            r#"{{"publish":{publish},"for_everyone":{for_everyone},"turn_down":{turn_down}}}"#
        ))
        .unwrap()
        .sentence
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

    #[test]
    fn the_only_kind_is_lessons_review_and_it_returns_to_its_fixed_path() {
        assert_eq!(
            ConfirmationKind::try_from("lessons_review"),
            Ok(ConfirmationKind::LessonsReview)
        );
        for name in [
            "",
            "Lessons_review",
            "lessons_review ",
            "lessons",
            "plugin_motif",
        ] {
            assert!(ConfirmationKind::try_from(name).is_err(), "{name:?}");
        }
        assert_eq!(
            ConfirmationKind::LessonsReview.return_path(),
            "/your/lessons/done"
        );
    }

    #[test]
    fn given_counts_then_the_page_says_what_will_happen_in_fixed_words() {
        assert_eq!(
            sentence(7, 6, 2),
            "Publish 7 Lessons, 6 of them for everyone. Turn down 2."
        );
        assert_eq!(
            sentence(7, 7, 0),
            "Publish 7 Lessons, all of them for everyone."
        );
        assert_eq!(
            sentence(7, 0, 1),
            "Publish 7 Lessons, none of them for everyone. Turn down 1."
        );
        assert_eq!(sentence(1, 1, 0), "Publish 1 Lesson, for everyone.");
        assert_eq!(sentence(1, 0, 0), "Publish 1 Lesson, not for everyone.");
        assert_eq!(sentence(0, 0, 1), "Turn down 1 Lesson.");
        assert_eq!(sentence(0, 0, 3), "Turn down 3 Lessons.");
        assert_eq!(
            page(r#"{"turn_down":1,"publish":0,"for_everyone":0}"#)
                .unwrap()
                .return_path,
            "/your/lessons/done"
        );
    }

    #[test]
    fn security_given_counts_that_cant_be_true_or_arent_the_kinds_own_then_nothing_opens() {
        let over = MAX_CONFIRMATION_COUNT + 1;
        for counts in [
            r#"{"publish":0,"for_everyone":0,"turn_down":0}"#.to_owned(),
            r#"{"publish":2,"for_everyone":3,"turn_down":0}"#.to_owned(),
            format!(r#"{{"publish":{over},"for_everyone":0,"turn_down":0}}"#),
            format!(r#"{{"publish":0,"for_everyone":0,"turn_down":{over}}}"#),
            r#"{"publish":-1,"for_everyone":0,"turn_down":0}"#.to_owned(),
            r#"{"publish":1.5,"for_everyone":0,"turn_down":0}"#.to_owned(),
            r#"{"publish":"1","for_everyone":0,"turn_down":0}"#.to_owned(),
            r#"{"publish":1,"for_everyone":0}"#.to_owned(),
            r#"{"publish":1,"for_everyone":0,"turn_down":0,"note":1}"#.to_owned(),
            r#"{"publish":1,"publish":2,"for_everyone":0,"turn_down":0}"#.to_owned(),
            "[7,6,2]".to_owned(),
            " [7,6,2]".to_owned(),
            "null".to_owned(),
            String::new(),
            format!(
                r#"{{"publish":1,"for_everyone":0,"turn_down":0}}{}"#,
                " ".repeat(400)
            ),
        ] {
            assert!(
                matches!(
                    page(&counts),
                    Err(CounterpointError::InvalidConfirmation(_))
                ),
                "{counts}"
            );
        }
    }

    #[test]
    fn security_given_an_unlisted_kind_or_a_digest_that_isnt_one_then_nothing_opens() {
        let counts = r#"{"publish":1,"for_everyone":0,"turn_down":0}"#;
        assert!(check_confirmation("lessons", DIGEST, counts).is_err());
        for digest in ["", "abc", &DIGEST.to_uppercase(), &format!("{DIGEST}0")] {
            assert!(check_confirmation("lessons_review", digest, counts).is_err());
        }
    }

    #[test]
    fn a_confirmation_goes_from_open_to_confirmed_to_used() {
        use ConfirmationState as S;
        let now = t(T + 60);
        for (row, want) in [
            (times(T, None, None), S::Open),
            (times(T, Some(T + 30), None), S::Confirmed),
            (times(T, Some(T + 30), Some(T + 40)), S::Used),
        ] {
            assert_eq!(confirmation_state(&row, true, now), want);
        }
    }

    #[test]
    fn security_ten_minutes_after_opening_it_has_ended_confirmed_or_not() {
        let last = t(T + PENDING_LIFETIME_SECS - 1);
        let end = t(T + PENDING_LIFETIME_SECS);
        for confirmed in [None, Some(T + PENDING_LIFETIME_SECS - 1)] {
            let row = times(T, confirmed, None);
            assert_ne!(
                confirmation_state(&row, true, last),
                ConfirmationState::Ended
            );
            assert_eq!(
                confirmation_state(&row, true, end),
                ConfirmationState::Ended
            );
        }
    }

    #[test]
    fn security_given_an_opening_after_now_then_it_has_ended() {
        let state = |opened| confirmation_state(&times(opened, None, None), true, t(T));
        let ahead = T + OWNER_CLOCK_SKEW_SECS;
        assert_eq!(state(ahead), ConfirmationState::Open);
        assert_eq!(state(ahead + 1), ConfirmationState::Ended);
        assert_eq!(state(T + 86_400), ConfirmationState::Ended);
    }

    #[test]
    fn given_clocks_five_seconds_apart_then_a_code_is_not_spent_on_nothing() {
        use ConfirmationState as S;
        // Opened by a Worker whose clock is ahead of the one that confirms
        // and uses it.
        let (now, opened) = (t(T), T + OWNER_CLOCK_SKEW_SECS);
        let state =
            |confirmed, used| confirmation_state(&times(opened, confirmed, used), true, now);
        assert_eq!(state(None, None), S::Open);
        assert_eq!(state(Some(T), None), S::Confirmed);
        let used = T - OWNER_CLOCK_SKEW_SECS;
        assert_eq!(state(Some(T), Some(used)), S::Used);
        assert_eq!(state(Some(T), Some(used - 1)), S::Ended);
        assert_eq!(state(Some(T - 1), None), S::Ended);
    }

    #[test]
    fn security_when_its_session_has_ended_or_its_times_disagree_it_has_ended() {
        let now = t(T + 60);
        assert_eq!(
            confirmation_state(&times(T, Some(T + 1), None), false, now),
            ConfirmationState::Ended
        );
        for row in [
            times(T, None, Some(T + 1)),
            times(T, Some(T - OWNER_CLOCK_SKEW_SECS - 1), None),
            times(T, Some(T + 10), Some(T + 9 - OWNER_CLOCK_SKEW_SECS)),
            // Used, and confirmed far before its opening: ended, not used.
            times(T, Some(T - 3600), Some(T + 1)),
        ] {
            assert_eq!(
                confirmation_state(&row, true, now),
                ConfirmationState::Ended,
                "{row:?}"
            );
        }
    }

    #[test]
    fn security_only_an_open_one_takes_a_code_and_only_a_confirmed_one_is_used() {
        use ConfirmationState as S;
        use ConfirmationStep as Step;
        let kind = ConfirmationKind::LessonsReview;
        for (state, confirm, used) in [
            (S::Open, Step::Go, Step::Refused),
            (S::Confirmed, Step::Already, Step::Go),
            (S::Used, Step::Refused, Step::Refused),
            (S::Ended, Step::Refused, Step::Refused),
        ] {
            let step = |event| confirmation_step(kind, state, event);
            assert_eq!(step(ConfirmationEvent::Confirm), confirm, "{state:?}");
            assert_eq!(step(ConfirmationEvent::Use(Some(kind))), used, "{state:?}");
            // A kind the list doesn't hold, in any state.
            assert_eq!(step(ConfirmationEvent::Use(None)), Step::Refused);
        }
    }
}
