//! The agents' Scopes (FER-0017, D-345, D-449): the one set the Owner can
//! give an app his agents use, exact membership of it, and which Scopes can
//! publish. Security scenarios first (D-35).

#[cfg(test)]
mod owner_agents {
    use counterpoint::{
        Effect, OwnerSubject, Reach, SCOPE_POLICY, Scope, ScopeSet, Subject, SubjectId,
        check_held_scopes, is_owner_agents, scope_policy,
    };
    use proptest::prelude::*;

    // Synthetic SubjectIds, never anyone's.
    const OWNER: &str = "OwnerMarkerOwnerMarkerOwnerMarkerOwnerMarkA";
    const VISITOR: &str = "VisitorMarkerVisitorMarkerVisitorMarkerVisA";

    const AGENTS: &[&str] = &["repertoire:propose", "repertoire:read", "repertoire:shelf"];

    /// The write Scopes that can publish in the Owner's name.
    const PUBLISHES: &[&str] = &[
        "antiphon:write",
        "arpeggio:write",
        "fugue:write",
        "repertoire:curate",
        "tonic:write",
    ];
    /// The write Scopes that can't publish by themselves, Public or Private.
    const WRITES_ONLY: &[&str] = &[
        "antiphon:send",
        "fugue:respond",
        "repertoire:join",
        "repertoire:propose",
        "repertoire:shelf",
    ];

    fn scope(s: &str) -> Scope {
        Scope::try_from(s).unwrap()
    }

    fn scopes(list: &[&str]) -> ScopeSet {
        list.iter().map(|s| scope(s)).collect()
    }

    // ------------------------------------------------------------- security

    #[test]
    fn the_agents_set_never_holds_curate_and_can_never_publish() {
        let set = ScopeSet::owner_agents();
        assert!(!set.allows(&scope("repertoire:curate")));
        assert!(!set.can_publish());
    }

    #[test]
    fn only_the_owner_may_hold_the_agents_set() {
        let owner = OwnerSubject::try_from(OWNER).unwrap();
        let who = |s: &str| Subject::Verified(SubjectId::try_from(s).unwrap());
        let set = ScopeSet::owner_agents();
        assert_eq!(check_held_scopes(&set, &who(OWNER), Some(&owner)), Ok(()));
        assert!(check_held_scopes(&set, &who(VISITOR), Some(&owner)).is_err());
        assert!(check_held_scopes(&set, &Subject::chat(), Some(&owner)).is_err());
        assert!(check_held_scopes(&set, &who(OWNER), None).is_err());
    }

    // ----------------------------------------------------------- acceptance

    #[test]
    fn the_agents_set_is_exactly_read_shelf_and_propose_each_in_the_table_and_of_one_motif() {
        let set = ScopeSet::owner_agents();
        assert_eq!(set, scopes(AGENTS));
        for s in set.iter() {
            assert!(scope_policy(s).is_some(), "{s}");
            assert_eq!(s.motif().as_str(), "repertoire", "{s}");
        }
    }

    #[test]
    fn every_write_scope_in_the_table_is_placed_as_one_that_publishes_or_one_that_does_not() {
        for (name, _, effect) in SCOPE_POLICY {
            let lists = [PUBLISHES, WRITES_ONLY]
                .iter()
                .filter(|list| list.contains(name))
                .count();
            assert_eq!(lists, usize::from(*effect == Effect::Write), "{name}");
            assert_eq!(
                scopes(&[name]).can_publish(),
                PUBLISHES.contains(name),
                "{name}"
            );
        }
        for name in PUBLISHES.iter().chain(WRITES_ONLY) {
            assert!(scope_policy(&scope(name)).is_some(), "{name}");
        }
    }

    #[test]
    fn every_scope_that_publishes_is_private_and_antiphon_write_alone_is_enough() {
        for name in PUBLISHES {
            assert_eq!(
                scope_policy(&scope(name)),
                Some((Reach::Private, Effect::Write)),
                "{name}"
            );
        }
        assert!(scopes(&["antiphon:write", "fugue:read"]).can_publish());
        assert!(!ScopeSet::public().can_publish());
        assert!(!ScopeSet::empty().can_publish());
    }

    // ----------------------------------------------------------- properties

    fn any_set() -> impl Strategy<Value = ScopeSet> {
        proptest::sample::subsequence(SCOPE_POLICY, 0..=SCOPE_POLICY.len())
            .prop_map(|rows| rows.iter().map(|(s, _, _)| scope(s)).collect())
    }

    /// The agents' set with some of its Scopes left out and some others added:
    /// near it far more often than a random set is.
    fn near_set() -> impl Strategy<Value = ScopeSet> {
        (
            proptest::sample::subsequence(AGENTS, 0..=AGENTS.len()),
            proptest::sample::subsequence(SCOPE_POLICY, 0..=2),
        )
            .prop_map(|(kept, added)| {
                let added = added.iter().map(|(s, _, _)| scope(s));
                kept.iter().map(|s| scope(s)).chain(added).collect()
            })
    }

    #[test]
    fn every_strict_subset_and_every_superset_by_one_is_not_the_agents_set() {
        assert!(is_owner_agents(&scopes(AGENTS)));
        for bits in 0..7_usize {
            let part: ScopeSet = AGENTS
                .iter()
                .enumerate()
                .filter(|(i, _)| bits & (1 << i) != 0)
                .map(|(_, s)| scope(s))
                .collect();
            assert!(!is_owner_agents(&part), "{part:?}");
        }
        for (name, _, _) in SCOPE_POLICY {
            let more: ScopeSet = AGENTS.iter().chain([name]).map(|s| scope(s)).collect();
            assert_eq!(is_owner_agents(&more), AGENTS.contains(name), "{name}");
        }
    }

    proptest! {
        #[test]
        fn a_set_is_the_agents_exactly_when_it_equals_theirs(
            set in prop_oneof![any_set(), near_set()],
        ) {
            prop_assert_eq!(is_owner_agents(&set), set == scopes(AGENTS));
        }

        #[test]
        fn a_set_can_publish_exactly_when_it_holds_a_scope_that_can(set in any_set()) {
            let want = PUBLISHES.iter().any(|s| set.allows(&scope(s)));
            prop_assert_eq!(set.can_publish(), want);
        }
    }
}
