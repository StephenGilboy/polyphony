//! Properties of the Owner's session and Confirmations (FER-0013) over
//! random orders of events.

#[cfg(test)]
mod owner_session_properties {
    use counterpoint::{
        ConfirmationEvent, ConfirmationKind, ConfirmationStep, ConfirmationTimes, LockdownState,
        OWNER_CLOCK_SKEW_SECS, OWNER_SESSION_IDLE_SECS, OWNER_SESSION_SECS, OwnerSession,
        PENDING_LIFETIME_SECS, UnixSeconds, confirmation_state, confirmation_step, last_seen_due,
        owner_session_alive,
    };
    use proptest::prelude::*;

    const T: u64 = 1_800_000_000;

    fn t(n: u64) -> UnixSeconds {
        UnixSeconds::try_from(n).unwrap()
    }

    #[derive(Debug, Clone, Copy)]
    enum Event {
        Confirm,
        Use,
        UseAsAnother,
        /// Lockdown on, then cleared.
        Lockdown,
    }

    fn event() -> impl Strategy<Value = Event> {
        prop_oneof![
            4 => Just(Event::Confirm),
            4 => Just(Event::Use),
            1 => Just(Event::UseAsAnother),
            1 => Just(Event::Lockdown),
        ]
    }

    proptest! {
        #[test]
        fn no_order_of_events_uses_one_twice_or_unconfirmed_or_after_its_end(
            events in prop::collection::vec((0u64..200, event()), 1..30),
        ) {
            let kind = ConfirmationKind::LessonsReview;
            let session = OwnerSession { created_at: t(T), last_seen: t(T), mark: 0 };
            let mut row = ConfirmationTimes { opened_at: t(T), confirmed_at: None, used_at: None };
            let mut lockdown = LockdownState::Never;
            let (mut now, mut presses, mut uses) = (T, 0u64, 0u32);
            for (wait, event) in events {
                now += wait;
                let alive = owner_session_alive(&session, t(now), &lockdown);
                let state = confirmation_state(&row, alive, t(now));
                let over = now >= T + PENDING_LIFETIME_SECS || presses > 0;
                match event {
                    Event::Confirm => {
                        let step = confirmation_step(kind, state, ConfirmationEvent::Confirm);
                        if over || uses > 0 {
                            prop_assert_eq!(step, ConfirmationStep::Refused);
                        }
                        if step == ConfirmationStep::Go {
                            prop_assert!(row.confirmed_at.is_none());
                            row.confirmed_at = Some(t(now));
                        }
                    }
                    Event::Use => {
                        let step = confirmation_step(kind, state, ConfirmationEvent::Use(Some(kind)));
                        prop_assert_ne!(step, ConfirmationStep::Already);
                        if step == ConfirmationStep::Go {
                            prop_assert!(!over && row.confirmed_at.is_some());
                            row.used_at = Some(t(now));
                            uses += 1;
                        }
                    }
                    Event::UseAsAnother => prop_assert_eq!(
                        confirmation_step(kind, state, ConfirmationEvent::Use(None)),
                        ConfirmationStep::Refused
                    ),
                    Event::Lockdown => {
                        presses += 1;
                        lockdown = LockdownState::Off { since: t(now), mark: presses };
                    }
                }
            }
            prop_assert!(uses <= 1);
        }

        #[test]
        fn a_session_lives_only_between_its_start_and_both_limits_whatever_the_clocks_say(
            (created, seen) in (0u64..100_000, 0u64..100_000),
            now in 0u64..100_000,
        ) {
            let s = OwnerSession { created_at: t(T + created), last_seen: t(T + seen), mark: 0 };
            let within = |from: u64, life: u64| {
                now + OWNER_CLOCK_SKEW_SECS >= from && now < from + life
            };
            prop_assert_eq!(
                owner_session_alive(&s, t(T + now), &LockdownState::Never),
                within(created, OWNER_SESSION_SECS) && within(seen, OWNER_SESSION_IDLE_SECS)
            );
        }

        #[test]
        fn as_time_passes_no_order_of_requests_lengthens_a_session_or_brings_one_back(
            waits in prop::collection::vec(0u64..5000, 1..60),
        ) {
            let mut s = OwnerSession { created_at: t(T), last_seen: t(T), mark: 0 };
            let (mut now, mut last_use, mut ended) = (T, T, false);
            for wait in waits {
                now += wait;
                let alive = owner_session_alive(&s, t(now), &LockdownState::Never);
                if now >= T + OWNER_SESSION_SECS || now - last_use >= OWNER_SESSION_IDLE_SECS {
                    prop_assert!(!alive);
                }
                prop_assert!(!(ended && alive), "revived");
                ended |= !alive;
                if alive {
                    last_use = now;
                    if last_seen_due(s.last_seen, t(now)) {
                        prop_assert!(now > s.last_seen.get());
                        s.last_seen = t(now);
                    }
                }
            }
        }
    }
}
