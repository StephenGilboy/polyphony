//! The retention schedule as behaviour (ANT-0007, D-99, D-448): the day a
//! Message is due, the cutoffs SQL compares columns with, and that the two
//! are one schedule.

#[cfg(test)]
mod retention {
    use antiphon_core::{
        Day, MINUTES_PER_DAY, MessageDates, Minute, RETENTION_PERIODS, deletion_day,
        retention_cutoffs,
    };
    use proptest::prelude::*;

    const A: u32 = 20_000;

    /// The first or the last minute of a day.
    fn at(day: u32, last: bool) -> Minute {
        Minute(u64::from(day) * MINUTES_PER_DAY + if last { MINUTES_PER_DAY - 1 } else { 0 })
    }

    fn arrived(day: u32) -> MessageDates {
        MessageDates {
            arrived: at(day, false),
            handled: None,
            is_handled: false,
            spam: None,
        }
    }

    fn handled(m: MessageDates, day: u32) -> MessageDates {
        MessageDates {
            handled: Some(at(day, true)),
            is_handled: true,
            ..m
        }
    }

    fn taken_back(m: MessageDates) -> MessageDates {
        MessageDates {
            is_handled: false,
            ..m
        }
    }

    fn spam(m: MessageDates, day: u32) -> MessageDates {
        MessageDates {
            spam: Some(at(day, false)),
            ..m
        }
    }

    /// Whether SQL finds it due: the Worker's own condition, on cutoffs.
    fn due(m: MessageDates, today: Day) -> bool {
        let c = retention_cutoffs(today);
        let before = |t: Option<Minute>, cutoff: Minute| t.is_some_and(|t| t < cutoff);
        before(m.spam, c.spam)
            || if m.is_handled && m.handled.is_some() {
                before(m.handled, c.handled)
            } else {
                m.arrived < c.unhandled && m.handled.is_none_or(|h| h < c.handled)
            }
    }

    #[test]
    fn given_a_message_when_its_date_is_asked_then_it_is_the_day_after_the_last_day_it_is_kept() {
        let m = arrived(A);
        assert_eq!(deletion_day(m), Day(A + 366));
        assert_eq!(deletion_day(handled(m, A + 10)), Day(A + 191));
        assert_eq!(deletion_day(spam(m, A)), Day(A + 31));
        // Handled or not, Spam goes on its own date.
        assert_eq!(deletion_day(spam(handled(m, A + 10), A)), Day(A + 31));
    }

    /// D-448: Spam counts from when it was judged, never past the date the
    /// Message would have gone anyway.
    #[test]
    fn given_a_message_judged_spam_late_when_its_date_is_asked_then_30_days_from_then_or_its_ordinary_date()
     {
        let m = arrived(A);
        assert_eq!(deletion_day(spam(m, A + 200)), Day(A + 231));
        assert_eq!(deletion_day(spam(m, A + 350)), Day(A + 366));
        assert_eq!(deletion_day(spam(handled(m, A), A + 170)), Day(A + 181));
    }

    #[test]
    fn given_a_message_handled_and_taken_back_when_its_date_is_asked_then_the_later_of_the_two() {
        let m = arrived(A);
        assert_eq!(deletion_day(taken_back(handled(m, A + 10))), Day(A + 366));
        assert_eq!(deletion_day(taken_back(handled(m, A + 360))), Day(A + 541));
    }

    /// A handled Message with no time of handling can't stay for ever.
    #[test]
    fn given_a_handled_message_with_no_minute_when_its_date_is_asked_then_it_goes_as_one_not_handled()
     {
        let m = MessageDates {
            is_handled: true,
            ..arrived(A)
        };
        assert_eq!(deletion_day(m), Day(A + 366));
        assert!(!due(m, Day(A + 365)) && due(m, Day(A + 366)));
    }

    #[test]
    fn given_a_clock_too_early_for_a_period_when_cutoffs_are_asked_then_nothing_is_due() {
        for today in [0, 1, 30] {
            let c = retention_cutoffs(Day(today));
            assert_eq!([c.spam, c.handled, c.unhandled], [Minute(0); 3], "{today}");
        }
        assert_eq!(retention_cutoffs(Day(31)).spam, Minute(MINUTES_PER_DAY));
    }

    /// The file the privacy page's test and the Worker read (FU-768). Three
    /// numbers: to refresh it, edit it by hand.
    #[test]
    fn the_committed_periods_are_the_schedules() {
        let mut json = serde_json::to_string_pretty(&RETENTION_PERIODS).unwrap();
        json.push('\n');
        assert_eq!(include_str!("../data/retention.json"), json);
    }

    fn dates() -> impl Strategy<Value = MessageDates> {
        let day = A..A + 800;
        (
            day.clone(),
            proptest::option::of(day.clone()),
            any::<bool>(),
            proptest::option::of(day),
            any::<bool>(),
        )
            .prop_map(|(a, h, is_handled, s, last)| MessageDates {
                arrived: at(a, last),
                handled: h.map(|d| at(d, !last)),
                is_handled,
                spam: s.map(|d| at(d, last)),
            })
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(4096))]

        /// One schedule: SQL's cutoffs find a Message due from exactly its date.
        #[test]
        fn the_cutoffs_and_the_date_agree(m in dates(), offset in -2_i64..=2, any_day in A..A + 1_400) {
            let date = deletion_day(m);
            let near = Day(u32::try_from(i64::from(date.0) + offset).unwrap());
            for today in [near, Day(any_day)] {
                prop_assert_eq!(due(m, today), today >= date, "{:?} on {:?}, due {:?}", m, today, date);
            }
        }

        #[test]
        fn no_cutoff_is_after_today_less_its_days(today in any::<u32>()) {
            let c = retention_cutoffs(Day(today));
            let start = u64::from(today) * MINUTES_PER_DAY;
            prop_assert!(c.unhandled <= c.handled && c.handled <= c.spam);
            prop_assert!(c.spam.0 <= start.saturating_sub(30 * MINUTES_PER_DAY));
        }

        /// No change the Owner or Triage makes brings the date closer than 30
        /// days from now, or than it already was.
        #[test]
        fn no_change_makes_a_message_due_sooner_than_30_days(m in dates(), later in 0_u32..500) {
            let last = [Some(m.arrived), m.handled, m.spam].into_iter().flatten().max().unwrap();
            let now = last.day().0 + later;
            let before = deletion_day(m);
            for changed in [spam(m, now), handled(m, now), taken_back(m), MessageDates { spam: None, ..m }] {
                prop_assert!(deletion_day(changed) >= before.min(Day(now + 30)), "{:?} to {:?}", m, changed);
            }
        }
    }
}
