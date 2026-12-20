//! CTR-0009 PR 3: a Panel's outcome and the Panel policy (acceptance 7, 11,
//! 12, 13, 15, 16; security 7, 9, 10). The plan's order (Lockdown,
//! Disabled, Opaque, Refused, Answered, then the Copy rules) as a table,
//! with a row for each way a read ends: every Tool error code as CAD-0011
//! maps it, the Motif's fixed refusal, Cadence's own refusal and the
//! not-found answer.

#[cfg(test)]
mod panels_outcome {
    use counterpoint::{
        CopyAge, CounterpointError, MotifState, PanelOn, PanelOutcome as O, PanelOutcomeInput,
        PanelPolicy, PanelPolicyFields, ReadResult as Read, UnixSeconds, ViewerTier, panel_outcome,
    };
    use serde_json::json;

    const FRESH: u64 = 60;
    const STALE: u64 = 3_600;
    const NOW: u64 = 1_800_000_000;

    fn policy() -> PanelPolicy {
        PanelPolicy::new(PanelPolicyFields {
            copy_fresh_secs: FRESH,
            copy_stale_secs: STALE,
        })
        .unwrap()
    }

    fn t(s: u64) -> UnixSeconds {
        UnixSeconds::try_from(s).unwrap()
    }

    fn aged(age: u64) -> Option<CopyAge> {
        Some(CopyAge {
            made_at: t(NOW - age),
            now: t(NOW),
        })
    }

    /// The outcome on a composed page, public tier, Motif Online, no
    /// Lockdown, unless the test says otherwise.
    fn out(read: Read, copy: Option<CopyAge>) -> O {
        panel_outcome(
            read,
            copy,
            MotifState::Online,
            false,
            ViewerTier::Public,
            PanelOn::Composed,
            &policy(),
        )
    }

    const READS: [Read; 6] = [
        Read::Answered { items: 3 },
        Read::Answered { items: 0 },
        Read::Refused,
        Read::Opaque,
        Read::Failed,
        Read::NotRead,
    ];

    const STATES: [MotifState; 4] = [
        MotifState::Online,
        MotifState::Degraded,
        MotifState::Offline,
        MotifState::Disabled,
    ];

    // acceptance 7: the whole table in the plan's order.
    #[test]
    fn panel_outcome_decides_each_outcome_from_its_inputs() {
        assert_eq!(out(Read::Answered { items: 3 }, None), O::Fresh);
        assert_eq!(out(Read::Answered { items: 3 }, aged(STALE)), O::Fresh);
        assert_eq!(out(Read::Failed, aged(0)), O::Fresh);
        assert_eq!(out(Read::Failed, aged(FRESH)), O::Fresh);
        assert_eq!(
            out(Read::Failed, aged(FRESH + 1)),
            O::Stale {
                age_seconds: FRESH + 1
            }
        );
        assert_eq!(
            out(Read::Failed, aged(STALE)),
            O::Stale { age_seconds: STALE }
        );
        assert_eq!(out(Read::Failed, aged(STALE + 1)), O::Note);
        assert_eq!(out(Read::Failed, None), O::Note);
        assert_eq!(out(Read::NotRead, aged(10)), O::Fresh);
        assert_eq!(out(Read::NotRead, None), O::Note);
        assert_eq!(out(Read::Refused, aged(0)), O::Withdrawn);
        assert_eq!(out(Read::Opaque, aged(0)), O::Note);
    }

    /// How CAD-0011's page read maps each way a read can end (its own
    /// mapping test owns the shell side; this pins what each case gives).
    #[test]
    fn each_way_a_read_ends_has_its_outcome_with_a_fresh_copy_present() {
        let rows = [
            ("not_found code", Read::Refused, O::Withdrawn),
            ("invalid_arguments code", Read::Refused, O::Withdrawn),
            ("Cadence's check_call refusal", Read::Refused, O::Withdrawn),
            (
                "check_panel_answer NotFound (fugue.read)",
                Read::Refused,
                O::Withdrawn,
            ),
            ("internal, message refused", Read::Opaque, O::Note),
            ("internal, any other message", Read::Failed, O::Fresh),
            ("unavailable code", Read::Failed, O::Fresh),
            ("deadline passed", Read::Failed, O::Fresh),
            ("Offline at Cadence", Read::Failed, O::Fresh),
            (
                "any other check_panel_answer refusal",
                Read::Failed,
                O::Fresh,
            ),
            ("fresh Copy used, no read", Read::NotRead, O::Fresh),
        ];
        for (why, read, expected) in rows {
            assert_eq!(out(read, aged(1)), expected, "{why}");
        }
    }

    // acceptance 11 / pick A: the Motif's opaque refusal shows the note and
    // never a copy, at any age.
    #[test]
    fn a_motifs_opaque_refusal_shows_the_note_and_never_a_copy() {
        for age in [0, 1, FRESH, STALE] {
            for on in [PanelOn::Composed, PanelOn::Own] {
                let o = panel_outcome(
                    Read::Opaque,
                    aged(age),
                    MotifState::Online,
                    false,
                    ViewerTier::Public,
                    on,
                    &policy(),
                );
                assert_eq!(o, O::Note);
            }
        }
    }

    // acceptance 12: Lockdown or a Disabled Motif never returns a copy.
    #[test]
    fn given_lockdown_or_a_disabled_motif_when_panel_outcome_runs_then_it_never_returns_a_copy() {
        for read in READS {
            for state in STATES {
                for on in [PanelOn::Composed, PanelOn::Own] {
                    let locked = panel_outcome(
                        read,
                        aged(0),
                        state,
                        true,
                        ViewerTier::Public,
                        on,
                        &policy(),
                    );
                    assert_eq!(locked, O::Dropped, "{read:?} {state:?}");
                }
                let disabled = panel_outcome(
                    read,
                    aged(0),
                    MotifState::Disabled,
                    false,
                    ViewerTier::Public,
                    PanelOn::Composed,
                    &policy(),
                );
                assert_eq!(disabled, O::Note, "{read:?}");
            }
        }
    }

    #[test]
    fn an_offline_or_degraded_motif_still_gets_its_copy_and_the_read_wins_when_answered() {
        for state in [MotifState::Offline, MotifState::Degraded] {
            let failed = panel_outcome(
                Read::Failed,
                aged(FRESH + 5),
                state,
                false,
                ViewerTier::Public,
                PanelOn::Composed,
                &policy(),
            );
            assert_eq!(
                failed,
                O::Stale {
                    age_seconds: FRESH + 5
                }
            );
            let answered = panel_outcome(
                Read::Answered { items: 1 },
                None,
                state,
                false,
                ViewerTier::Public,
                PanelOn::Composed,
                &policy(),
            );
            assert_eq!(answered, O::Fresh);
        }
    }

    // acceptance 13: a copy made for one tier is not used for another;
    // copies are public-tier only (D-384).
    #[test]
    fn given_a_copy_made_for_one_viewer_tier_when_panel_outcome_runs_for_another_then_the_copy_is_not_used()
     {
        for read in [Read::Failed, Read::NotRead] {
            let owner = panel_outcome(
                read,
                aged(0),
                MotifState::Online,
                false,
                ViewerTier::Owner,
                PanelOn::Composed,
                &policy(),
            );
            assert_eq!(owner, O::Note);
        }
        let answered = panel_outcome(
            Read::Answered { items: 2 },
            None,
            MotifState::Online,
            false,
            ViewerTier::Owner,
            PanelOn::Composed,
            &policy(),
        );
        assert_eq!(answered, O::Fresh);
    }

    // acceptance 15: no items is Dropped on a composed page and Empty on its own.
    #[test]
    fn a_visible_panel_whose_answer_has_no_items_is_dropped_on_a_composed_page_and_empty_on_its_own()
     {
        let on = |p| {
            panel_outcome(
                Read::Answered { items: 0 },
                aged(0),
                MotifState::Online,
                false,
                ViewerTier::Public,
                p,
                &policy(),
            )
        };
        assert_eq!(on(PanelOn::Composed), O::Dropped);
        assert_eq!(on(PanelOn::Own), O::Empty);
    }

    // security 10: a refused read is Withdrawn, its Copy never shown.
    #[test]
    fn given_a_read_the_motif_or_cadence_refused_when_panel_outcome_runs_then_the_panel_is_withdrawn()
     {
        for age in [0, FRESH, STALE] {
            for on in [PanelOn::Composed, PanelOn::Own] {
                for state in [
                    MotifState::Online,
                    MotifState::Degraded,
                    MotifState::Offline,
                ] {
                    let o = panel_outcome(
                        Read::Refused,
                        aged(age),
                        state,
                        false,
                        ViewerTier::Public,
                        on,
                        &policy(),
                    );
                    assert_eq!(o, O::Withdrawn);
                }
            }
        }
    }

    // security 8, 9: saturating ages; a copy from the future is never used.
    #[test]
    fn given_a_copy_dated_after_now_when_panel_outcome_runs_then_it_is_not_used() {
        let future = Some(CopyAge {
            made_at: t(NOW + 1),
            now: t(NOW),
        });
        assert_eq!(out(Read::Failed, future), O::Note);
        assert_eq!(out(Read::NotRead, future), O::Note);
    }

    #[test]
    fn given_a_copys_age_near_the_integer_limit_when_panel_outcome_runs_then_it_saturates() {
        let ancient = Some(CopyAge {
            made_at: t(0),
            now: UnixSeconds::MAX,
        });
        assert_eq!(out(Read::Failed, ancient), O::Note);
        let at_max = Some(CopyAge {
            made_at: UnixSeconds::MAX,
            now: UnixSeconds::MAX,
        });
        assert_eq!(out(Read::Failed, at_max), O::Fresh);
        let wide = PanelPolicy::new(PanelPolicyFields {
            copy_fresh_secs: 1,
            copy_stale_secs: u64::MAX,
        })
        .unwrap();
        let o = panel_outcome(
            Read::Failed,
            ancient,
            MotifState::Online,
            false,
            ViewerTier::Public,
            PanelOn::Composed,
            &wide,
        );
        assert_eq!(
            o,
            O::Stale {
                age_seconds: UnixSeconds::MAX.get()
            }
        );
    }

    // acceptance 16, security 7: the policy comes in as a value, and a zero
    // or inverted time is refused.
    #[test]
    fn given_a_panel_policy_with_a_zero_or_inverted_time_when_built_then_it_is_refused() {
        let build = |f, s| {
            PanelPolicy::new(PanelPolicyFields {
                copy_fresh_secs: f,
                copy_stale_secs: s,
            })
        };
        let refused = |r: Result<PanelPolicy, CounterpointError>| match r {
            Err(CounterpointError::InvalidPanelPolicy(why)) => why,
            other => panic!("expected InvalidPanelPolicy, got {other:?}"),
        };
        assert_eq!(refused(build(0, 10)), "copy_fresh_secs is zero");
        assert_eq!(refused(build(10, 0)), "copy_stale_secs is zero");
        assert_eq!(
            refused(build(10, 10)),
            "copy_stale_secs is not above copy_fresh_secs"
        );
        assert_eq!(
            refused(build(10, 9)),
            "copy_stale_secs is not above copy_fresh_secs"
        );
        assert!(build(1, 2).is_ok());
    }

    #[test]
    fn panel_policy_times_come_in_as_a_value_and_deserialising_runs_the_same_checks() {
        let p: PanelPolicy =
            serde_json::from_value(json!({"copy_fresh_secs": 5, "copy_stale_secs": 50})).unwrap();
        assert_eq!((p.copy_fresh_secs(), p.copy_stale_secs()), (5, 50));
        assert!(
            serde_json::from_value::<PanelPolicy>(
                json!({"copy_fresh_secs": 50, "copy_stale_secs": 5})
            )
            .is_err()
        );
        assert!(
            serde_json::from_value::<PanelPolicy>(
                json!({"copy_fresh_secs": 5, "copy_stale_secs": 50, "extra": 1})
            )
            .is_err()
        );
        assert_eq!(
            serde_json::to_value(p).unwrap(),
            json!({"copy_fresh_secs": 5, "copy_stale_secs": 50})
        );
    }

    #[test]
    fn panel_outcome_input_reads_its_one_shape_and_gives_the_same_outcome() {
        let input: PanelOutcomeInput = serde_json::from_value(json!({
            "read": {"type": "failed"},
            "copy": {"made_at": NOW - 100, "now": NOW},
            "state": "Online", "lockdown": false, "tier": "public", "on": "composed"
        }))
        .unwrap();
        assert_eq!(input.outcome(&policy()), O::Stale { age_seconds: 100 });
        assert!(
            serde_json::from_value::<PanelOutcomeInput>(json!({
                "read": {"type": "failed"}, "copy": null, "state": "Online", "lockdown": false,
                "tier": "public", "on": "composed", "extra": 1
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<PanelOutcomeInput>(json!({
                "read": {"type": "answered"}, "copy": null, "state": "Online", "lockdown": false,
                "tier": "public", "on": "composed"
            }))
            .is_err()
        );
    }
}
