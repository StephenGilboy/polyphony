//! CTR-0009 PR 3, security 8 and 9 and acceptance 12 as properties: over
//! any times a JavaScript number can carry, any policy, read, state, tier
//! and place, `panel_outcome` never panics, never serves a Copy from the
//! future, never serves a Copy past the stale limit or off the public tier,
//! never returns Motif data under Lockdown or for a Disabled Motif, and a
//! Stale age is the Copy's real age. Answers are checked the same way:
//! `check_panel_answer` never panics on any text and never keeps more than
//! `show` items.

#[cfg(test)]
mod panels_outcome_properties {
    use counterpoint::{
        Content, CopyAge, MotifState, PanelOn, PanelOutcome as O, PanelPolicy, PanelPolicyFields,
        PanelVocabulary, ReadResult as Read, ToolResult, UnixSeconds, ViewerTier,
        check_panel_answer, panel_outcome,
    };
    use proptest::prelude::*;
    use serde_json::json;

    fn time() -> impl Strategy<Value = UnixSeconds> {
        prop_oneof![
            Just(UnixSeconds::MAX),
            Just(UnixSeconds::try_from(0).unwrap()),
            (0..=UnixSeconds::MAX.get()).prop_map(|s| UnixSeconds::try_from(s).unwrap()),
        ]
    }

    fn read() -> impl Strategy<Value = Read> {
        prop_oneof![
            any::<u32>().prop_map(|items| Read::Answered { items }),
            Just(Read::Refused),
            Just(Read::Opaque),
            Just(Read::Failed),
            Just(Read::NotRead),
        ]
    }

    fn state() -> impl Strategy<Value = MotifState> {
        prop_oneof![
            Just(MotifState::Online),
            Just(MotifState::Degraded),
            Just(MotifState::Offline),
            Just(MotifState::Disabled),
        ]
    }

    fn policy() -> impl Strategy<Value = PanelPolicy> {
        (1..u64::MAX, any::<u64>()).prop_map(|(fresh, more)| {
            let stale = fresh.saturating_add(more.max(1));
            PanelPolicy::new(PanelPolicyFields {
                copy_fresh_secs: fresh,
                copy_stale_secs: stale.max(fresh + 1),
            })
            .unwrap()
        })
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(2048))]

        #[test]
        fn the_outcome_never_serves_a_copy_it_must_not(
            read in read(),
            copy in proptest::option::of((time(), time())),
            state in state(),
            lockdown in any::<bool>(),
            owner in any::<bool>(),
            own in any::<bool>(),
            policy in policy(),
        ) {
            let copy = copy.map(|(made_at, now)| CopyAge { made_at, now });
            let tier = if owner { ViewerTier::Owner } else { ViewerTier::Public };
            let on = if own { PanelOn::Own } else { PanelOn::Composed };
            let o = panel_outcome(read, copy, state, lockdown, tier, on, &policy);
            if lockdown {
                prop_assert_eq!(o, O::Dropped);
            } else if state == MotifState::Disabled {
                prop_assert_eq!(o, O::Note);
            }
            // A Copy stands in only for a read that gave no answer.
            let shown = matches!(o, O::Fresh | O::Stale { .. });
            let from_copy = matches!(read, Read::Failed | Read::NotRead) && shown;
            if from_copy {
                let c = copy.unwrap();
                prop_assert!(tier == ViewerTier::Public);
                prop_assert!(c.made_at <= c.now, "a copy from the future");
                let age = c.now.get() - c.made_at.get();
                prop_assert!(age <= policy.copy_stale_secs());
                match o {
                    O::Fresh => prop_assert!(age <= policy.copy_fresh_secs()),
                    O::Stale { age_seconds } => {
                        prop_assert_eq!(age_seconds, age);
                        prop_assert!(age > policy.copy_fresh_secs());
                    }
                    _ => {}
                }
            }
            if matches!(read, Read::Refused | Read::Opaque) {
                let served = matches!(o, O::Fresh | O::Stale { .. });
                prop_assert!(!served, "a copy for a refused read");
            }
        }

        #[test]
        fn checking_any_text_never_panics_and_keeps_at_most_show_items(
            raw in ".{0,64}",
            n in 0usize..130,
            kind in prop_oneof![Just("fugue.latest"), Just("fugue.read"), Just("tonic.profile"), Just("site.chat")],
        ) {
            let k = PanelVocabulary::shipped().unwrap().kind(kind).unwrap();
            let text = |t: String| ToolResult::Ok { content: vec![Content::Text { text: t }] };
            let _ = check_panel_answer(k, &text(raw));
            let items: Vec<_> = (0..n).map(|i| json!(i)).collect();
            let latest = json!({"body": {"items": items, "cursor": "c"}, "licence": {}, "about": "a", "source": "s"});
            if let Ok(a) = check_panel_answer(k, &text(latest.to_string())) {
                prop_assert!(a.items <= k.show().unwrap());
                prop_assert!(n <= usize::try_from(k.max_items().unwrap()).unwrap());
            }
        }
    }
}
