//! Property tests for Lockdown (FER-0009, D-37), each named for the rule it
//! holds over every history of presses and clears.

#[cfg(test)]
mod properties {
    use counterpoint::{
        LockdownRow, LockdownStart, LockdownState, LockdownSwitch, UnixSeconds, grant_alive,
        lockdown_mark, may_grant, read_lockdown, switch_lockdown,
    };
    use proptest::prelude::*;

    /// The rows a history writes, as Fermata's D1 would: ids from 1, times
    /// that never go back (several in one second allowed).
    #[derive(Default)]
    struct Rows(Vec<(u64, u64, LockdownRow)>);

    impl Rows {
        fn state(&self) -> LockdownState {
            let newest = self.0.last().map(|r| r.2);
            let start = self
                .0
                .iter()
                .rev()
                .find(|r| r.2 == LockdownRow::On)
                .map(|r| LockdownStart {
                    since: UnixSeconds::try_from(r.1).unwrap(),
                    mark: r.0,
                });
            read_lockdown(newest, start)
        }

        fn apply(&mut self, on: bool, at: u64) {
            if switch_lockdown(&self.state(), on) == LockdownSwitch::Write {
                let id = self.0.len() as u64 + 1;
                self.0.push((
                    id,
                    at,
                    if on {
                        LockdownRow::On
                    } else {
                        LockdownRow::Off
                    },
                ));
            }
        }
    }

    fn history() -> impl Strategy<Value = Vec<(bool, u64)>> {
        prop::collection::vec((any::<bool>(), 0u64..3), 0..40)
    }

    fn run(steps: &[(bool, u64)], mut each: impl FnMut(&Rows, u64)) -> Rows {
        let mut rows = Rows::default();
        let mut at = 1_800_000_000;
        for (on, gap) in steps {
            at += gap;
            rows.apply(*on, at);
            each(&rows, at);
        }
        rows
    }

    proptest! {
        #[test]
        fn rows_alternate_and_the_first_is_on(steps in history()) {
            let rows = run(&steps, |_, _| {});
            for (i, r) in rows.0.iter().enumerate() {
                let want = if i % 2 == 0 { LockdownRow::On } else { LockdownRow::Off };
                prop_assert_eq!(r.2, want);
            }
        }

        #[test]
        fn a_history_never_reads_as_unknown(steps in history()) {
            run(&steps, |rows, _| assert_ne!(rows.state(), LockdownState::Unknown));
        }

        #[test]
        fn a_grant_that_a_lockdown_ended_never_works_again(steps in history(), granted in 1_799_999_990u64..1_800_000_100) {
            let granted = UnixSeconds::try_from(granted).unwrap();
            let mut ended = false;
            run(&steps, |rows, _| {
                let state = rows.state();
                if let LockdownState::On { since, .. } | LockdownState::Off { since, .. } = state {
                    ended |= granted.get() <= since.get();
                }
                if ended {
                    assert!(!grant_alive(granted, &state));
                }
            });
        }

        #[test]
        fn a_mark_taken_before_a_press_never_grants_again(steps in history()) {
            // Marks taken since the latest press, and marks taken before it.
            let (mut current, mut old) = (Vec::<u64>::new(), Vec::<u64>::new());
            let mut presses = 0usize;
            run(&steps, |rows, _| {
                let state = rows.state();
                let ons = rows.0.iter().filter(|r| r.2 == LockdownRow::On).count();
                if ons > presses {
                    presses = ons;
                    old.append(&mut current);
                }
                if let Some(m) = lockdown_mark(&state) {
                    current.push(m);
                    assert!(may_grant(m, &state));
                }
                for m in &old {
                    assert!(!may_grant(*m, &state));
                }
            });
        }

        #[test]
        fn since_never_moves_back(steps in history()) {
            let mut last = 0u64;
            run(&steps, |rows, _| {
                if let LockdownState::On { since, .. } | LockdownState::Off { since, .. } = rows.state() {
                    assert!(since.get() >= last);
                    last = since.get();
                }
            });
        }
    }
}
